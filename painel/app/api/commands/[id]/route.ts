import { getPlayerEventStatus } from "@/lib/player-event-channel";

export const runtime = "nodejs";

export async function GET(_request: Request, context: RouteContext<"/api/commands/[id]">) {
  const { id } = await context.params;
  const eventId = Number(id);
  const displayId = new URL(_request.url).searchParams.get("displayId");
  if (!displayId || !Number.isSafeInteger(eventId)) return Response.json({ error: "Comando inválido." }, { status: 400 });
  const status = getPlayerEventStatus(displayId, eventId);
  if (!status) return Response.json({ error: "Comando não encontrado." }, { status: 404 });
  return Response.json({ commandId: id, status: status === "executed" ? "acknowledged" : status }, { headers: { "Cache-Control": "no-store" } });
}
