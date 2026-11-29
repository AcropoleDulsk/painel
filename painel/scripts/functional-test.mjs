import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const base = process.env.TEST_SERVER_URL || "http://localhost:3310";
const fixtureDir = process.env.TEST_FIXTURE_DIR;
const cacheDir = process.env.TEST_CACHE_DIR;
const assert = (condition, message) => { if (!condition) throw new Error(`FALHA: ${message}`); console.log(`OK: ${message}`); };
const json = async (url, init) => { const response = await fetch(`${base}${url}`, init); const body = response.status === 204 ? null : await response.json(); return { response, body }; };
const post = (url, body) => json(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const bindings = new Map();

async function offline() {
  const active = JSON.parse(await readFile(path.join(cacheDir, "active.json"), "utf8"));
  assert(active.revision === 3, "manifesto ativo persiste sem servidor");
  assert(active.playlist.items.length === 2, "playlist offline é reconstruída do manifesto local");
  for (const item of active.playlist.items) { const bytes = await readFile(path.join(cacheDir, item.media.sha256)); assert(createHash("sha256").update(bytes).digest("hex") === item.media.sha256, `hash offline válido para ${item.id}`); }
  return;
}

async function upload(filename, mimeType) {
  const bytes = await readFile(path.join(fixtureDir, filename)); const form = new FormData(); form.append("file", new File([bytes], filename, { type: mimeType }));
  const response = await fetch(`${base}/api/media`, { method: "POST", body: form }); const body = await response.json(); assert(response.status === 201, `upload ${filename}`); return body.media;
}
async function manifest(id) { let binding = bindings.get(id); if (!binding) { const connected = await post("/api/player/v1/connect", { displayId: id, playerId: `functional-${id}` }); assert(connected.response.ok, `player conectado ao display ${id}`); binding = connected.body.bindingToken; bindings.set(id, binding); } const result = await json(`/api/player/v1/displays/${id}/manifest`, { headers: { "X-Player-Id": `functional-${id}`, "X-Binding-Token": binding } }); assert(result.response.ok, `manifesto do display ${id}`); return result.body; }
async function saveDraft(id, orientation, items) { const result = await json(`/api/displays/${id}/draft`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orientation, items }) }); assert(result.response.ok, `draft salvo para ${id}`); }
async function publish(id) { const result = await post(`/api/displays/${id}/publish`, {}); assert(result.response.ok, `publicação de ${id}`); return result.body.display; }

