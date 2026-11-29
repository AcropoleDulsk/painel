import AsyncStorage from "@react-native-async-storage/async-storage";
import { performanceLog } from "./diagnostics";
import { AppState, type AppStateStatus, type NativeEventSubscription } from "react-native";
import { associationLeaseIsCurrent, eventRetryDelay, LONG_POLL_WATCHDOG_MS } from "./event-channel-core";

export type EventChannelPresence = "CONNECTED" | "DEGRADED" | "OFFLINE" | "SYNCING" | "UNLINKED";
export type PlayerEventType = "PLAY" | "PAUSE" | "PREVIOUS" | "NEXT" | "RESTART" | "QUEUE_CALL" | "QUEUE_REPEAT" | "PUBLICATION_CHANGED";
export type PlayerEvent = {
  eventId: number;
  displayId: string;
  type: PlayerEventType;
  payload: Record<string, unknown>;
  createdAt: string;
  expiresAt: string | null;
  actionId?: string;
};
export type EventConnectionConfig = {
  serverUrl: string;
  displayId: string;
  playerId: string;
  bindingToken: string;
};
export type EventConnectionHandlers = {
  onPresence: (state: EventChannelPresence) => void;
  onEvent: (event: PlayerEvent) => Promise<void> | void;
  onConnectionRestored: () => Promise<void> | void;
  onSemanticError: (code: "PLAYER_UNLINKED" | "DISPLAY_NOT_FOUND") => Promise<void> | void;
};
type PendingAck = { eventId: number; status: "executed" | "failed"; attempts: number };

const monotonicNow = () => globalThis.performance?.now?.() ?? Date.now();
const sleep = (delayMs: number) => new Promise<void>((resolve) => setTimeout(resolve, delayMs));
const identityOf = (value: EventConnectionConfig) => `${value.serverUrl}|${value.displayId}|${value.playerId}|${value.bindingToken}`;

export class PlayerEventConnectionService {
  private config: EventConnectionConfig | null = null;
  private handlers: EventConnectionHandlers | null = null;
  private generation = 0;
  private controller: AbortController | null = null;
  private running = false;
  private requestsInFlight = 0;
  private maximumRequestsInFlight = 0;
  private lastEventId = 0;
  private failures = 0;
  private lastValidCommunicationMono = monotonicNow();
  private presence: EventChannelPresence = "DEGRADED";
  private appState: AppStateStatus = AppState.currentState;
  private appSubscription: NativeEventSubscription | null = null;
  private pendingAcks: PendingAck[] = [];
  private ackWorker: Promise<void> | null = null;
  private ackController: AbortController | null = null;

  configure(config: EventConnectionConfig) {
    this.ensureAppStateListener();
    const changed = !this.config || identityOf(this.config) !== identityOf(config);
    this.config = config;
    if (changed) {
      this.stopLoop("association-identity-changed");
      this.lastEventId = 0;
      this.failures = 0;
      if (this.appState === "active") this.startLoopSafely();
    } else if (!this.running && this.appState === "active") this.startLoopSafely();
  }

  updateHandlers(handlers: EventConnectionHandlers) { this.handlers = handlers; }

  disconnect(source = "explicit") {
    console.info("EVENT_CHANNEL_STOP", { source, ...this.debugSnapshot() });
    this.stopLoop(source);
    this.config = null;
    this.handlers = null;
    this.appSubscription?.remove();
    this.appSubscription = null;
  }

  debugSnapshot() {
    return { running: this.running, requestsInFlight: this.requestsInFlight, maximumRequestsInFlight: this.maximumRequestsInFlight, lastEventId: this.lastEventId, failures: this.failures, displayId: this.config?.displayId ?? null };
  }

