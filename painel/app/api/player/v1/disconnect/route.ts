import { unlinkPlayer } from "@/lib/storage";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return Response.json({ error: { code: "INVALID_REQUEST", message: "JSON inválido." } }, { status: 400 }); }
  const displayId = typeof body.displayId === "string" ? body.displayId : "";
  const playerId = request.headers.get("x-player-id") ?? "";
  const token = request.headers.get("x-binding-token") ?? "";
  const result = await unlinkPlayer(displayId, playerId, token);
  if (result === "DISPLAY_NOT_FOUND") return Response.json({ error: { code: result, message: "Display não encontrado." } }, { status: 404 });
  if (result === "PLAYER_UNLINKED") return Response.json({ error: { code: result, message: "Este dispositivo não está mais vinculado à tela." } }, { status: 403 });
  return new Response(null, { status: 204 });
}
