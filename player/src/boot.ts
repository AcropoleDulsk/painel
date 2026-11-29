export type PersistedConfig = {
  serverUrl: string;
  displayId: string;
  displayName: string;
  bindingToken: string;
  mode: "official" | "custom";
};

export type BootState =
  | "loading"
  | "unconfigured"
  | "configured-with-cache"
  | "configured-without-publication"
  | "invalid-binding";

export function parsePersistedConfig(raw: string): PersistedConfig {
  const value = JSON.parse(raw) as Partial<PersistedConfig>;
  const url = new URL(String(value.serverUrl ?? ""));
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !value.displayId ||
    !value.bindingToken ||
    !["official", "custom"].includes(String(value.mode))
  )
    throw new Error("Configuração local inválida.");
  return {
    serverUrl: url.toString().replace(/\/+$/g, ""),
    displayId: value.displayId,
    displayName: value.displayName || "Tela",
    bindingToken: value.bindingToken,
    mode: value.mode as PersistedConfig["mode"],
  };
}

export function decideBootState(
  config: PersistedConfig | null,
  cachedDisplayId: string | null,
): Exclude<BootState, "loading" | "invalid-binding"> {
  if (!config) return "unconfigured";
  return cachedDisplayId === config.displayId
    ? "configured-with-cache"
    : "configured-without-publication";
}
