import { readDisplayMedia } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(_request: Request, context: RouteContext<"/api/displays/[id]/media/current">) {
  const { id } = await context.params;
  const media = await readDisplayMedia(id);
  if (!media) return Response.json({ error: "Nenhuma imagem configurada para esta tela." }, { status: 404 });
  return new Response(new Uint8Array(media.bytes), { headers: { "Content-Type": media.metadata.contentType, "Cache-Control": "no-store" } });
}