  private async startLoop() {
    if (this.running || !this.config) return;
    const generation = ++this.generation;
    this.running = true;
    const initialConfig = { ...this.config };
    const loadedCursor = await this.loadCursor(initialConfig);
    if (!this.leaseIsCurrent(initialConfig, generation)) { this.running = false; return; }
    this.lastEventId = loadedCursor;
    this.pendingAcks = await this.loadAckOutbox(initialConfig);
    this.startAckWorker(initialConfig, generation);
    while (generation === this.generation && this.requestsInFlight > 0) await sleep(10);
    if (generation !== this.generation || !this.config) { this.running = false; return; }
    console.info("EVENT_CHANNEL_START", { source: "startLoop", ...this.debugSnapshot() });
    try {
      while (generation === this.generation && this.config && this.appState === "active") {
        try {
          const response = await this.request(this.eventsUrl(this.config, this.lastEventId), {
            headers: this.authHeaders(this.config),
          });
          if (!this.leaseIsCurrent(initialConfig, generation)) break;
          if (response.status === 403 || response.status === 404) {
            const body = await response.json().catch(() => ({})) as { error?: { code?: string } };
            const code = body.error?.code;
            if (code === "PLAYER_UNLINKED" || code === "DISPLAY_NOT_FOUND") {
              this.setPresence("UNLINKED");
              await this.handlers?.onSemanticError(code);
              break;
            }
          }
          if (response.status !== 204 && !response.ok) throw new Error(`EVENTS_HTTP_${response.status}`);
          const wasDisconnected = this.presence !== "CONNECTED";
          this.failures = 0;
          this.lastValidCommunicationMono = monotonicNow();
          performanceLog("PRESENCE_REFRESH", { source: "events", displayId: initialConfig.displayId, status: response.status });
          this.setPresence("CONNECTED");
          if (wasDisconnected) await this.handlers?.onConnectionRestored();
          if (!this.leaseIsCurrent(initialConfig, generation)) break;
          if (response.status === 204) continue;
          const body = await response.json() as { events?: PlayerEvent[] };
          for (const event of (body.events ?? []).sort((a, b) => a.eventId - b.eventId))
            await this.processEvent(event, generation);
        } catch (error) {
          if (generation !== this.generation || !this.config) break;
          this.failures += 1;
          const silentFor = monotonicNow() - this.lastValidCommunicationMono;
          this.setPresence(silentFor >= 45_000 ? "OFFLINE" : "DEGRADED");
          const delayMs = eventRetryDelay(this.failures);
          console.info("EVENT_CHANNEL_RETRY", { delayMs, error: error instanceof Error ? error.message : String(error), ...this.debugSnapshot() });
          await sleep(delayMs);
        }
      }
    } finally {
      if (generation === this.generation) this.running = false;
    }
  }

  private startLoopSafely() {
    void this.startLoop().catch((error) => {
      this.running = false;
      this.setPresence("DEGRADED");
      console.warn("EVENT_CHANNEL_BOOT_FAILURE", {
        error: error instanceof Error ? error.message : String(error),
        ...this.debugSnapshot(),
      });
    });
  }

