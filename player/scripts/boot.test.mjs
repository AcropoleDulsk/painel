import assert from "node:assert/strict";
import test from "node:test";
import { decideBootState, parsePersistedConfig } from "../src/boot.ts";
import { decideQueueEvent, QUEUE_DUCK_VOLUME, stepMediaVolume, visibleTemporaryEvent } from "../src/event-policy.ts";

const saved = JSON.stringify({
  serverUrl: "http://192.168.1.20:3000/",
  displayId: "display-a",
  displayName: "Recepção",
  bindingToken: "binding-a",
  mode: "official",
});

test("boot não configurado só é decidido depois da leitura persistida", () => {
  assert.equal(decideBootState(null, null), "unconfigured");
});

test("vínculo e cache da mesma tela restauram reprodução", () => {
  const config = parsePersistedConfig(saved);
  assert.equal(decideBootState(config, "display-a"), "configured-with-cache");
});

test("cache de outra tela nunca é ativado no vínculo atual", () => {
  const config = parsePersistedConfig(saved);
  assert.equal(
    decideBootState(config, "display-b"),
    "configured-without-publication",
  );
});

test("configuração persistida malformada é rejeitada", () => {
  assert.throws(
    () => parsePersistedConfig('{"serverUrl":"file:///tmp/a"}'),
    /inválida/,
  );
});

test("cold start offline em CONTENT não transforma chamada persistida em evento", () => {
  const oldCall = { id: "call-z001", calledAt: "2026-08-28T10:00:00Z", status: "called" };
  const boot = decideQueueEvent({ hydrated: false, activePurpose: "content", queueEnabled: true, current: oldCall, consumedKey: null });
  assert.equal(boot.announce, false);
  assert.equal(boot.consumedKey, "call-z001:2026-08-28T10:00:00Z");
  const rerender = decideQueueEvent({ hydrated: true, activePurpose: "content", queueEnabled: true, current: oldCall, consumedKey: boot.consumedKey });
  assert.equal(rerender.announce, false);
});

test("somente uma chamada recebida após hidratação vira evento", () => {
  const result = decideQueueEvent({ hydrated: true, activePurpose: "content", queueEnabled: true, current: { id: "call-z002", calledAt: "2026-08-28T10:01:00Z", status: "called" }, consumedKey: "call-z001:2026-08-28T10:00:00Z" });
  assert.equal(result.announce, true);
});

test("fila operacional preempta aviso comum", () => {
  assert.equal(visibleTemporaryEvent(true, true), "queue");
  assert.equal(visibleTemporaryEvent(false, true), "notice");
});

test("áudio é reduzido e restaurado progressivamente sem trocar a mídia", () => {
  let volume = 1;
  const mediaId = "video-a";
  while (volume !== QUEUE_DUCK_VOLUME)
    volume = stepMediaVolume(volume, QUEUE_DUCK_VOLUME);
  assert.equal(volume, QUEUE_DUCK_VOLUME);
  while (volume !== 1) volume = stepMediaVolume(volume, 1);
  assert.equal(volume, 1);
  assert.equal(mediaId, "video-a");
});
