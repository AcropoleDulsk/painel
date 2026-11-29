import { publishDisplay } from "@/lib/storage";
import { deliverPlayerOutbox } from "@/lib/player-outbox";
export const runtime = "nodejs";
export async function POST(_request: Request, context: RouteContext<"/api/displays/[id]/publish">) { const { id } = await context.params; try { const operation = await publishDisplay(id); if (!operation) return Response.json({ error: "Tela não encontrada." }, { status: 404 }); await deliverPlayerOutbox(operation.outbox); return Response.json({ display: operation.display }); } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Não foi possível publicar." }, { status: 400 }); } }