  private ensureAppStateListener() {
    if (this.appSubscription) return;
    try {
      this.appSubscription = AppState.addEventListener("change", (state) => this.onAppState(state));
    } catch (error) {
      console.warn("EVENT_CHANNEL_APP_STATE_UNAVAILABLE", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async processEvent(event: PlayerEvent, generation: number) {
    const config = this.config ? { ...this.config } : null;
    if (!config || !this.leaseIsCurrent(config, generation) || event.displayId !== config.displayId || event.eventId <= this.lastEventId) return;
    performanceLog("OP_EVENT_RECEIVED", { eventId: event.eventId, type: event.type, actionId: event.actionId ?? null });
    let status: "executed" | "failed" = "executed";
    if (event.expiresAt === null || Date.parse(event.expiresAt) > Date.now()) {
      try {
        await this.handlers?.onEvent(event);
      }
      catch { status = "failed"; }
      finally { performanceLog("OP_EVENT_HANDLED", { eventId: event.eventId, type: event.type, actionId: event.actionId ?? null, status }); }
    } else status = "failed";
    if (!this.leaseIsCurrent(config, generation)) return;
    this.lastEventId = event.eventId;
    await AsyncStorage.setItem(this.cursorKey(config), String(this.lastEventId));
    performanceLog("CURSOR_PERSISTED", { eventId: event.eventId, type: event.type });
    if (!this.leaseIsCurrent(config, generation)) return;
    this.pendingAcks.push({ eventId: event.eventId, status, attempts: 0 });
    await AsyncStorage.setItem(this.ackKey(config), JSON.stringify(this.pendingAcks));
    performanceLog("ACK_ENQUEUED", { eventId: event.eventId, status, pending: this.pendingAcks.length });
    this.startAckWorker(config, generation);
  }

  private startAckWorker(config: EventConnectionConfig, generation: number) {
    if (this.ackWorker) return;
    const operation = this.drainAcks(config, generation);
    this.ackWorker = operation;
    void operation.finally(() => {
      if (this.ackWorker === operation) this.ackWorker = null;
      if (this.pendingAcks.length && this.leaseIsCurrent(config, generation))
        setTimeout(() => this.startAckWorker(config, generation), eventRetryDelay(this.pendingAcks[0].attempts), 0);
    });
  }

  private async drainAcks(config: EventConnectionConfig, generation: number) {
    while (this.pendingAcks.length && this.leaseIsCurrent(config, generation)) {
      const ack = this.pendingAcks[0];
      try {
        const controller = new AbortController();
        this.ackController = controller;
        const watchdog = setTimeout(() => controller.abort(), 10_000);
        let response: Response;
        try {
          response = await fetch(`${config.serverUrl}/api/player/v1/displays/${encodeURIComponent(config.displayId)}/events/${ack.eventId}/ack`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...this.authHeaders(config) },
            body: JSON.stringify({ status: ack.status }), cache: "no-store", signal: controller.signal,
          });
        } finally {
          clearTimeout(watchdog);
          if (this.ackController === controller) this.ackController = null;
        }
        if (!this.leaseIsCurrent(config, generation)) return;
        if (response.status === 403) {
          this.setPresence("UNLINKED");
          await this.handlers?.onSemanticError("PLAYER_UNLINKED");
          return;
        }
        if (!response.ok && response.status !== 404) throw new Error(`ACK_HTTP_${response.status}`);
        this.lastValidCommunicationMono = monotonicNow();
        performanceLog("PRESENCE_REFRESH", { source: "ack", displayId: config.displayId, eventId: ack.eventId });
        this.setPresence("CONNECTED");
        this.pendingAcks.shift();
        await AsyncStorage.setItem(this.ackKey(config), JSON.stringify(this.pendingAcks));
        performanceLog("ACK_SENT", { eventId: ack.eventId, status: ack.status, pending: this.pendingAcks.length });
      } catch (error) {
        ack.attempts += 1;
        await AsyncStorage.setItem(this.ackKey(config), JSON.stringify(this.pendingAcks));
        console.info("ACK_RETRY", { eventId: ack.eventId, attempts: ack.attempts, error: error instanceof Error ? error.message : String(error) });
        return;
      }
    }
  }

  private async request(input: string, init: RequestInit) {
    if (this.requestsInFlight !== 0) throw new Error("EVENT_CHANNEL_CONCURRENT_REQUEST");
    const controller = new AbortController();
    const watchdog = setTimeout(() => controller.abort(), LONG_POLL_WATCHDOG_MS);
    this.controller = controller;
    this.requestsInFlight += 1;
    this.maximumRequestsInFlight = Math.max(this.maximumRequestsInFlight, this.requestsInFlight);
    try { return await fetch(input, { ...init, cache: "no-store", signal: controller.signal }); }
    finally {
      clearTimeout(watchdog);
      this.requestsInFlight -= 1;
      if (this.controller === controller) this.controller = null;
    }
  }

  private stopLoop(source: string) {
    this.generation += 1;
    this.controller?.abort();
    this.ackController?.abort();
    this.controller = null;
    this.ackController = null;
    this.ackWorker = null;
    this.running = false;
    console.info("EVENT_CHANNEL_STOP", { source, ...this.debugSnapshot() });
  }

  private setPresence(next: EventChannelPresence) {
    if (this.presence === next) return;
    this.presence = next;
    this.handlers?.onPresence(next);
  }

  private onAppState(state: AppStateStatus) {
    const previous = this.appState;
    this.appState = state;
    if (state === "active" && previous !== "active" && this.config) this.startLoopSafely();
    else if (state !== "active" && previous === "active") this.stopLoop("app-background");
  }

  private eventsUrl(config: EventConnectionConfig, after: number) { return `${config.serverUrl}/api/player/v1/displays/${encodeURIComponent(config.displayId)}/events?after=${after}`; }
  private authHeaders(config: EventConnectionConfig) { return { "X-Player-Id": config.playerId, "X-Binding-Token": config.bindingToken }; }
  private cursorKey(config: EventConnectionConfig) { return `painel-digital:event-cursor:${config.serverUrl}:${config.displayId}:${config.playerId}`; }
  private ackKey(config: EventConnectionConfig) { return `painel-digital:event-acks:${config.serverUrl}:${config.displayId}:${config.playerId}`; }
  private leaseIsCurrent(config: EventConnectionConfig, generation: number) {
    return associationLeaseIsCurrent(identityOf(config), generation, this.config ? identityOf(this.config) : null, this.generation);
  }
  private async loadCursor(config: EventConnectionConfig) {
    const stored = Number(await AsyncStorage.getItem(this.cursorKey(config)) ?? "0");
    return Number.isSafeInteger(stored) && stored >= 0 ? stored : 0;
  }
  private async loadAckOutbox(config: EventConnectionConfig): Promise<PendingAck[]> {
    try {
      const parsed = JSON.parse(await AsyncStorage.getItem(this.ackKey(config)) ?? "[]") as PendingAck[];
      return Array.isArray(parsed) ? parsed.filter((ack) => Number.isSafeInteger(ack.eventId) && (ack.status === "executed" || ack.status === "failed")) : [];
    } catch { return []; }
  }
}

export const eventConnection = new PlayerEventConnectionService();
