import assert from "node:assert/strict";
import test from "node:test";
import { AutosaveGate } from "../lib/autosave-gate.ts";

test("uma alteração produz um único ciclo efetivo", () => {
  const gate = new AutosaveGate();
  assert.equal(gate.shouldSkip("draft-A"), false);
  assert.equal(gate.tryStart(), true);
  gate.complete("draft-A");
  gate.finish();
  assert.equal(gate.shouldSkip("draft-A"), true);
});

test("autosaves concorrentes são bloqueados e nova alteração pode salvar depois", () => {
  const gate = new AutosaveGate();
  assert.equal(gate.tryStart(), true);
  assert.equal(gate.tryStart(), false);
  gate.finish();
  assert.equal(gate.tryStart(), true);
});
