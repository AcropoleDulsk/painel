import { createServer } from "node:http";
import next from "next";
import { criarPortao } from "./lib/admin-gate.mjs";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.PAINEL_HOST || process.env.HOST || "0.0.0.0";
const port = Number.parseInt(process.env.PORT || "3000", 10);
const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

await app.prepare();
// Senha na frente de tudo que é de administração; o Player segue com o bindingToken dele.
const { portao, aviso } = criarPortao();
const httpServer = createServer((request, response) => {
  if (portao(request, response)) return;
  handle(request, response);
});

httpServer.listen(port, hostname, () => {
  console.info(`Painel ready on http://${hostname}:${port} (${dev ? "development" : "production"})`);
  aviso();
});
