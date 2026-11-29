import assert from "node:assert/strict";
import test from "node:test";

import { generateActionId } from "../lib/action-id.ts";

test("generateActionId usa randomUUID quando disponível", () => {
  const actionId = generateActionId({
    randomUUID: () => "12345678-1234-4abc-8def-1234567890ab",
    getRandomValues: () => {
      throw new Error("fallback não deveria ser usado");
    },
  });

  assert.equal(actionId, "1234567812344abc8def1234567890ab");
});

test("generateActionId funciona sem randomUUID em acesso HTTP LAN", () => {
  let requestedBytes = 0;
  const actionId = generateActionId({
    getRandomValues: (values) => {
      requestedBytes = values.length;
      values.set(Array.from({ length: values.length }, (_, index) => index));
      return values;
    },
  });

  assert.equal(requestedBytes, 16);
  assert.equal(actionId, "000102030405060708090a0b0c0d0e0f");
  assert.match(actionId, /^[0-9a-f]{32}$/);
});
