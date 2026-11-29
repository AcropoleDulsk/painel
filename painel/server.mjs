import { createServer } from "node:http";
import next from "next";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.PAINEL_HOST || process.env.HOST || "0.0.0.0";
const port = Number.parseInt(process.env.PORT || "3000", 10);
const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

await app.prepare();
const httpServer = createServer((request, response) => handle(request, response));

httpServer.listen(port, hostname, () => console.info(`Painel ready on http://${hostname}:${port} (${dev ? "development" : "production"})`));
