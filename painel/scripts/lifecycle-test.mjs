const base = process.env.TEST_SERVER_URL || "http://127.0.0.1:3310";
const assert = (condition, message) => {
  if (!condition) throw new Error(`FALHA: ${message}`);
  console.log(`OK: ${message}`);
};
async function request(path, init = {}) {
  const response = await fetch(`${base}${path}`, init);
  const body = response.status === 204 ? null : await response.json();
  return { response, body };
}
let actionSequence = 0;
const json = (path, method, body, headers = {}) =>
  request(path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(
      method === "POST" && /\/api\/displays\/[^/]+\/(queue|control)$/.test(path) && body.actionId === undefined
        ? { ...body, actionId: `lifecycle-${String(++actionSequence).padStart(8, "0")}` }
        : body,
    ),
  });
const auth = (playerId, token) => ({
  "X-Player-Id": playerId,
  "X-Binding-Token": token,
});
async function upload(path, name, type) {
  const bytes = await readFile(path);
  const form = new FormData();
  form.append("file", new File([bytes], name, { type }));
  const result = await request("/api/media", { method: "POST", body: form });
  assert(result.response.status === 201, `upload real de ${name}`);
  return result.body.media;
}

const reception = (
  await json("/api/displays", "POST", {
    name: "Recepção",
    orientation: "landscape",
  })
).body.display;
const checkout = (
  await json("/api/displays", "POST", {
    name: "Caixa",
    orientation: "portrait",
  })
).body.display;
assert(
  !reception.playerBinding && checkout.draft.orientation === "portrait",
  "display nasce sem player e preserva orientação",
);

const first = await json("/api/player/v1/connect", "POST", {
  displayId: reception.id,
  playerId: "player-00000001",
});
assert(
  first.response.ok && first.body.bindingToken,
  "player conecta a display existente sem dispositivo",
);
const firstToken = first.body.bindingToken;
const image = await upload(
  "../player/assets/favicon.png",
  "small.png",
  "image/png",
);
const video = await upload(
  "/private/tmp/paineldigital-test.mp4",
  "real.mp4",
  "video/mp4",
);

const noticeDisplay = (
  await json("/api/displays", "POST", { name: "Avisos", purpose: "notice" })
).body.display;
const noticeDraft = await json(
  `/api/displays/${noticeDisplay.id}/draft`,
  "PUT",
  {
    orientation: "landscape",
    items: [],
    notice: {
      title: "Comunicado",
      message: "Atendimento até as 18h.",
      imageMediaId: image.id,
      showDateTime: true,
      template: "editorial",
    },
  },
);
assert(noticeDraft.response.ok, "aviso com imagem salvo no rascunho");
assert(
  (await json(`/api/displays/${noticeDisplay.id}/publish`, "POST", {})).response
    .ok,
  "aviso publicado sem exigir playlist",
);
const noticeConnection = await json("/api/player/v1/connect", "POST", {
  displayId: noticeDisplay.id,
  playerId: "player-notice",
});
const noticeManifest = await request(
  `/api/player/v1/displays/${noticeDisplay.id}/manifest`,
  { headers: auth("player-notice", noticeConnection.body.bindingToken) },
);
assert(
  noticeManifest.response.ok &&
    noticeManifest.body.notice.image?.sha256 === image.sha256 &&
    !("imageMediaId" in noticeManifest.body.notice),
  "manifesto expõe imagem pública e não vaza ID administrativo do aviso",
);
const noticeBytes = Buffer.from(
  await (
    await fetch(new URL(noticeManifest.body.notice.image.url, base))
  ).arrayBuffer(),
);
assert(
  createHash("sha256").update(noticeBytes).digest("hex") ===
    noticeManifest.body.notice.image.sha256,
  "imagem do aviso possui tamanho e SHA-256 verificáveis",
);

