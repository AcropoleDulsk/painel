import { getDisplay } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(_request: Request, context: RouteContext<"/api/displays/[id]/current">) {
  const { id } = await context.params;
  const display = await getDisplay(id);
  if (!display) return Response.json({ error: "Tela não encontrada." }, { status: 404 });
  return Response.json({
    id: display.id,
    name: display.name,
    orientation: display.draft.orientation,
    imageUrl: display.draft.items.length ? `/api/displays/${display.id}/media/current` : null,
    updatedAt: display.draft.updatedAt,
  }, { headers: { "Cache-Control": "no-store" } });
}
