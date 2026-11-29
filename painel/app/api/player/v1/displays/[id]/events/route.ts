import { authenticatePlayer } from "@/lib/storage";
import { touchPlayerCommunication, waitForPlayerEvents } from "@/lib/player-event-channel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const auth = await authenticatePlayer(id, request.headers.get("x-player-id") ?? "", request.headers.get("x-binding-token") ?? "");
  if (auth.code === "DISPLAY_NOT_FOUND") return Response.json({ error: { code: auth.code } }, { status: 404 });
  if (auth.code === "PLAYER_UNLINKED") return Response.json({ error: { code: auth.code } }, { status: 403 });
  const afterValue = new URL(request.url).searchParams.get("after") ?? "0";
  const after = Number(afterValue);
  if (!Number.isSafeInteger(after) || after < 0) return Response.json({ error: { code: "INVALID_CURSOR" } }, { status: 400 });
  touchPlayerCommunication(id);
  const events = await waitForPlayerEvents(id, after, 25_000, request.signal);
  if (!events.length) return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  return Response.json({ events }, { headers: { "Cache-Control": "no-store" } });
}
