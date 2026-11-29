import test from "node:test";
import assert from "node:assert/strict";
import { PreviewController } from "../lib/preview-controller.ts";

class Clock {
  nowMs = 0;
  id = 0;
  timers = new Map();
  now = () => this.nowMs;
  set = (callback, delay) => {
    const id = ++this.id;
    this.timers.set(id, { at: this.nowMs + delay, callback });
    return id;
  };
  clear = (id) => this.timers.delete(id);
  advance(ms) {
    const target = this.nowMs + ms;
    while (true) {
      const due = [...this.timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.nowMs = due[1].at;
      this.timers.delete(due[0]);
      due[1].callback();
    }
    this.nowMs = target;
  }
}
const entries = [
  { id: "a", kind: "image", durationMs: 1000 },
  { id: "b", kind: "image", durationMs: 2000 },
  { id: "c", kind: "video" },
];
const setup = () => {
  const clock = new Clock();
  let state;
  const controller = new PreviewController(
    entries,
    (next) => {
      state = next;
    },
    clock,
  );
  state = controller.snapshot();
  return { clock, controller, get: () => state };
};

test("play avança e fim da playlist volta ao primeiro", () => {
  const x = setup();
  x.controller.play();
  x.clock.advance(1000);
  assert.equal(x.get().currentIndex, 1);
  x.clock.advance(2000);
  assert.equal(x.get().currentIndex, 2);
  x.controller.mediaEnded();
  assert.equal(x.get().currentIndex, 0);
});
test("pause congela e resume do tempo restante", () => {
  const x = setup();
  x.controller.play();
  x.clock.advance(400);
  x.controller.pause();
  assert.equal(x.get().remainingMs, 600);
  x.clock.advance(5000);
  assert.equal(x.get().currentIndex, 0);
  x.controller.play();
  x.clock.advance(599);
  assert.equal(x.get().currentIndex, 0);
  x.clock.advance(1);
  assert.equal(x.get().currentIndex, 1);
});
test("next, previous e restart são imediatos", () => {
  const x = setup();
  x.controller.play();
  x.controller.next();
  assert.equal(x.get().currentIndex, 1);
  x.controller.previous();
  assert.equal(x.get().currentIndex, 0);
  x.controller.next();
  x.controller.restart();
  assert.deepEqual([x.get().currentIndex, x.get().playing], [0, true]);
});
test("troca manual cancela timer anterior", () => {
  const x = setup();
  x.controller.play();
  x.clock.advance(900);
  x.controller.next();
  x.clock.advance(100);
  assert.equal(x.get().currentIndex, 1);
  x.clock.advance(1899);
  assert.equal(x.get().currentIndex, 1);
  x.clock.advance(1);
  assert.equal(x.get().currentIndex, 2);
});
