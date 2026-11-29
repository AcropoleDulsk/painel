export type QueueEvent = {
  id: string;
  calledAt: string;
  status?: string;
};

export const queueEventKey = (call: QueueEvent | null | undefined) =>
  call ? `${call.id}:${call.calledAt}` : null;

/**
 * Persisted queue.current is a snapshot, not an event stream. During hydration
 * it establishes the cursor and can never be announced. Only a different,
 * valid `called` snapshot received after hydration is a new event.
 */
export function decideQueueEvent(input: {
  hydrated: boolean;
  activePurpose: "content" | "queue" | "notice";
  queueEnabled: boolean;
  current: QueueEvent | null | undefined;
  consumedKey: string | null;
}) {
  const currentKey = queueEventKey(input.current);
  if (!input.hydrated)
    return { announce: false, consumedKey: currentKey ?? input.consumedKey };
  if (!input.queueEnabled || input.activePurpose === "notice")
    return { announce: false, consumedKey: currentKey ?? input.consumedKey };
  const valid =
    !!input.current &&
    input.current.status !== "completed" &&
    input.current.status !== "no_show";
  return {
    announce: valid && !!currentKey && currentKey !== input.consumedKey,
    consumedKey: currentKey ?? input.consumedKey,
  };
}

export type TemporaryEvent = "queue" | "notice" | null;

/** Queue is operational and preempts an editorial notice deterministically. */
export function visibleTemporaryEvent(queueActive: boolean, noticeActive: boolean): TemporaryEvent {
  if (queueActive) return "queue";
  if (noticeActive) return "notice";
  return null;
}

export const QUEUE_DUCK_VOLUME = 0.12;

export function stepMediaVolume(current: number, target: number, step = 0.12) {
  if (Math.abs(target - current) <= step) return target;
  return current + Math.sign(target - current) * step;
}