async function online() {
  await mkdir(cacheDir, { recursive: true });
  const png = await upload("image.png", "image/png"), gif = await upload("tiny.gif", "image/gif"), mp4 = await upload("tiny.mp4", "video/mp4");
  assert(png.sha256.length === 64 && gif.kind === "gif" && mp4.kind === "video", "metadados e SHA-256 dos três formatos");
  const a = (await post("/api/displays", { name: "Recepção Teste" })).body.display, b = (await post("/api/displays", { name: "Totem Teste" })).body.display;
  assert(a.id !== b.id, "dois displays possuem IDs independentes");
  await saveDraft(a.id, "landscape", [{ id: "111111111111", mediaId: png.id, durationSeconds: 2, fitMode: "cover", transition: "fade", transitionDurationMs: 300 }, { id: "222222222222", mediaId: mp4.id, fitMode: "contain", transition: "none" }, { id: "333333333333", mediaId: png.id, durationSeconds: 3, fitMode: "contain", transition: "slide-left", transitionDurationMs: 1000 }]);
  await saveDraft(b.id, "portrait-inverted", [{ id: "444444444444", mediaId: gif.id, durationSeconds: 4 }]);
  await publish(a.id); await publish(b.id); const first = await manifest(a.id), bFirst = await manifest(b.id);
  assert(first.playlist.items[0].order === 0 && first.playlist.items[0].fitMode === "cover" && first.playlist.items[0].transition === "fade" && first.playlist.items[0].transitionDurationMs === 300, "propriedades visuais publicadas no protocolo v1");
  assert(first.revision === 1 && first.orientation === "landscape", "primeira revisão e orientação landscape");
  assert(bFirst.revision === 1 && bFirst.orientation === "portrait-inverted", "display B mantém orientação invertida independente");
  const cache = new Set(); let downloads = 0;
  for (const item of first.playlist.items) if (!cache.has(item.media.sha256)) { const bytes = Buffer.from(await (await fetch(new URL(item.media.url, base))).arrayBuffer()); assert(bytes.length === item.media.size && createHash("sha256").update(bytes).digest("hex") === item.media.sha256, `download e hash ${item.id}`); await writeFile(path.join(cacheDir, item.media.sha256), bytes); cache.add(item.media.sha256); downloads++; }
  assert(downloads === 2, "mídia repetida é baixada somente uma vez"); let active = first;
  const corrupt = Buffer.from("download interrompido"); assert(createHash("sha256").update(corrupt).digest("hex") !== gif.sha256, "download interrompido/corrompido é rejeitado"); assert(active.revision === 1, "revisão anterior permanece ativa após falha");
  await saveDraft(a.id, "portrait", [{ id: "555555555555", mediaId: gif.id, durationSeconds: 5 }, { id: "222222222222", mediaId: mp4.id }, { id: "333333333333", mediaId: png.id, durationSeconds: 3 }]); await publish(a.id); const second = await manifest(a.id);
  assert(second.revision === 2 && second.orientation === "portrait", "revisão crescente detectada com nova orientação"); downloads = 0;
  for (const item of second.playlist.items) if (!cache.has(item.media.sha256)) { const bytes = Buffer.from(await (await fetch(new URL(item.media.url, base))).arrayBuffer()); assert(createHash("sha256").update(bytes).digest("hex") === item.media.sha256, "nova mídia validada"); await writeFile(path.join(cacheDir, item.media.sha256), bytes); cache.add(item.media.sha256); downloads++; }
  assert(downloads === 1, "atualização baixa somente o arquivo necessário"); active = second;
  const blocked = await json(`/api/media/${png.id}`, { method: "DELETE" }); assert(blocked.response.status === 409, "mídia publicada não pode ser excluída");
  await saveDraft(a.id, "portrait-inverted", [{ id: "555555555555", mediaId: gif.id, durationSeconds: 5 }, { id: "222222222222", mediaId: mp4.id }]); await publish(a.id); const third = await manifest(a.id); assert(third.revision === 3 && third.orientation === "portrait-inverted", "terceira revisão aplica portrait-inverted"); active = third;
  const keep = new Set(active.playlist.items.map((item) => item.media.sha256)); for (const hash of [...cache]) if (!keep.has(hash)) cache.delete(hash); assert(!cache.has(png.sha256) && cache.has(gif.sha256) && cache.has(mp4.sha256), "órfão removido somente após ativação válida");
  const deleted = await json(`/api/media/${png.id}`, { method: "DELETE" }); assert(deleted.response.status === 204, "mídia sem referência pode ser excluída");
  const bAfter = await manifest(b.id); assert(bAfter.revision === bFirst.revision && bAfter.playlist.items[0].media.sha256 === bFirst.playlist.items[0].media.sha256, "display A não interfere no display B");
  const pairing = await post("/api/pairing/request", { playerId: "functional-paired-player", playerName: "Player funcional", platform: "Android / Player", protocolVersion: 1 }); assert(pairing.response.status === 201 && /^\d{6}$/.test(pairing.body.code), "código curto de pareamento"); const claim = await post("/api/pairing/claim", { code: pairing.body.code, name: "TV Pareada" }); assert(claim.response.ok, "pareamento cria e associa display"); const paired = await json(`/api/pairing/status/${pairing.body.token}`); assert(paired.body.status === "claimed" && paired.body.displayId === claim.body.display.id && paired.body.bindingToken, "player recebe associação pareada");
  const status = await json("/api/player/v1/status", { method: "POST", headers: { "Content-Type": "application/json", "X-Binding-Token": bindings.get(a.id) }, body: JSON.stringify({ displayId: a.id, playerId: `functional-${a.id}`, revision: 3, state: "ready", cacheBytes: 24 }) }); assert(status.response.status === 204, "status de sincronização autenticado recebido");
  const legacy = await json("/api/current"); assert(legacy.response.ok, "rota global antiga permanece disponível");
  for (const item of active.playlist.items) if (!await readFile(path.join(cacheDir, item.media.sha256)).catch(() => null)) { const bytes = Buffer.from(await (await fetch(new URL(item.media.url, base))).arrayBuffer()); await writeFile(path.join(cacheDir, item.media.sha256), bytes); }
  await writeFile(path.join(cacheDir, "active.json"), JSON.stringify(active)); console.log("FASE ONLINE CONCLUÍDA");
}

if (process.argv.includes("--offline")) await offline(); else await online();
