import { hostname } from "node:os";
import { Bonjour } from "bonjour-service";

declare global { var painelDigitalBonjourStarted: boolean | undefined; }
if (!globalThis.painelDigitalBonjourStarted) {
  globalThis.painelDigitalBonjourStarted = true;
  try {
    const bonjour = new Bonjour(undefined, (error: Error) => console.warn("[Painel Digital] mDNS indisponível:", error.message));
    const port = Number(process.env.PORT) || 3000;
    bonjour.publish({ name: `Painel Digital · ${hostname()}`, type: "paineldigital", protocol: "tcp", port, txt: { protocol: "1", product: "painel-digital" } });
    const stop = () => bonjour.destroy(); process.once("SIGTERM", stop); process.once("SIGINT", stop);
  } catch (error) { console.warn("[Painel Digital] Não foi possível anunciar o painel na LAN:", error); }
}
