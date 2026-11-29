import { connectPlayer } from "@/lib/storage";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return Response.json({ error: { code: "INVALID_REQUEST", message: "JSON inválido." } }, { status: 400 }); }
  const { displayId, playerId } = body;
  if (typeof displayId !== "string" || typeof playerId !== "string" || playerId.length < 12) return Response.json({ error: { code: "INVALID_REQUEST", message: "Dados de conexão inválidos." } }, { status: 400 });
  const result = await connectPlayer(displayId, playerId, body.replace === true);
  if (result.code === "DISPLAY_NOT_FOUND") return Response.json({ error: { code: result.code, message: "Display não encontrado." } }, { status: 404 });
  if (result.code === "DISPLAY_OCCUPIED") return Response.json({ error: { code: result.code, message: `${result.display.name} já possui um dispositivo conectado.` } }, { status: 409 });
  return Response.json({ displayId: result.display.id, displayName: result.display.name, bindingToken: result.binding.token, protocolVersion: 1 });
}