const queueDisplay = (
  await json("/api/displays", "POST", { name: "Fila", purpose: "queue" })
).body.display;
assert(
  (await json(`/api/displays/${queueDisplay.id}/publish`, "POST", {})).response
    .ok,
  "fila publicada sem exigir playlist",
);
const directSwitch = await json("/api/player/v1/connect", "POST", {
  displayId: queueDisplay.id,
  playerId: "player-notice",
});
assert(
  directSwitch.response.ok &&
    !(await request(`/api/displays/${noticeDisplay.id}`)).body.display
      .playerBinding,
  "um player conectado diretamente troca de tela sem manter vínculo duplicado",
);
const firstCall = await json(`/api/displays/${queueDisplay.id}/queue`, "POST", {
  next: true,
  location: "Guichê 01",
});
await new Promise((resolve) => setTimeout(resolve, 2));
const repeatedCall = await json(
  `/api/displays/${queueDisplay.id}/queue`,
  "POST",
  { action: "repeat" },
);
assert(
  firstCall.body.call.id === repeatedCall.body.call.id &&
    firstCall.body.call.calledAt !== repeatedCall.body.call.calledAt,
  "repetição preserva a chamada e renova seu evento de anúncio",
);
await new Promise((resolve) => setTimeout(resolve, 2));
const secondCall = await json(`/api/displays/${queueDisplay.id}/queue`, "POST", {
  next: true,
  location: "Guichê 02",
});
await new Promise((resolve) => setTimeout(resolve, 2));
const previousCall = await json(
  `/api/displays/${queueDisplay.id}/queue`,
  "POST",
  { action: "previous" },
);
assert(
  previousCall.response.ok &&
    previousCall.body.call.id === firstCall.body.call.id &&
    previousCall.body.call.id !== secondCall.body.call.id &&
    previousCall.body.call.calledAt !== repeatedCall.body.call.calledAt,
  "anterior recupera a chamada válida do histórico e renova o evento",
);
async function createCursorQueue(name) {
  const display = (
    await json("/api/displays", "POST", { name, purpose: "queue" })
  ).body.display;
  await json(`/api/displays/${display.id}/draft`, "PUT", {
    orientation: "landscape",
    items: [],
    queue: {
      ...display.draft.queue,
      mode: "ticket",
      historyLimit: 10,
      destinationRequired: false,
    },
  });
  await json(`/api/displays/${display.id}/publish`, "POST", {});
  return display;
}
async function callNext(displayId) {
  return json(`/api/displays/${displayId}/queue`, "POST", { next: true });
}
async function queueAction(displayId, action) {
  await new Promise((resolve) => setTimeout(resolve, 2));
  return json(`/api/displays/${displayId}/queue`, "POST", { action });
}

const shortCursorQueue = await createCursorQueue("Regressão cursor curto");
let shortCall;
for (let sequence = 1; sequence <= 5; sequence += 1) {
  shortCall = await callNext(shortCursorQueue.id);
  assert(
    shortCall.body.call.ticket === String(sequence).padStart(3, "0"),
    `cursor curto avança para ${sequence}`,
  );
}
const shortPrevious = await queueAction(shortCursorQueue.id, "previous");
assert(
  shortPrevious.body.call.ticket === "004" &&
    shortPrevious.body.display.draft.queue.sequence === 4,
  "anterior move o cursor operacional de 5 para 4",
);
const shortNext = await callNext(shortCursorQueue.id);
assert(
  shortNext.body.call.ticket === "005" &&
    shortNext.body.display.draft.queue.sequence === 5,
  "próximo avança do cursor atual 4 para 5",
);

