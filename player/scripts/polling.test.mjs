import assert from "node:assert/strict";
import test from "node:test";
import { PollLoop } from "../src/polling.ts";
import { classifyCommunication } from "../src/connection-policy.ts";

function harness(task) {
  const pending = new Set();
  const scheduler = {
    set(callback) {
      pending.add(callback);
      return callback;
    },
    clear(callback) {
      pending.delete(callback);
    },
  };
  const loop = new PollLoop({
    intervalMs: 100,
    maxBackoffMs: 1600,
    task,
    scheduler,
  });
  return {
    loop,
    pending,
    async tick() {
      const [callback] = pending;
      assert(callback);
      pending.delete(callback);
      callback();
      await new Promise(setImmediate);
    },
  };
}

test("100 restarts keep exactly one scheduled loop", () => {
  const { loop, pending } = harness(async () => "success");
  for (let i = 0; i < 100; i += 1) loop.start();
  assert.equal(pending.size, 1);
  loop.stop();
  assert.equal(pending.size, 0);
});

test("a channel never has concurrent requests", async () => {
  let active = 0,
    maximum = 0,
    release;
  const { loop, pending, tick } = harness(
    () =>
      new Promise((resolve) => {
        active += 1;
        maximum = Math.max(maximum, active);
        release = () => {
          active -= 1;
          resolve("success");
        };
      }),
  );
  loop.start();
  await tick();
  loop.start();
  assert.equal(active, 1);
  assert.equal(pending.size, 1);
  release();
  await new Promise(setImmediate);
  assert.equal(maximum, 1);
  assert.equal(pending.size, 1);
});

test("semantic content unavailability does not enter network backoff", async () => {
  const scheduled = [];
  const scheduler = {
    set(callback, delay) {
      const item = { callback, delay };
      scheduled.push(item);
      return item;
    },
    clear(item) {
      const index = scheduled.indexOf(item);
      if (index >= 0) scheduled.splice(index, 1);
    },
  };
  const loop = new PollLoop({
    intervalMs: 500,
    maxBackoffMs: 8000,
    task: async () => "content-unavailable",
    scheduler,
  });
  loop.start();
  assert.equal(scheduled[0].delay, 0);
  const { callback } = scheduled.shift();
  callback();
  await new Promise(setImmediate);
  assert.equal(scheduled[0].delay, 500);
});

test("network failures back off and recovery returns to normal cadence", async () => {
  const scheduled = [];
  let outcome = "network-error";
  const scheduler = {
    set(callback, delay) {
      const item = { callback, delay };
      scheduled.push(item);
      return item;
    },
    clear(item) {
      const index = scheduled.indexOf(item);
      if (index >= 0) scheduled.splice(index, 1);
    },
  };
  const loop = new PollLoop({
    intervalMs: 500,
    maxBackoffMs: 8000,
    task: async () => outcome,
    scheduler,
  });
  loop.start();
  for (const expected of [500, 1000, 2000]) {
    const { callback } = scheduled.shift();
    callback();
    await new Promise(setImmediate);
    assert.equal(scheduled[0].delay, expected);
  }
  outcome = "success";
  const { callback } = scheduled.shift();
  callback();
  await new Promise(setImmediate);
  assert.equal(scheduled[0].delay, 500);
});

test("manifest 409 mantém o servidor alcançável", () => {
  assert.equal(
    classifyCommunication({ status: 409, code: "NOT_PUBLISHED" }),
    "CONTENT_UNAVAILABLE",
  );
  assert.notEqual(
    classifyCommunication({ status: 409, code: "NOT_PUBLISHED" }),
    "NETWORK_UNAVAILABLE",
  );
});

test("only transport failure is network unavailable; unlink is contractual", () => {
  assert.equal(classifyCommunication(null), "NETWORK_UNAVAILABLE");
  assert.equal(
    classifyCommunication({ status: 403, code: "PLAYER_UNLINKED" }),
    "SEMANTIC_UNLINK",
  );
  assert.equal(
    classifyCommunication({ status: 404, code: "DISPLAY_NOT_FOUND" }),
    "SEMANTIC_UNLINK",
  );
  assert.equal(classifyCommunication({ status: 500 }), "SERVER_REACHABLE");
});
