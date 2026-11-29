export type ManualConnectResponse = {
  displayId?: string;
  displayName?: string;
  bindingToken?: string;
  protocolVersion?: number;
  error?: { code?: string; message?: string };
};

export type ManualConnectionErrorCode =
  | "INVALID_SERVER"
  | "INVALID_DISPLAY_ID"
  | "SERVER_UNAVAILABLE"
  | "DISPLAY_NOT_FOUND"
  | "DISPLAY_OCCUPIED"
  | "INCOMPATIBLE_SERVER";

export class ManualConnectionError extends Error {
  readonly code: ManualConnectionErrorCode;

  constructor(code: ManualConnectionErrorCode, message: string) {
    super(message);
    this.name = "ManualConnectionError";
    this.code = code;
  }
}

/**
 * Endereços sem protocolo usam HTTPS para domínios sem porta e HTTP para
 * localhost, endereços IP e hosts com porta explícita. Um protocolo informado
 * pelo usuário sempre prevalece.
 */
export function normalizeManualServerUrl(value: string): string | null {
  const input = value.trim();
  if (!input || /\s/.test(input)) return null;

  const hasProtocol = /^[a-z][a-z\d+.-]*:\/\//i.test(input);
  let candidate = input;
  if (!hasProtocol) {
    const authority = input.split(/[/?#]/, 1)[0];
    const hostname = authority.replace(/:\d+$/, "");
    const isIp = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
    const hasPort = /:\d+$/.test(authority);
    candidate = `${isIp || hostname === "localhost" || hasPort ? "http" : "https"}://${input}`;
  }

  try {
    const url = new URL(candidate);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(url.hostname)) {
      const octets = url.hostname.split(".").map(Number);
      if (octets.some((octet) => octet < 0 || octet > 255)) return null;
    }
    return url.toString().replace(/\/+$/g, "");
  } catch {
    return null;
  }
}

export async function requestManualConnection({
  serverUrl,
  displayId,
  playerId,
  replace = false,
  signal,
  fetcher = fetch,
}: {
  serverUrl: string;
  displayId: string;
  playerId: string;
  replace?: boolean;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
}): Promise<ManualConnectResponse & { bindingToken: string }> {
  const normalizedDisplayId = displayId.trim();
  if (!normalizedDisplayId)
    throw new ManualConnectionError(
      "INVALID_DISPLAY_ID",
      "Informe um ID de tela válido.",
    );

  let response: Response;
  try {
    response = await fetcher(`${serverUrl}/api/player/v1/connect`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        displayId: normalizedDisplayId,
        playerId,
        replace,
      }),
    });
  } catch {
    throw new ManualConnectionError(
      "SERVER_UNAVAILABLE",
      "Não foi possível acessar este servidor. Verifique o endereço e tente novamente.",
    );
  }

  let data: ManualConnectResponse;
  try {
    data = (await response.json()) as ManualConnectResponse;
  } catch {
    throw new ManualConnectionError(
      "INCOMPATIBLE_SERVER",
      "Este servidor não possui um Painel Digital compatível.",
    );
  }

  if (data.error?.code === "DISPLAY_NOT_FOUND" || response.status === 404)
    throw new ManualConnectionError(
      "DISPLAY_NOT_FOUND",
      "Não encontramos uma tela com este ID.",
    );
  if (response.status === 409 && data.error?.code === "DISPLAY_OCCUPIED")
    throw new ManualConnectionError(
      "DISPLAY_OCCUPIED",
      data.error.message ?? "Esta tela já possui um dispositivo conectado.",
    );
  if (!response.ok || !data.bindingToken || data.protocolVersion !== 1)
    throw new ManualConnectionError(
      "INCOMPATIBLE_SERVER",
      "Este servidor não possui um Painel Digital compatível.",
    );

  return { ...data, bindingToken: data.bindingToken };
}
