import { updatePlayerStatus } from "@/lib/storage";
export const runtime = "nodejs";
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return Response.json({ error: { code: "INVALID_REQUEST", message: "JSON inválido." } }, { status: 400 }); }
  const { displayId, playerId, revision, state, message, cacheBytes, playbackState, currentIndex, controlSequence } = body;
  if (typeof displayId !== "string" || typeof playerId !== "string" || !["syncing", "ready", "error"].includes(String(state)) || !(revision === null || Number.isInteger(revision))) return Response.json({ error: { code: "INVALID_REQUEST", message: "Status inválido." } }, { status: 400 });
  const result = await updatePlayerStatus(displayId, request.headers.get("x-binding-token") ?? "", { playerId, revision: revision as number | null, state: state as "syncing" | "ready" | "error", ...(typeof message === "string" ? { message: message.slice(0, 200) } : {}), ...(typeof cacheBytes === "number" ? { cacheBytes } : {}), ...(["playing", "paused"].includes(String(playbackState)) ? { playbackState: playbackState as "playing" | "paused" } : {}), ...(Number.isInteger(currentIndex) ? { currentIndex: currentIndex as number } : {}), ...(Number.isInteger(controlSequence) ? { controlSequence: controlSequence as number } : {}) });
  if (result.code === "DISPLAY_NOT_FOUND") return Response.json({ error: { code: result.code, message: "Display não encontrado." } }, { status: 404 });
  if (result.code === "PLAYER_UNLINKED") return Response.json({ error: { code: result.code, message: "Este dispositivo foi desconectado do painel." } }, { status: 403 });
  return new Response(null, { status: 204 });
}
