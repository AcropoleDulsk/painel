import { readCurrentImage } from "@/lib/storage";
export const runtime = "nodejs";
export async function GET() {
  const metadata = await readCurrentImage();
  return Response.json({ imageUrl: metadata ? "/api/media/current" : null, updatedAt: metadata?.updatedAt ?? null }, { headers: { "Cache-Control": "no-store" } });
}
