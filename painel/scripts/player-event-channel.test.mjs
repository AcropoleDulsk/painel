import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  acknowledgePlayerEvent,
  enqueuePlayerEvent,
  getPlayerEventStatus,
  isPlayerEventChannelConnected,
  resetPlayerEventChannelForTests,
  touchPlayerCommunication,
  waitForPlayerEvents,
} from "../lib/player-event-channel.ts";

const originalInfo = console.info;
test.before(() => { console.info = () => undefined; });
test.after(() => { console.info = originalInfo; });
test.beforeEach(() => resetPlayerEventChannelForTests());

test("long-poll aberta recebe evento imediatamente", async () => {
  const waiting = waitForPlayerEvents("display-A", 0, 1000);
  const event = enqueuePlayerEvent("display-A", "PLAY", { sequence: 1 });
  assert.deepEqual(await waiting, [event]);
});

test("200 chamadas consecutivas preservam IDs únicos, ordem e zero perdas", async () => {
  const created = Array.from({ length: 200 }, (_, index) =>
    enqueuePlayerEvent("display-A", "QUEUE_CALL", { index }),
  );
  const received = await waitForPlayerEvents("display-A", 0, 10);
  assert.equal(received.length, 200);
  assert.deepEqual(received.map((event) => event.eventId), created.map((event) => event.eventId));
  assert.equal(new Set(received.map((event) => event.eventId)).size, 200);
});

test("Play/Pause/Next e publicação usam o mesmo canal", async () => {
  for (const type of ["PLAY", "PAUSE", "NEXT", "PUBLICATION_CHANGED"])
    enqueuePlayerEvent("display-A", type, {});
  assert.deepEqual((await waitForPlayerEvents("display-A", 0, 10)).map((event) => event.type), ["PLAY", "PAUSE", "NEXT", "PUBLICATION_CHANGED"]);
});

test("ACK repetido é idempotente e não recria evento", () => {
  const event = enqueuePlayerEvent("display-A", "RESTART", {});
  assert.equal(acknowledgePlayerEvent("display-A", event.eventId, "executed"), true);
  assert.equal(acknowledgePlayerEvent("display-A", event.eventId, "failed"), true);
  assert.equal(getPlayerEventStatus("display-A", event.eventId), "executed");
});

test("evento expirado não é entregue depois de queda longa", async () => {
  enqueuePlayerEvent("display-A", "QUEUE_CALL", {}, -1);
  assert.deepEqual(await waitForPlayerEvents("display-A", 0, 1), []);
});

test("timeout normal mantém presença e offline exige mais de 45 segundos", () => {
  touchPlayerCommunication("display-A", 1000);
  assert.equal(isPlayerEventChannelConnected("display-A", 26_000), true);
  assert.equal(isPlayerEventChannelConnected("display-A", 46_001), false);
});

test("comandos transitórios não chamam PATCH, draft ou publish", () => {
  const control = readFileSync(new URL("../app/api/displays/[id]/control/route.ts", import.meta.url), "utf8");
  const queue = readFileSync(new URL("../app/api/displays/[id]/queue/route.ts", import.meta.url), "utf8");
  for (const source of [control, queue]) {
    assert.doesNotMatch(source, /method:\s*"PATCH"|\/draft|\/publish|publishDisplay/);
    assert.match(source, /deliverPlayerOutbox/);
  }
});

test("pendente operacional sobrevive a mais de 1000 registros terminais", async () => {
  const pending = enqueuePlayerEvent("display-retention", "QUEUE_CALL", { index: -1 });
  for (let index = 0; index < 1100; index += 1) {
    const terminal = enqueuePlayerEvent("display-retention", "PLAY", { index });
    acknowledgePlayerEvent("display-retention", terminal.eventId, "executed");
  }
  const available = await waitForPlayerEvents("display-retention", 0, 1);
  assert.equal(available.some((event) => event.eventId === pending.eventId), true);
});

