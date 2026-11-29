import assert from "node:assert/strict";
import test from "node:test";
import {
  ManualConnectionError,
  normalizeManualServerUrl,
  requestManualConnection,
} from "../src/manual-connection.ts";

const normalizationCases = [
  ["192.168.1.50:3000", "http://192.168.1.50:3000"],
  ["http://192.168.1.50:3000", "http://192.168.1.50:3000"],
  ["https://painel.exemplo.com.br", "https://painel.exemplo.com.br"],
  ["painel.exemplo.com.br", "https://painel.exemplo.com.br"],
  ["https://xxxxx.trycloudflare.com", "https://xxxxx.trycloudflare.com"],
  ["203.0.113.20:4580", "http://203.0.113.20:4580"],
  [
    "dominio.com.br:3000/base/player/",
    "http://dominio.com.br:3000/base/player",
  ],
];

for (const [input, expected] of normalizationCases)
  test(`normaliza servidor manual: ${input}`, () => {
    assert.equal(normalizeManualServerUrl(input), expected);
  });

test("preserva HTTP, HTTPS, porta e path informados", () => {
  assert.equal(
    normalizeManualServerUrl("http://painel.exemplo.com:8080/instancia/a"),
    "http://painel.exemplo.com:8080/instancia/a",
  );
  assert.equal(
    normalizeManualServerUrl("https://203.0.113.20:4443/painel"),
    "https://203.0.113.20:4443/painel",
  );
});

test("rejeita endereço inválido", () => {
  assert.equal(normalizeManualServerUrl("https://"), null);
  assert.equal(normalizeManualServerUrl("ftp://painel.exemplo.com"), null);
  assert.equal(
    normalizeManualServerUrl("http://usuário:senha@painel.test"),
    null,
  );
});

function compatibleResponse() {
  return new Response(
    JSON.stringify({
      displayId: "tela-a",
      displayName: "Recepção",
      bindingToken: "token-a",
      protocolVersion: 1,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

for (const serverUrl of ["http://203.0.113.20:3000", "https://painel.test"])
  test(`conecta pelo protocolo existente usando ${new URL(serverUrl).protocol}`, async () => {
    let requestedUrl = "";
    const result = await requestManualConnection({
      serverUrl,
      displayId: "tela-a",
      playerId: "player-a",
      fetcher: async (url) => {
        requestedUrl = String(url);
        return compatibleResponse();
      },
    });
    assert.equal(requestedUrl, `${serverUrl}/api/player/v1/connect`);
    assert.equal(result.bindingToken, "token-a");
  });

test("informa servidor indisponível", async () => {
  await assert.rejects(
    requestManualConnection({
      serverUrl: "https://painel.test",
      displayId: "tela-a",
      playerId: "player-a",
      fetcher: async () => {
        throw new Error("offline");
      },
    }),
    (error) =>
      error instanceof ManualConnectionError &&
      error.code === "SERVER_UNAVAILABLE",
  );
});

test("informa painel incompatível", async () => {
  await assert.rejects(
    requestManualConnection({
      serverUrl: "https://painel.test",
      displayId: "tela-a",
      playerId: "player-a",
      fetcher: async () =>
        new Response(JSON.stringify({ protocolVersion: 2 }), { status: 200 }),
    }),
    (error) =>
      error instanceof ManualConnectionError &&
      error.code === "INCOMPATIBLE_SERVER",
  );
});

test("informa ID de tela inválido antes da requisição", async () => {
  await assert.rejects(
    requestManualConnection({
      serverUrl: "https://painel.test",
      displayId: "  ",
      playerId: "player-a",
      fetcher: async () => compatibleResponse(),
    }),
    (error) =>
      error instanceof ManualConnectionError &&
      error.code === "INVALID_DISPLAY_ID",
  );
});

test("distingue tela inexistente de painel incompatível", async () => {
  await assert.rejects(
    requestManualConnection({
      serverUrl: "https://painel.test",
      displayId: "inexistente",
      playerId: "player-a",
      fetcher: async () =>
        new Response(JSON.stringify({ error: { code: "DISPLAY_NOT_FOUND" } }), {
          status: 404,
        }),
    }),
    (error) =>
      error instanceof ManualConnectionError &&
      error.code === "DISPLAY_NOT_FOUND",
  );
});
