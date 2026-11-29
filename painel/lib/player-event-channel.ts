export type PlayerEventType =
  | "PLAY" | "PAUSE" | "PREVIOUS" | "NEXT" | "RESTART"
  | "QUEUE_CALL" | "QUEUE_REPEAT" | "PUBLICATION_CHANGED";

export type PlayerEvent = {
  eventId: number;
  displayId: string;
  type: PlayerEventType;
  payload: Record<string, unknown>;
  createdAt: string;
  expiresAt: string | null;
  actionId?: string;
};

type EventRecord = { event: PlayerEvent; status: "pending" | "executed" | "failed"; acknowledgedAt?: string };
type Waiter = { after: number; resolve: (events: PlayerEvent[]) => void; timer: ReturnType<typeof setTimeout>; cleanup?: () => void };
type ChannelState = {
  counters: Map<string, number>;
  events: Map<string, EventRecord[]>;
  waiters: Map<string, Set<Waiter>>;
  lastCommunication: Map<string, number>;
};

type DurableChannelState = {
  version: 1;
  counters: Record<string, number>;
  events: Record<string, EventRecord[]>;
};

const storageRoot = process.env.PAINEL_STORAGE_DIR
  ? path.resolve(process.env.PAINEL_STORAGE_DIR)
  : path.join(process.cwd(), "storage");
const durablePath = path.join(storageRoot, "player-events.json");
const backupPath = `${durablePath}.bak`;
const persistenceEnabled = process.env.NODE_TEST_CONTEXT === undefined;

function parseDurableState(raw: string): Pick<ChannelState, "counters" | "events"> {
  const value = JSON.parse(raw) as DurableChannelState;
  if (value.version !== 1 || !value.counters || typeof value.counters !== "object" || !value.events || typeof value.events !== "object") throw new Error("INVALID_EVENT_STORE");
  const counters = new Map<string, number>();
  for (const [displayId, counter] of Object.entries(value.counters)) {
    if (!Number.isSafeInteger(counter) || counter < 0) throw new Error("INVALID_EVENT_COUNTER");
    counters.set(displayId, counter);
  }
  const events = new Map<string, EventRecord[]>();
  for (const [displayId, records] of Object.entries(value.events)) {
    if (!Array.isArray(records) || records.some((record) => !record || typeof record !== "object" || !["pending", "executed", "failed"].includes(record.status) || !record.event || record.event.displayId !== displayId || !Number.isSafeInteger(record.event.eventId) || typeof record.event.type !== "string" || typeof record.event.createdAt !== "string" || (record.event.expiresAt !== null && typeof record.event.expiresAt !== "string"))) throw new Error("INVALID_EVENT_RECORD");
    events.set(displayId, records);
  }
  return { counters, events };
}

function loadDurableState(): Pick<ChannelState, "counters" | "events"> {
  if (!persistenceEnabled) return { counters: new Map(), events: new Map() };
  try { return parseDurableState(readFileSync(durablePath, "utf8")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("PLAYER_EVENT_STORE_LOAD_FAILED", error);
    try {
      const recovered = parseDurableState(readFileSync(backupPath, "utf8"));
      console.warn("PLAYER_EVENT_STORE_RECOVERED_FROM_BACKUP");
      return recovered;
    } catch (backupError) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" && (backupError as NodeJS.ErrnoException).code === "ENOENT") return { counters: new Map(), events: new Map() };
      throw new Error("PLAYER_EVENT_STORE_UNRECOVERABLE", { cause: backupError });
    }
  }
}

function persistDurableState() {
  if (!persistenceEnabled) return;
  mkdirSync(storageRoot, { recursive: true });
  const value: DurableChannelState = {
    version: 1,
    counters: Object.fromEntries(state.counters),
    events: Object.fromEntries(state.events),
  };
  const serialized = JSON.stringify(value);
  durableReplace(durablePath, serialized);
  durableReplace(backupPath, serialized);
}

const stateKey = Symbol.for("painel-digital.player-event-channel.v1");
const root = globalThis as typeof globalThis & { [stateKey]?: ChannelState };
const durable = loadDurableState();
const state: ChannelState = root[stateKey] ?? {
  ...durable, waiters: new Map(), lastCommunication: new Map(),
};
root[stateKey] = state;

const nowIso = () => new Date().toISOString();
const validEvents = (displayId: string, after: number, now = Date.now()) =>
  (state.events.get(displayId) ?? [])
    .map((record) => record.event)
    .filter((event) => event.eventId > after && (event.expiresAt === null || Date.parse(event.expiresAt) > now));

