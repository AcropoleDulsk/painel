export const LONG_POLL_HOLD_MS = 25_000;
export const LONG_POLL_WATCHDOG_MS = 35_000;
export const OFFLINE_AFTER_MS = 45_000;

export class EventCursor {
  private value: number;
  constructor(initial = 0) { this.value = initial; }
  shouldExecute(eventId: number) { return Number.isSafeInteger(eventId) && eventId > this.value; }
  advance(eventId: number) { if (eventId > this.value) this.value = eventId; return this.value; }
  get current() { return this.value; }
}

export class RequestConcurrencyGate {
  private active = 0;
  private maximum = 0;
  enter() { this.active += 1; this.maximum = Math.max(this.maximum, this.active); }
  leave() { this.active -= 1; }
  get inFlight() { return this.active; }
  get maximumInFlight() { return this.maximum; }
}

export const idleLongPollRequestCount = (durationMs: number, holdMs = LONG_POLL_HOLD_MS) =>
  Math.floor(durationMs / holdMs) + 1;

export const presenceAfterSilence = (silenceMs: number) =>
  silenceMs >= OFFLINE_AFTER_MS ? "OFFLINE" as const : "DEGRADED" as const;

export const eventRetryDelay = (failures: number) =>
  Math.min(10_000, 1_000 * 2 ** Math.max(0, failures - 1));

export const associationLeaseIsCurrent = (
  leasedIdentity: string,
  leasedGeneration: number,
  currentIdentity: string | null,
  currentGeneration: number,
) => leasedGeneration === currentGeneration && leasedIdentity === currentIdentity;
