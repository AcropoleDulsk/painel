import { sendPlaybackCommand } from "@/lib/storage";
import type { PlaybackCommandType } from "@/lib/engine-types";
import { deliverPlayerOutbox } from "@/lib/player-outbox";

const commands = new Set<PlaybackCommandType>(["play", "pause", "next", "previous", "restart"]);

export async function POST(request: Request, context: RouteContext<"/api/displays/[id]/control">) {
  const { id } = await context.params;
  const body = await request.json().catch(() => null) as { command?: PlaybackCommandType; actionId?: unknown } | null;
  if (!body?.command || !commands.has(body.command)) return Response.json({ error: "Comando inválido." }, { status: 400 });
  if (typeof body.actionId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(body.actionId)) return Response.json({ error: "actionId inválido." }, { status: 400 });
  try {
    const operation = await sendPlaybackCommand(id, body.command, body.actionId, JSON.stringify({ command: body.command }));
    if (!operation) return Response.json({ error: "Tela não encontrada." }, { status: 404 });
    const eventId = await deliverPlayerOutbox(operation.outbox);
    return Response.json({ control: operation.result, realtime: eventId ? { command: { commandId: String(eventId) } } : null });
  } catch (error) {
    if (error instanceof Error && error.message === "ACTION_ID_CONFLICT") return Response.json({ error: "actionId já utilizado com outra operação." }, { status: 409 });
    throw error;
  }
}
