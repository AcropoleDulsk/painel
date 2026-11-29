import { isRunningInExpoGo } from "expo";
import * as Network from "expo-network";

export type DiscoveredPanel = { name: string; baseUrl: string };
export type DiscoverySession = { stop: () => Promise<void> };
export type DiscoveryFailure = "cancelled" | "network-unavailable" | "unsafe-subnet" | "not-found" | "scan-error";
type NativeService = { name: string; hostName?: string; addresses: string[]; port: number; txt?: Record<string, string> };
type NativeModule = { addEventListener: (event: "serviceFound" | "serviceLost", listener: (service: NativeService) => void) => { remove(): void }; startSearch: (type: string) => Promise<void>; stopSearch: (type: string) => Promise<void> };
type DiscoveryIdentity = { service?: unknown; protocolVersion?: unknown; name?: unknown };

const LOG_PREFIX = "[PainelDigital][discovery]";
const PANEL_PORT = 3000;
const HOST_TIMEOUT_MS = 800;
const CONCURRENCY = 20;

function log(message: string, details?: Record<string, unknown>) {
  if (details) console.log(LOG_PREFIX, message, details);
  else console.log(LOG_PREFIX, message);
}

function privateIpv4Parts(ip: string) {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  const [a, b] = parts;
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return parts;
  return null;
}

async function startLanDiscovery(onFound: (panel: DiscoveredPanel) => void, onFinished?: (reason: DiscoveryFailure) => void): Promise<DiscoverySession> {
  const startedAt = Date.now();
  let stopped = false;
  let found = false;
  const active = new Set<AbortController>();
  const stop = async () => {
    stopped = true;
    for (const controller of active) controller.abort();
    active.clear();
  };

  void (async () => {
    let finishReason: DiscoveryFailure = "scan-error";
    try {
      const network = await Network.getNetworkStateAsync();
      if (!network.isConnected || network.type !== Network.NetworkStateType.WIFI) {
        finishReason = "network-unavailable";
        throw new Error("A interface principal não é uma rede Wi-Fi conectada.");
      }
      const localIp = await Network.getIpAddressAsync();
      log("IPv4 local identificado.", { localIp });
      const parts = privateIpv4Parts(localIp);
      if (!parts || localIp === "0.0.0.0") {
        finishReason = "unsafe-subnet";
        throw new Error("Não foi possível determinar uma faixa IPv4 privada segura.");
      }

      // expo-network não expõe a máscara. Limitamos deliberadamente a busca
      // ao bloco /24 que contém o aparelho, sem inferir ou percorrer uma rede maior.
      const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
      const hosts = Array.from({ length: 254 }, (_, index) => index + 1)
        .filter((last) => last !== parts[3])
        .map((last) => `${prefix}.${last}`);
      log("Início da busca LAN.", { range: `${prefix}.1-${prefix}.254`, port: PANEL_PORT, concurrency: CONCURRENCY, timeoutMs: HOST_TIMEOUT_MS });

      let cursor = 0;
      const probe = async (host: string) => {
        const controller = new AbortController();
        active.add(controller);
        const timer = setTimeout(() => controller.abort(), HOST_TIMEOUT_MS);
        try {
          const baseUrl = `http://${host}:${PANEL_PORT}`;
          const response = await fetch(`${baseUrl}/api/discovery`, { cache: "no-store", signal: controller.signal });
          if (!response.ok) return;
          const body = await response.json() as DiscoveryIdentity;
          if (body.service !== "paineldigital" || body.protocolVersion !== 1 || typeof body.name !== "string") return;
          if (stopped || found) return;
          found = true;
          log("Painel encontrado.", { host, elapsedMs: Date.now() - startedAt });
          onFound({ name: body.name, baseUrl });
          await stop();
        } catch {
          // Hosts ausentes e timeouts são esperados durante uma busca LAN.
        } finally {
          clearTimeout(timer);
          active.delete(controller);
        }
      };
      const worker = async () => {
        while (!stopped && !found) {
          const index = cursor++;
          if (index >= hosts.length) return;
          await probe(hosts[index]);
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      finishReason = stopped && !found ? "cancelled" : found ? "cancelled" : "not-found";
    } catch (error) {
      log("Falha na busca LAN.", { reason: error instanceof Error ? error.message : String(error) });
    } finally {
      const elapsedMs = Date.now() - startedAt;
      log("Fim da busca LAN.", { result: found ? "found" : finishReason, elapsedMs });
      if (!found && !stopped) onFinished?.(finishReason);
    }
  })();
  return { stop };
}

export async function startDiscovery(onFound: (panel: DiscoveredPanel) => void, onFinished?: (reason: DiscoveryFailure) => void): Promise<DiscoverySession> {
  if (isRunningInExpoGo()) return startLanDiscovery(onFound, onFinished);
  let native: NativeModule;
  try { native = require("@inthepocket/react-native-service-discovery") as NativeModule; }
  catch { throw new Error("O recurso de descoberta não está disponível neste aplicativo."); }
  const listener = native.addEventListener("serviceFound", (service) => { if (service.txt?.protocol !== "1") return; const address = service.addresses.find((item) => /^\d+\.\d+\.\d+\.\d+$/.test(item)) ?? service.hostName; if (address) onFound({ name: service.name, baseUrl: `http://${address}:${service.port}` }); });
  await native.startSearch("paineldigital");
  return { stop: async () => { listener.remove(); await native.stopSearch("paineldigital"); } };
}
