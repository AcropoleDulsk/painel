export type AppRoute =
  | "welcome" | "find" | "manual" | "pairing" | "player"
  | "settings" | "configuration" | "disconnected" | "removed" | "about";

export function backDestination(route: AppRoute, linked: boolean): AppRoute | null {
  if (route === "player") return "settings";
  if (route === "settings") return "player";
  if (route === "configuration") return "settings";
  if (route === "find" || route === "pairing") return "welcome";
  if (route === "manual") return linked ? "configuration" : "welcome";
  if (route === "about") return "welcome";
  if (route === "disconnected" || route === "removed") return "welcome";
  return null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ${units[unit]}`;
}

export function linkedHomeActions(linked: boolean): string[] {
  return linked
    ? ["Retomar reprodução", "Configuração avançada", "Sair do aplicativo"]
    : ["Começar", "Configuração avançada", "Sair do aplicativo"];
}
