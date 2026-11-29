import { authenticatePlayer } from "@/lib/storage";
import { acknowledgePlayerEvent, touchPlayerCommunication } from "@/lib/player-event-channel";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ id: string; eventId: string }> }) {
  const { id, eventId: rawEventId } = await context.params;
  const auth = await authenticatePlayer(id, request.headers.get("x-player-id") ?? "", request.headers.get("x-binding-token") ?? "");
  if (auth.code === "DISPLAY_NOT_FOUND") return Response.json({ error: { code: auth.code } }, { status: 404 });
  if (auth.code === "PLAYER_UNLINKED") return Response.json({ error: { code: auth.code } }, { status: 403 });
  const eventId = Number(rawEventId);
  const body = await request.json().catch(() => null) as { status?: unknown } | null;
  if (!Number.isSafeInteger(eventId) || (body?.status !== "executed" && body?.status !== "failed"))
    return Response.json({ error: { code: "INVALID_ACK" } }, { status: 400 });
  touchPlayerCommunication(id);
  if (!acknowledgePlayerEvent(id, eventId, body.status)) return Response.json({ error: { code: "EVENT_NOT_FOUND" } }, { status: 404 });
  return new Response(null, { status: 204 });
}