const longCursorQueue = await createCursorQueue("Regressão cursor longo");
for (let sequence = 1; sequence <= 10; sequence += 1) {
  await callNext(longCursorQueue.id);
}
for (let expected = 9; expected >= 4; expected -= 1) {
  const navigated = await queueAction(longCursorQueue.id, "previous");
  assert(
    navigated.body.call.ticket === String(expected).padStart(3, "0") &&
      navigated.body.display.draft.queue.sequence === expected,
    `anterior mantém cursor operacional em ${expected}`,
  );
}
const repeatedFour = await queueAction(longCursorQueue.id, "repeat");
assert(
  repeatedFour.body.call.ticket === "004" &&
    repeatedFour.body.display.draft.queue.sequence === 4,
  "repetir mantém chamada e cursor em 4",
);
const nextAfterRepeat = await callNext(longCursorQueue.id);
assert(
  nextAfterRepeat.body.call.ticket === "005" &&
    nextAfterRepeat.body.display.draft.queue.sequence === 5,
  "próximo após repetir avança de 4 para 5",
);
const persistedCursor = await request(`/api/displays/${longCursorQueue.id}`);
assert(
  persistedCursor.body.display.draft.queue.current.ticket === "005" &&
    persistedCursor.body.display.draft.queue.sequence === 5,
  "cursor operacional persiste após recarregar a tela",
);
assert(
  persistedCursor.body.display.draft.queue.history[0].id ===
      nextAfterRepeat.body.call.id &&
    persistedCursor.body.display.draft.queue.history.some(
      (call) => call.ticket === "004",
    ) &&
    persistedCursor.body.display.draft.queue.history.filter(
      (call) => call.ticket === "005",
    ).length === 2,
  "histórico preserva auditoria e registra o novo evento operacional",
);
const numericDisplay = (
  await json("/api/displays", "POST", {
    name: "Fila numérica",
    purpose: "queue",
  })
).body.display;
await json(`/api/displays/${numericDisplay.id}/draft`, "PUT", {
  orientation: "landscape",
  items: [],
  queue: {
    ...numericDisplay.draft.queue,
    mode: "ticket",
    destinationRequired: false,
  },
});
const numericCall = await json(
  `/api/displays/${numericDisplay.id}/queue`,
  "POST",
  { next: true },
);
assert(
  numericCall.response.ok && numericCall.body.call.ticket === "001",
  "senha numérica não recebe prefixo",
);
const noShowDisabled = await json(
  `/api/displays/${numericDisplay.id}/queue`,
  "POST",
  { action: "no_show" },
);
assert(
  noShowDisabled.response.status === 400,
  "ausente é rejeitado quando a opção está desabilitada",
);
const nameDisplay = (
  await json("/api/displays", "POST", {
    name: "Fila por nome",
    purpose: "queue",
  })
).body.display;
await json(`/api/displays/${nameDisplay.id}/draft`, "PUT", {
  orientation: "portrait",
  items: [],
  queue: {
    ...nameDisplay.draft.queue,
    mode: "name",
    destinationRequired: false,
  },
});
const invalidNameNext = await json(
  `/api/displays/${nameDisplay.id}/queue`,
  "POST",
  { next: true },
);
assert(
  invalidNameNext.response.status === 400,
  "fila por nome exige chamada nominal",
);
const namedCall = await json(`/api/displays/${nameDisplay.id}/queue`, "POST", {
  name: "Maria",
});
assert(
  namedCall.response.ok &&
    namedCall.body.call.name === "Maria" &&
    !namedCall.body.call.ticket,
  "chamada nominal não inventa senha",
);
const playlist = [
  { id: "111111111111", mediaId: image.id, durationSeconds: 1 },
  { id: "222222222222", mediaId: image.id, durationSeconds: 1 },
  { id: "333333333333", mediaId: video.id },
];
for (const orientation of [
  "landscape",
  "portrait",
  "landscape-inverted",
  "portrait-inverted",
]) {
  const draft = await json(`/api/displays/${reception.id}/draft`, "PUT", {
    orientation,
    items: playlist,
  });
  assert(
    draft.response.ok && draft.body.display.draft.orientation === orientation,
    `orientação ${orientation} preservada`,
  );
}
assert(
  (await json(`/api/displays/${reception.id}/publish`, "POST", {})).response.ok,
  "playlist imagem → imagem → vídeo publicada",
);
const manifest = await request(
  `/api/player/v1/displays/${reception.id}/manifest`,
  { headers: auth("player-00000001", firstToken) },
);
assert(
  manifest.response.ok &&
    manifest.body.playlist.items.length === 3 &&
    manifest.body.orientation === "portrait-inverted",
  "manifesto autenticado preserva playlist e orientação",
);
for (const item of manifest.body.playlist.items) {
  const response = await fetch(new URL(item.media.url, base));
  const bytes = Buffer.from(await response.arrayBuffer());
  assert(
    response.ok &&
      bytes.length === item.media.size &&
      createHash("sha256").update(bytes).digest("hex") === item.media.sha256,
    `tamanho e SHA-256 válidos para ${item.id}`,
  );
}
const ready = await json(
  "/api/player/v1/status",
  "POST",
  {
    displayId: reception.id,
    playerId: "player-00000001",
    revision: manifest.body.revision,
    state: "ready",
  },
  { "X-Binding-Token": firstToken },
);
assert(ready.response.status === 204, "player confirma revisão sincronizada");
const occupied = await json("/api/player/v1/connect", "POST", {
  displayId: reception.id,
  playerId: "player-00000002",
});
assert(
  occupied.response.status === 409 &&
    occupied.body.error.code === "DISPLAY_OCCUPIED",
  "display ocupado não é sobrescrito silenciosamente",
);
const replaced = await json("/api/player/v1/connect", "POST", {
  displayId: reception.id,
  playerId: "player-00000002",
  replace: true,
});
assert(
  replaced.response.ok && replaced.body.bindingToken !== firstToken,
  "substituição gera novo vínculo",
);
const oldPlayer = await request(
  `/api/player/v1/displays/${reception.id}/manifest`,
  { headers: auth("player-00000001", firstToken) },
);
assert(
  oldPlayer.response.status === 403 &&
    oldPlayer.body.error.code === "PLAYER_UNLINKED",
  "player substituído recebe PLAYER_UNLINKED",
);

const panelDisconnect = await request(`/api/displays/${reception.id}/player`, {
  method: "DELETE",
});
assert(
  panelDisconnect.response.ok && !panelDisconnect.body.display.playerBinding,
  "painel desconecta dispositivo sem excluir display",
);
const disconnectedPlayer = await request(
  `/api/player/v1/displays/${reception.id}/manifest`,
  { headers: auth("player-00000002", replaced.body.bindingToken) },
);
assert(
  disconnectedPlayer.response.status === 403 &&
    disconnectedPlayer.body.error.code === "PLAYER_UNLINKED",
  "player detecta desconexão inequívoca",
);
const stillThere = await request(`/api/displays/${reception.id}`);
assert(
  stillThere.response.ok && stillThere.body.display.name === "Recepção",
  "display e configuração permanecem após desconectar",
);

