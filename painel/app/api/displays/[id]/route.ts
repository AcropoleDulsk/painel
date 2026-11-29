import { deleteDisplay, displayOrientations, getDisplay, updateDisplay, type DisplayOrientation } from "@/lib/storage";
import { displayPurposes, type DisplayPurpose } from "@/lib/engine-types";
import { removePlayerEventChannel } from "@/lib/player-event-channel";

export const runtime = "nodejs";

export async function GET(_request: Request, context: RouteContext<"/api/displays/[id]">) {
  const { id } = await context.params;
  const display = await getDisplay(id);
  if (!display) return Response.json({ error: "Tela não encontrada." }, { status: 404 });
  return Response.json({ display }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: Request, context: RouteContext<"/api/displays/[id]">) {
  const { id } = await context.params;
  let body: { name?: unknown; orientation?: unknown; purpose?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Envie um JSON válido." }, { status: 400 });
  }
  const changes: { name?: string; orientation?: DisplayOrientation; purpose?: DisplayPurpose } = {};
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim()) return Response.json({ error: "Informe um nome válido." }, { status: 400 });
    if (body.name.trim().length > 80) return Response.json({ error: "O nome deve ter no máximo 80 caracteres." }, { status: 400 });
    changes.name = body.name.trim();
  }
  if (body.orientation !== undefined) {
    if (!displayOrientations.includes(body.orientation as DisplayOrientation)) return Response.json({ error: "Orientação inválida." }, { status: 400 });
    changes.orientation = body.orientation as DisplayOrientation;
  }
  if (body.purpose !== undefined) {
    if (!displayPurposes.includes(body.purpose as DisplayPurpose)) return Response.json({ error: "Finalidade inválida." }, { status: 400 });
    changes.purpose = body.purpose as DisplayPurpose;
  }
  if (!Object.keys(changes).length) return Response.json({ error: "Nenhuma alteração válida foi informada." }, { status: 400 });
  const display = await updateDisplay(id, changes);
  if (!display) return Response.json({ error: "Tela não encontrada." }, { status: 404 });
  return Response.json({ display });
}

export async function DELETE(_request: Request, context: RouteContext<"/api/displays/[id]">) {
  const { id } = await context.params;
  if (!await deleteDisplay(id)) return Response.json({ error: "Tela não encontrada." }, { status: 404 });
  removePlayerEventChannel(id);
  return new Response(null, { status: 204 });
}
