export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { recoverPlayerOutbox } = await import("./lib/player-outbox");
  await recoverPlayerOutbox();
  await import("./lib/discovery-server");
}