const reconnected = await json("/api/player/v1/connect", "POST", {
  displayId: reception.id,
  playerId: "player-00000002",
});
assert(reconnected.response.ok, "mesmo player reconecta ao mesmo display");
const selfDisconnect = await json(
  "/api/player/v1/disconnect",
  "POST",
  { displayId: reception.id },
  auth("player-00000002", reconnected.body.bindingToken),
);
assert(
  selfDisconnect.response.status === 204,
  "player encerra o próprio vínculo",
);

const newScreenPairing = await json("/api/pairing/request", "POST", {
  playerId: "player-new-screen",
  playerName: "TV do Salão",
  platform: "Android / Player",
  protocolVersion: 1,
});
const newScreenClaim = await json("/api/pairing/claim", "POST", {
  code: newScreenPairing.body.code,
  name: "TV do Salão",
  orientation: "portrait",
});
assert(
  newScreenClaim.response.ok &&
    newScreenClaim.body.display.name === "TV do Salão" &&
    newScreenClaim.body.display.draft.orientation === "portrait",
  "dispositivo próximo cria e conecta nova tela com orientação inicial",
);

const pairing = await json("/api/pairing/request", "POST", {
  playerId: "player-00000003",
  playerName: "TV próxima",
  platform: "Android / Player",
  protocolVersion: 1,
});
assert(
  pairing.response.status === 201 && /^\d{6}$/.test(pairing.body.code),
  "pareamento identifica player físico",
);
const nearby = await request("/api/pairing/pending");
assert(
  nearby.body.pairings.some(
    (item) =>
      item.playerId === "player-00000003" && item.playerName === "TV próxima",
  ),
  "player não vinculado aparece como dispositivo próximo",
);
const claim = await json("/api/pairing/claim", "POST", {
  code: pairing.body.code,
  displayId: reception.id,
});
assert(claim.response.ok, "pareamento conecta a display existente");
const nearbyAfterClaim = await request("/api/pairing/pending");
assert(
  !nearbyAfterClaim.body.pairings.some(
    (item) => item.playerId === "player-00000003",
  ),
  "player vinculado deixa de aparecer como disponível",
);
const pairingStatus = await request(
  `/api/pairing/status/${pairing.body.token}`,
);
assert(
  pairingStatus.body.bindingToken &&
    pairingStatus.body.displayName === "Recepção",
  "player recebe nome e token do vínculo",
);

const pairing2 = await json("/api/pairing/request", "POST", {
  playerId: "player-00000004",
  playerName: "TV substituta",
  platform: "Android / Player",
  protocolVersion: 1,
});
const conflict = await json("/api/pairing/claim", "POST", {
  code: pairing2.body.code,
  displayId: reception.id,
});
assert(
  conflict.response.status === 409 && conflict.body.code === "DISPLAY_OCCUPIED",
  "pareamento também exige confirmação de substituição",
);
const replacement = await json("/api/pairing/claim", "POST", {
  code: pairing2.body.code,
  displayId: reception.id,
  replace: true,
});
assert(replacement.response.ok, "substituição confirmada no pareamento");
const replacementStatus = await request(
  `/api/pairing/status/${pairing2.body.token}`,
);

await json(
  "/api/player/v1/disconnect",
  "POST",
  { displayId: reception.id },
  auth("player-00000004", replacementStatus.body.bindingToken),
);
const availableAgain = await json("/api/pairing/request", "POST", {
  playerId: "player-00000004",
  playerName: "TV substituta",
  platform: "Android / Player",
  protocolVersion: 1,
});
assert(
  availableAgain.response.ok &&
    (await request("/api/pairing/pending")).body.pairings.some(
      (item) => item.playerId === "player-00000004",
    ),
  "player desconectado volta a ficar disponível",
);
const switched = await json("/api/player/v1/connect", "POST", {
  displayId: checkout.id,
  playerId: "player-00000004",
});
assert(switched.response.ok, "player troca de Recepção para Caixa");
const receptionAfterSwitch = await request(`/api/displays/${reception.id}`);
assert(
  !receptionAfterSwitch.body.display.playerBinding,
  "display antigo fica sem dispositivo após troca",
);

await request(`/api/displays/${checkout.id}`, { method: "DELETE" });
const deleted = await request(
  `/api/player/v1/displays/${checkout.id}/manifest`,
  { headers: auth("player-00000004", switched.body.bindingToken) },
);
assert(
  deleted.response.status === 404 &&
    deleted.body.error.code === "DISPLAY_NOT_FOUND",
  "player vinculado recebe DISPLAY_NOT_FOUND após exclusão",
);
console.log("CICLO DE VIDA CONCLUÍDO");
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
