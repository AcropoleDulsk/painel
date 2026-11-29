import test from "node:test";
import assert from "node:assert/strict";
import { MEDIA_ASPECT_TOLERANCE, mediaCompatibility, mediaFitRule, normalizeContractIdentity } from "../lib/visual-contract.ts";

test("tolerância de proporção aceita pequenas diferenças documentadas", () => {
  assert.equal(MEDIA_ASPECT_TOLERANCE, 0.12);
  assert.equal(mediaCompatibility(1920, 1080, "landscape").compatible, true);
  assert.equal(mediaCompatibility(1920, 1200, "landscape").compatible, true);
});

test("mídia vertical é recusada em tela horizontal e vice-versa", () => {
  assert.equal(mediaCompatibility(1080, 1920, "landscape").compatible, false);
  assert.equal(mediaCompatibility(1920, 1080, "portrait").compatible, false);
});

test("enquadramento contratual nunca distorce mídia", () => {
  assert.equal(mediaFitRule, "contain");
});

test("identidade válida persiste e valores inseguros voltam ao padrão", () => {
  assert.deepEqual(normalizeContractIdentity({ primaryColor: "#123456", supportColor: "#abcdef", font: "rounded", appearance: "light", logoMediaId: "abc123" }), { primaryColor: "#123456", supportColor: "#abcdef", font: "rounded", appearance: "light", logoMediaId: "abc123" });
  assert.equal(normalizeContractIdentity({ primaryColor: "red" }).primaryColor, "#2563eb");
});