test("QUEUE_CALL e NEXT continuam entregáveis após mais de 60 segundos offline", async () => {
  const originalNow = Date.now;
  const startedAt = originalNow();
  const queueCall = enqueuePlayerEvent("display-offline", "QUEUE_CALL", {});
  const next = enqueuePlayerEvent("display-offline", "NEXT", {});
  assert.equal(queueCall.expiresAt, null);
  assert.equal(next.expiresAt, null);
  Date.now = () => startedAt + 61_000;
  try {
    assert.deepEqual((await waitForPlayerEvents("display-offline", 0, 1)).map((event) => event.eventId), [queueCall.eventId, next.eventId]);
  } finally { Date.now = originalNow; }
});

async function isolatedEngineDirectory(prefix) {
  const directory = await mkdtemp(path.join(tmpdir(), prefix));
  // The test fixture is always synthetic; it must not depend on a developer's runtime state.
  await writeFile(path.join(directory, "engine.json"), JSON.stringify({ schemaVersion: 1, media: [], displays: [], pairings: [], playerOutbox: [], actionReceipts: [] }));
  return directory;
}

test("resposta perdida e retry com o mesmo actionId devolvem mutation e eventId originais", async () => {
  const directory = await isolatedEngineDirectory("painel-idempotency-");
  const storageUrl = new URL("../lib/storage.ts", import.meta.url).href;
  const outboxUrl = new URL("../lib/player-outbox.ts", import.meta.url).href;
  const run = promisify(execFile);
  const env = { ...process.env, PAINEL_STORAGE_DIR: directory };
  delete env.NODE_TEST_CONTEXT;
  try {
    const result = await run(process.execPath, ["--no-warnings", "--experimental-strip-types", "--input-type=module", "--eval",
      `const s=await import(${JSON.stringify(storageUrl)});const o=await import(${JSON.stringify(outboxUrl)});const display=await s.createDisplay("Teste","landscape","content");const a=await s.sendPlaybackCommand(display.id,"next","retry-action-001",JSON.stringify({command:"next"}));const first=await o.deliverPlayerOutbox(a.outbox);const b=await s.sendPlaybackCommand(display.id,"next","retry-action-001",JSON.stringify({command:"next"}));const second=await o.deliverPlayerOutbox(b.outbox);console.log(JSON.stringify({first,second,sequenceA:a.result.sequence,sequenceB:b.result.sequence,replayed:b.replayed,current:(await s.getDisplay(display.id)).playbackControl.sequence}))`,
    ], { env });
    const value = JSON.parse(result.stdout.trim().split("\n").at(-1));
    assert.deepEqual(value, { first: value.first, second: value.first, sequenceA: value.sequenceA, sequenceB: value.sequenceA, replayed: true, current: value.sequenceA });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("crash após mutation e antes do enqueue é recuperado do outbox no restart", async () => {
  const directory = await isolatedEngineDirectory("painel-outbox-crash-");
  const storageUrl = new URL("../lib/storage.ts", import.meta.url).href;
  const outboxUrl = new URL("../lib/player-outbox.ts", import.meta.url).href;
  const channelUrl = new URL("../lib/player-event-channel.ts", import.meta.url).href;
  const run = promisify(execFile);
  const env = { ...process.env, PAINEL_STORAGE_DIR: directory };
  delete env.NODE_TEST_CONTEXT;
  try {
    const crashed = await run(process.execPath, ["--no-warnings", "--experimental-strip-types", "--input-type=module", "--eval",
      `const s=await import(${JSON.stringify(storageUrl)});const display=await s.createDisplay("Teste","landscape","content");await s.sendPlaybackCommand(display.id,"restart","crash-action-001",JSON.stringify({command:"restart"}));console.log(display.id)`,
    ], { env });
    const displayId = crashed.stdout.trim();
    assert.equal(existsSync(path.join(directory, "player-events.json")), false);
    const recovered = await run(process.execPath, ["--no-warnings", "--experimental-strip-types", "--input-type=module", "--eval",
      `const o=await import(${JSON.stringify(outboxUrl)});const c=await import(${JSON.stringify(channelUrl)});await o.recoverPlayerOutbox();const events=await c.waitForPlayerEvents(${JSON.stringify(displayId)},0,10);console.log(JSON.stringify(events.map(e=>({type:e.type,actionId:e.actionId}))))`,
    ], { env });
    assert.deepEqual(JSON.parse(recovered.stdout.trim().split("\n").at(-1)), [{ type: "RESTART", actionId: "crash-action-001" }]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("JSON principal corrompido recupera o último snapshot válido sem iniciar fila vazia", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "painel-events-corrupt-"));
  const channelUrl = new URL("../lib/player-event-channel.ts", import.meta.url).href;
  const run = promisify(execFile);
  const env = { ...process.env, PAINEL_STORAGE_DIR: directory };
  delete env.NODE_TEST_CONTEXT;
  try {
    await run(process.execPath, ["--no-warnings", "--experimental-strip-types", "--input-type=module", "--eval",
      `const c=await import(${JSON.stringify(channelUrl)});c.enqueuePlayerEvent("display-corrupt","NEXT",{},undefined,"corrupt-action-001")`,
    ], { env });
    await writeFile(path.join(directory, "player-events.json"), "{truncated");
    const recovered = await run(process.execPath, ["--no-warnings", "--experimental-strip-types", "--input-type=module", "--eval",
      `const c=await import(${JSON.stringify(channelUrl)});const events=await c.waitForPlayerEvents("display-corrupt",0,10);console.log(JSON.stringify(events.map(e=>e.actionId)))`,
    ], { env });
    assert.deepEqual(JSON.parse(recovered.stdout.trim().split("\n").at(-1)), ["corrupt-action-001"]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("evento e ACK sobrevivem ao reinício completo do processo", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "painel-events-"));
  const moduleUrl = new URL("../lib/player-event-channel.ts", import.meta.url).href;
  const run = promisify(execFile);
  const env = { ...process.env, PAINEL_STORAGE_DIR: directory };
  delete env.NODE_TEST_CONTEXT;
  try {
    const created = await run(process.execPath, [
      "--no-warnings", "--experimental-strip-types", "--input-type=module", "--eval",
      `const m=await import(${JSON.stringify(moduleUrl)});const e=m.enqueuePlayerEvent("display-restart","PLAY",{});m.acknowledgePlayerEvent("display-restart",e.eventId,"executed");console.log(e.eventId)`,
    ], { env });
    const eventId = created.stdout.trim().split("\n").at(-1);
    const restored = await run(process.execPath, [
      "--no-warnings", "--experimental-strip-types", "--input-type=module", "--eval",
      `const m=await import(${JSON.stringify(moduleUrl)});console.log(m.getPlayerEventStatus("display-restart",Number(${JSON.stringify(eventId)})))`,
    ], { env });
    assert.equal(restored.stdout.trim(), "executed");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("evento pendente sobrevive ao reinício e é entregue na ordem original", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "painel-events-pending-"));
  const moduleUrl = new URL("../lib/player-event-channel.ts", import.meta.url).href;
  const run = promisify(execFile);
  const env = { ...process.env, PAINEL_STORAGE_DIR: directory };
  delete env.NODE_TEST_CONTEXT;
  try {
    const created = await run(process.execPath, [
      "--no-warnings", "--experimental-strip-types", "--input-type=module", "--eval",
      `const m=await import(${JSON.stringify(moduleUrl)});const events=[m.enqueuePlayerEvent("display-restart","PLAY",{index:0}),m.enqueuePlayerEvent("display-restart","NEXT",{index:1})];console.log(JSON.stringify(events.map(e=>e.eventId)))`,
    ], { env });
    const eventIds = JSON.parse(created.stdout.trim().split("\n").at(-1));
    const restored = await run(process.execPath, [
      "--no-warnings", "--experimental-strip-types", "--input-type=module", "--eval",
      `const m=await import(${JSON.stringify(moduleUrl)});const events=await m.waitForPlayerEvents("display-restart",0,10);console.log(JSON.stringify(events.map(e=>e.eventId)))`,
    ], { env });
    assert.deepEqual(JSON.parse(restored.stdout.trim()), eventIds);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
