import { enqueuePlayerEvent } from "./player-event-channel.ts";
import { listPendingPlayerOutbox, markPlayerOutboxDelivered } from "./storage.ts";
import type { PlayerOutboxRecord } from "./engine-types.ts";

export async function deliverPlayerOutbox(entry: PlayerOutboxRecord | null) {
  if (!entry) return null;
  if (entry.deliveredEventId !== undefined) return entry.deliveredEventId;
  const event = enqueuePlayerEvent(entry.displayId, entry.type, entry.payload, undefined, entry.actionId);
  await markPlayerOutboxDelivered(entry.actionId, entry.displayId, event.eventId);
  return event.eventId;
}

export async function recoverPlayerOutbox() {
  for (const entry of await listPendingPlayerOutbox()) await deliverPlayerOutbox(entry);
}
