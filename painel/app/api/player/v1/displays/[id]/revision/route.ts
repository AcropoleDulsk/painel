import { authenticatePlayer } from "@/lib/storage";
export const runtime = "nodejs";
export async function GET(request: Request, context: RouteContext<"/api/player/v1/displays/[id]/revision">) {
  const { id } = await context.params;
  const auth = await authenticatePlayer(id, request.headers.get("x-player-id") ?? "", request.headers.get("x-binding-token") ?? "");
  if (auth.code === "DISPLAY_NOT_FOUND") return Response.json({ error: { code: auth.code, message: "Display não encontrado." } }, { status: 404 });
  if (auth.code === "PLAYER_UNLINKED") return Response.json({ error: { code: auth.code, message: "Este dispositivo foi desconectado do painel." } }, { status: 403 });
  if (!auth.display.publication) return Response.json({ revision: null }, { headers: { "Cache-Control": "no-store" } });
  return Response.json({ revision: auth.display.publication.revision, mediaRevision: auth.display.publication.mediaRevision ?? auth.display.publication.revision, publishedAt: auth.display.publication.publishedAt }, { headers: { "Cache-Control": "no-store" } });
}
