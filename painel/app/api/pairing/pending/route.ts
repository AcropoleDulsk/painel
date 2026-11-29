import { listPendingPairings } from "@/lib/storage";
export const runtime = "nodejs";
export async function GET() { return Response.json({ pairings: await listPendingPairings() }, { headers: { "Cache-Control": "no-store" } }); }