const terminalRetentionMs = 7 * 24 * 60 * 60_000;
const terminalRetentionCount = 500;
function compactRecords(records: EventRecord[], at = Date.now()) {
  const pending = records.filter((record) => record.status === "pending");
  const terminal = records.filter((record) => record.status !== "pending" && (!record.acknowledgedAt || Date.parse(record.acknowledgedAt) >= at - terminalRetentionMs)).slice(-terminalRetentionCount);
  return [...pending, ...terminal].sort((a, b) => a.event.eventId - b.event.eventId);
}
function defaultTtl(type: PlayerEventType): number | null {
  if (type === "PLAY" || type === "PAUSE") return 60_000;
  if (type === "PUBLICATION_CHANGED") return 5 * 60_000;
  return null;
}

export function enqueuePlayerEvent(
  displayId: string,
  type: PlayerEventType,
  payload: Record<string, unknown> = {},
  ttlMs: number | null = defaultTtl(type),
  actionId?: string,
) {
  if (actionId) {
    const existing = (state.events.get(displayId) ?? []).find((record) => record.event.actionId === actionId && record.event.type === type);
    if (existing) return existing.event;
  }
  const eventId = Math.max(
    (state.counters.get(displayId) ?? 0) + 1,
    Date.now() * 1000,
  );
  state.counters.set(displayId, eventId);
  const createdAt = nowIso();
  const event: PlayerEvent = {
    eventId, displayId, type, payload, createdAt,
    expiresAt: ttlMs === null ? null : new Date(Date.now() + ttlMs).toISOString(),
    ...(actionId ? { actionId } : {}),
  };
  const records = state.events.get(displayId) ?? [];
  records.push({ event, status: "pending" });
  state.events.set(displayId, compactRecords(records));
  persistDurableState();
  for (const waiter of state.waiters.get(displayId) ?? []) {
    const events = validEvents(displayId, waiter.after);
    if (events.length) finishWaiter(displayId, waiter, events);
  }
  console.info("PLAYER_EVENT_ENQUEUE", { eventId, displayId, type, expiresAt: event.expiresAt });
  return event;
}

export function touchPlayerCommunication(displayId: string, at = Date.now()) {
  state.lastCommunication.set(displayId, at);
}

export function isPlayerEventChannelConnected(displayId: string, at = Date.now()) {
  const last = state.lastCommunication.get(displayId);
  return last !== undefined && at - last <= 45_000;
}

export function acknowledgePlayerEvent(displayId: string, eventId: number, status: "executed" | "failed") {
  const record = (state.events.get(displayId) ?? []).find((candidate) => candidate.event.eventId === eventId);
  if (!record) return false;
  if (record.status === "pending") {
    record.status = status;
    record.acknowledgedAt = nowIso();
    state.events.set(displayId, compactRecords(state.events.get(displayId) ?? []));
  }
  persistDurableState();
  console.info("PLAYER_EVENT_ACK", { eventId, displayId, status: record.status });
  return true;
}

export function getPlayerEventStatus(displayId: string, eventId: number) {
  return (state.events.get(displayId) ?? []).find((candidate) => candidate.event.eventId === eventId)?.status ?? null;
}

export function removePlayerEventChannel(displayId: string) {
  state.counters.delete(displayId);
  state.events.delete(displayId);
  state.lastCommunication.delete(displayId);
  for (const waiter of state.waiters.get(displayId) ?? [])
    finishWaiter(displayId, waiter, []);
  persistDurableState();
}

export function waitForPlayerEvents(displayId: string, after: number, timeoutMs = 25_000, signal?: AbortSignal) {
  touchPlayerCommunication(displayId);
  const available = validEvents(displayId, after);
  if (available.length) return Promise.resolve(available);
  return new Promise<PlayerEvent[]>((resolve) => {
    const waiter: Waiter = {
      after,
      resolve,
      timer: setTimeout(() => finishWaiter(displayId, waiter, []), timeoutMs),
    };
    const waiters = state.waiters.get(displayId) ?? new Set<Waiter>();
    waiters.add(waiter);
    state.waiters.set(displayId, waiters);
    if (signal) {
      const abort = () => finishWaiter(displayId, waiter, []);
      signal.addEventListener("abort", abort, { once: true });
      waiter.cleanup = () => signal.removeEventListener("abort", abort);
    }
  });
}

function finishWaiter(displayId: string, waiter: Waiter, events: PlayerEvent[]) {
  const waiters = state.waiters.get(displayId);
  if (!waiters?.delete(waiter)) return;
  clearTimeout(waiter.timer);
  waiter.cleanup?.();
  if (!waiters.size) state.waiters.delete(displayId);
  waiter.resolve(events);
}

export function resetPlayerEventChannelForTests() {
  for (const waiters of state.waiters.values())
    for (const waiter of waiters) clearTimeout(waiter.timer);
  state.counters.clear(); state.events.clear(); state.waiters.clear(); state.lastCommunication.clear();
}
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { durableReplace } from "./durable-file.ts";
