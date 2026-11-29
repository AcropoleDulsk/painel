import { readFile } from "node:fs/promises";
import path from "node:path";
import { readCurrentImage, storageDirectory } from "@/lib/storage";
export const runtime = "nodejs";
export async function GET() {
  const metadata = await readCurrentImage();
  if (!metadata) return Response.json({ error: "Nenhuma imagem configurada." }, { status: 404 });
  try {
    const image = await readFile(path.join(storageDirectory, metadata.filename));
    return new Response(image, { headers: { "Content-Type": metadata.contentType, "Cache-Control": "no-store" } });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return Response.json({ error: "Arquivo da imagem não encontrado." }, { status: 404 });
    throw error;
  }
}
