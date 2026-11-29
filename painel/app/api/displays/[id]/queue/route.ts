import { callQueue, transitionQueue } from "@/lib/storage";
import { deliverPlayerOutbox } from "@/lib/player-outbox";
export const runtime = "nodejs";
const actions = new Set(["previous", "repeat", "in_service", "completed", "no_show"]);
export async function POST(request: Request, context: RouteContext<"/api/displays/[id]/queue">) {
  const { id } = await context.params;
  let body: { ticket?: unknown; name?: unknown; location?: unknown; next?: unknown; action?: unknown; actionId?: unknown };
  try { body = await request.json(); } catch { return Response.json({ error: "Envie os dados da chamada." }, { status: 400 }); }
  try {
    if (typeof body.actionId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(body.actionId)) return Response.json({ error: "actionId inválido." }, { status: 400 });
    const input = { ...(typeof body.ticket === "string" ? { ticket: body.ticket } : {}), ...(typeof body.name === "string" ? { name: body.name } : {}), ...(typeof body.location === "string" ? { location: body.location } : {}), next: body.next === true };
    const fingerprint = JSON.stringify(typeof body.action === "string" && actions.has(body.action) ? { action: body.action } : input);
    const operation = typeof body.action === "string" && actions.has(body.action)
      ? await transitionQueue(id, body.action as "previous" | "repeat" | "in_service" | "completed" | "no_show", body.actionId, fingerprint)
      : await callQueue(id, input, body.actionId, fingerprint);
    if (!operation) return Response.json({ error: "Tela não encontrada." }, { status: 404 });
    const eventId = await deliverPlayerOutbox(operation.outbox);
    const display = operation.result;
    const realtime = eventId ? { command: { commandId: String(eventId) } } : null;
    return Response.json({ display, call: display.draft.queue.current, realtime });
  } catch (error) {
    if (error instanceof Error && error.message === "ACTION_ID_CONFLICT") return Response.json({ error: "actionId já utilizado com outra operação." }, { status: 409 });
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível atualizar a chamada." }, { status: 400 });
  }
}
