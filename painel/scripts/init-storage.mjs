import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(process.env.PAINEL_STORAGE_DIR || path.join(process.cwd(), "storage"));
const statePath = path.join(root, "engine.json");
const emptyState = {
  schemaVersion: 1,
  media: [],
  displays: [],
  pairings: [],
  playerOutbox: [],
  actionReceipts: [],
};

await Promise.all([
  mkdir(path.join(root, "library"), { recursive: true }),
  mkdir(path.join(root, "media"), { recursive: true }),
  mkdir(path.join(root, "uploads"), { recursive: true }),
]);

try {
  const existing = JSON.parse(await readFile(statePath, "utf8"));
  if (existing?.schemaVersion !== 1 || !Array.isArray(existing.media) || !Array.isArray(existing.displays) || !Array.isArray(existing.pairings))
    throw new Error("storage/engine.json existe, mas não possui um estado válido do Painel Digital.");
  console.log(`Storage existente preservado em ${root}`);
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
  // poka-yoke: a instalação cria um estado novo explícito em vez de reutilizar dados do empacotador [control]
  await writeFile(statePath, `${JSON.stringify(emptyState, null, 2)}\n`, { flag: "wx" });
  console.log(`Storage vazio criado em ${root}`);
}
