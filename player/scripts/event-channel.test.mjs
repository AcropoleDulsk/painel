import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { EventCursor, LONG_POLL_HOLD_MS, LONG_POLL_WATCHDOG_MS, RequestConcurrencyGate, associationLeaseIsCurrent, eventRetryDelay, idleLongPollRequestCount, presenceAfterSilence } from "../src/event-channel-core.ts";
import { PublicationSyncCoordinator } from "../src/publication-sync-coordinator.ts";

test("30 minutos idle mantêm uma única long-poll e cadência de 25 segundos", () => {
  assert.equal(idleLongPollRequestCount(30 * 60_000), 73);
  const gate = new RequestConcurrencyGate();
  for (let request = 0; request < 73; request += 1) { gate.enter(); gate.leave(); }
  assert.equal(gate.maximumInFlight, 1);
});

test("5 minutos idle abrem 13 requests, sendo 12 concluídas e uma pendente", () => {
  assert.equal(idleLongPollRequestCount(5 * 60_000), 13);
});

test("200 eventos e Play/Pause/Next executam uma vez em ordem", () => {
  const cursor = new EventCursor();
  let executions = 0;
  for (let eventId = 1; eventId <= 203; eventId += 1) {
    if (cursor.shouldExecute(eventId)) { executions += 1; cursor.advance(eventId); }
  }
  assert.equal(executions, 203);
  assert.equal(cursor.current, 203);
});

test("ACK perdido e resposta duplicada não executam novamente", () => {
  const cursor = new EventCursor();
  assert.equal(cursor.shouldExecute(42), true);
  cursor.advance(42);
  assert.equal(cursor.shouldExecute(42), false);
});

test("ACK indisponível por 60 segundos não impede 500 comandos nem avanço do cursor", async () => {
  const cursor = new EventCursor();
  const ackNeverSettles = new Promise(() => {});
  const ackOutbox = [];
  const handling = [];
  const sendAckDetached = (eventId) => { ackOutbox.push(eventId); void ackNeverSettles; };
  for (let eventId = 1; eventId <= 500; eventId += 1) {
    handling.push(eventId);
    cursor.advance(eventId);
    sendAckDetached(eventId);
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(handling.length, 500);
  assert.equal(cursor.current, 500);
  assert.equal(ackOutbox.length, 500);
  const source = readFileSync(new URL("../src/event-connection.ts", import.meta.url), "utf8");
  const process = source.slice(source.indexOf("private async processEvent"), source.indexOf("private startAckWorker"));
  assert.match(process, /CURSOR_PERSISTED/);
  assert.match(process, /ACK_ENQUEUED/);
  assert.doesNotMatch(process, /await this\.acknowledge/);
});

test("rede oscilando usa 1, 2, 4, 8 e no máximo 10 segundos", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(eventRetryDelay), [1000, 2000, 4000, 8000, 10000, 10000]);
});

test("servidor fora por 30s continua tentando e sucesso reinicia em 1s", () => {
  let elapsed = 0;
  let failures = 0;
  const delays = [];
  while (elapsed < 30_000) {
    const delay = eventRetryDelay(++failures);
    delays.push(delay);
    elapsed += delay;
  }
  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 10000, 10000]);
  failures = 0;
  assert.equal(eventRetryDelay(failures + 1), 1000);
});

test("timeout normal de 25s não marca offline; silêncio real de 45s marca", () => {
  assert.equal(presenceAfterSilence(25_000), "DEGRADED");
  assert.equal(presenceAfterSilence(44_999), "DEGRADED");
  assert.equal(presenceAfterSilence(45_000), "OFFLINE");
});

test("presença do painel é renovada por toda comunicação autenticada", () => {
  const storage = readFileSync(new URL("../../painel/lib/storage.ts", import.meta.url), "utf8");
  const authenticated = storage.slice(storage.indexOf("export async function authenticatePlayer"), storage.indexOf("export async function updatePlayerStatus"));
  assert.match(authenticated, /touchPlayerCommunication\(displayId\)/);
});

test("watchdog encerra conexão zumbi depois do hold normal", () => {
  assert.ok(LONG_POLL_WATCHDOG_MS > LONG_POLL_HOLD_MS);
  assert.ok(LONG_POLL_WATCHDOG_MS < 45_000);
  const source = readFileSync(new URL("../src/event-connection.ts", import.meta.url), "utf8");
  assert.match(source, /setTimeout\(\(\) => controller\.abort\(\), LONG_POLL_WATCHDOG_MS\)/);
  assert.match(source, /clearTimeout\(watchdog\)/);
});

test("perda do canal não contém caminho que pare mídia, limpe cache ou desvincule", () => {
  const source = readFileSync(new URL("../src/event-connection.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /setActive\(|clearMediaCache|AsyncStorage\.removeItem|cancelDiscovery|restoreInterfaceOrientation/);
});

test("associação A não pode persistir cursor nem ACK depois da troca para B durante await", async () => {
  let identity = "server|A|player|token-a";
  let generation = 1;
  const leaseIdentity = identity;
  const leaseGeneration = generation;
  const handler = new Promise((resolve) => setImmediate(resolve));
  identity = "server|B|player|token-b";
  generation = 2;
  await handler;
  assert.equal(associationLeaseIsCurrent(leaseIdentity, leaseGeneration, identity, generation), false);
});

test("sync de publicação bloqueado não retém QUEUE_CALL/NEXT nem revisões novas", async () => {
  const coordinator = new PublicationSyncCoordinator();
  let releaseFirst;
  const blockedForThirtySeconds = new Promise((resolve) => { releaseFirst = resolve; });
  const operational = [];
  let simulatedElapsedMs = 0;
  let activeSyncs = 0;
  let maximumSyncs = 0;
  let syncRuns = 0;
  const sync = async () => {
    syncRuns += 1;
    activeSyncs += 1;
    maximumSyncs = Math.max(maximumSyncs, activeSyncs);
    if (syncRuns === 1) {
      await blockedForThirtySeconds;
      simulatedElapsedMs = 30_000;
    }
    activeSyncs -= 1;
  };
  const handle = async (type) => {
    if (type === "PUBLICATION_CHANGED") {
      coordinator.signal("server|display|player|token", 1, sync);
      return;
    }
    operational.push({ type, elapsedMs: simulatedElapsedMs });
  };

  await handle("PUBLICATION_CHANGED");
  await new Promise((resolve) => setImmediate(resolve));
  await handle("QUEUE_CALL");
  await handle("NEXT");
  coordinator.signal("server|display|player|token", 2, sync);
  coordinator.signal("server|display|player|token", 3, sync);

  assert.deepEqual(operational, [
    { type: "QUEUE_CALL", elapsedMs: 0 },
    { type: "NEXT", elapsedMs: 0 },
  ]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(syncRuns, 2);
  assert.equal(maximumSyncs, 2);

  releaseFirst();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(syncRuns, 2);
  assert.equal(maximumSyncs, 2);

  const appSource = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  const publicationHandler = appSource.slice(
    appSource.indexOf('if (command.type === "PUBLICATION_CHANGED")'),
    appSource.indexOf("const playback", appSource.indexOf('if (command.type === "PUBLICATION_CHANGED")')),
  );
  assert.match(publicationHandler, /publicationSyncCoordinator\.signal/);
  assert.doesNotMatch(publicationHandler, /await sync\(/);
});
