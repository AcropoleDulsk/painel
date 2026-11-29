export const SUPPORTED_PROTOCOL_VERSION = 1;
export type Orientation =
  "landscape" | "portrait" | "landscape-inverted" | "portrait-inverted";
export type FitMode = "contain" | "cover";
export type Transition = "none" | "fade" | "slide-left" | "slide-right";
export type LayoutType =
  "fullscreen" | "sidebar" | "bottom_bar" | "split" | "queue" | "notice";
export type Region = "main" | "sidebar" | "bottom" | "secondary" | "overlay";
export type Widget = {
  id: string;
  type: "text" | "clock" | "date" | "qr" | "notice" | "ticker";
  region: Region;
  config: {
    content?: string;
    format?: "12h" | "24h";
    size?: "small" | "medium" | "large";
    align?: "left" | "center" | "right";
    weight?: "regular" | "bold";
    contrast?: boolean;
    speed?: "slow" | "normal" | "fast";
    position?:
      | "top-left"
      | "top-center"
      | "top-right"
      | "middle-left"
      | "center"
      | "middle-right"
      | "bottom-left"
      | "bottom-center"
      | "bottom-right"
      | "bottom-span";
  };
};
export type QueueCall = {
  id: string;
  ticket?: string;
  name?: string;
  location?: string;
  status?: "waiting" | "called" | "in_service" | "completed" | "no_show";
  calledAt: string;
};
export type QueueConfig = {
  enabled: boolean;
  mode: "ticket" | "ticket_counter" | "name" | "name_location" | "full";
  historyLimit: number;
  voiceEnabled: boolean;
  noShowEnabled: boolean;
  current: QueueCall | null;
  history: QueueCall[];
  sequence: number;
  prefix: string;
  overlaySeconds: number;
};
export type MediaDescriptor = {
  url: string;
  mimeType: string;
  size: number;
  sha256: string;
};
export type ProtocolItem = {
  id: string;
  order: number;
  type: "image" | "gif" | "video";
  media: MediaDescriptor;
  durationSeconds?: number;
  fitMode: FitMode;
  transition: Transition;
  transitionDurationMs: number;
};
export type Manifest = {
  protocolVersion: 1;
  displayId: string;
  revision: number;
  mediaRevision?: number;
  purpose: "content" | "queue" | "notice";
  visualContractVersion?: 1;
  identity?: {
    primaryColor: string;
    supportColor: string;
    font: "system" | "humanist" | "rounded";
    appearance: "light" | "dark";
    logoMediaId?: string;
    logo?: MediaDescriptor;
  };
  notice: {
    title: string;
    message: string;
    image?: MediaDescriptor;
    qrValue?: string;
    showDateTime: boolean;
    template: "centered" | "editorial";
  };
  publishedAt?: string;
  orientation: Orientation;
  layout: { type: LayoutType };
  regions: Record<string, { kind: string }>;
  widgets: Widget[];
  queue: QueueConfig;
  playlist: { loop: true; items: ProtocolItem[] };
};
const orientations = new Set<Orientation>([
  "landscape",
  "portrait",
  "landscape-inverted",
  "portrait-inverted",
]);
const types = new Set(["image", "gif", "video"]);
const fitModes = new Set<FitMode>(["contain", "cover"]);
const transitions = new Set<Transition>([
  "none",
  "fade",
  "slide-left",
  "slide-right",
]);
const layoutTypes = new Set<LayoutType>([
  "fullscreen",
  "sidebar",
  "bottom_bar",
  "split",
  "queue",
  "notice",
]);
const defaultQueue: QueueConfig = {
  enabled: false,
  mode: "ticket_counter",
  historyLimit: 5,
  voiceEnabled: false,
  noShowEnabled: false,
  current: null,
  history: [],
  sequence: 0,
  prefix: "A",
  overlaySeconds: 6,
};

function isMediaDescriptor(value: unknown): value is MediaDescriptor {
  if (!value || typeof value !== "object") return false;
  const media = value as Partial<MediaDescriptor>;
  return (
    typeof media.url === "string" &&
    (/^https?:\/\//i.test(media.url) || media.url.startsWith("/")) &&
    typeof media.mimeType === "string" &&
    Number.isSafeInteger(media.size) &&
    Number(media.size) > 0 &&
    typeof media.sha256 === "string" &&
    /^[a-f0-9]{64}$/.test(media.sha256)
  );
}

export function parseManifest(value: unknown): Manifest {
  if (!value || typeof value !== "object")
    throw new Error("O servidor retornou um manifesto inválido.");
  const manifest = value as Partial<Manifest>;
  if (manifest.protocolVersion !== SUPPORTED_PROTOCOL_VERSION)
    throw new Error(
      `Protocolo incompatível. Este player aceita a versão ${SUPPORTED_PROTOCOL_VERSION}, mas o servidor informou ${String(manifest.protocolVersion)}.`,
    );
  if (
    typeof manifest.displayId !== "string" ||
    !Number.isSafeInteger(manifest.revision) ||
    Number(manifest.revision) < 1 ||
    !orientations.has(manifest.orientation as Orientation) ||
    !manifest.playlist ||
    manifest.playlist.loop !== true ||
    !Array.isArray(manifest.playlist.items)
  )
    throw new Error("O manifesto do servidor está incompleto.");
  if (manifest.mediaRevision !== undefined && (!Number.isSafeInteger(manifest.mediaRevision) || Number(manifest.mediaRevision) < 0))
    throw new Error("O manifesto contém uma revisão de mídia inválida.");
  const normalizedItems: ProtocolItem[] = [];
  for (const [order, raw] of manifest.playlist.items.entries()) {
    const item = raw as Partial<ProtocolItem>;
    if (
      typeof item.id !== "string" ||
      !types.has(String(item.type)) ||
      !isMediaDescriptor(item.media)
    )
      throw new Error("O manifesto contém uma mídia inválida.");
    if (
      item.type !== "video" &&
      (!Number.isInteger(item.durationSeconds) ||
        Number(item.durationSeconds) < 1)
    )
      throw new Error("Uma imagem não possui duração válida.");
    if (item.fitMode !== undefined && !fitModes.has(item.fitMode))
      throw new Error("O manifesto contém um ajuste de mídia inválido.");
    if (item.transition !== undefined && !transitions.has(item.transition))
      throw new Error("O manifesto contém uma transição inválida.");
    if (
      item.transitionDurationMs !== undefined &&
      ![300, 500, 1000].includes(item.transitionDurationMs)
    )
      throw new Error("O manifesto contém uma duração de transição inválida.");
    normalizedItems.push({
      ...(item as ProtocolItem),
      order:
        Number.isSafeInteger(item.order) && Number(item.order) >= 0
          ? Number(item.order)
          : order,
      fitMode: item.fitMode ?? "contain",
      transition: item.transition ?? "none",
      transitionDurationMs: item.transitionDurationMs ?? 500,
    });
  }
  const layout = layoutTypes.has(manifest.layout?.type as LayoutType)
    ? manifest.layout!
    : { type: "fullscreen" as const };
  const widgets = Array.isArray(manifest.widgets)
    ? manifest.widgets.filter(
        (widget) =>
          widget &&
          typeof widget.id === "string" &&
          typeof widget.type === "string" &&
          typeof widget.region === "string",
      )
    : [];
  const queue =
    manifest.queue && typeof manifest.queue === "object"
      ? { ...defaultQueue, ...manifest.queue }
      : defaultQueue;
  const notice =
    manifest.notice && typeof manifest.notice === "object"
      ? manifest.notice
      : {
          title: "",
          message: "",
          showDateTime: false,
          template: "centered" as const,
        };
  if (notice.image !== undefined && !isMediaDescriptor(notice.image))
    throw new Error("O manifesto contém uma imagem de aviso inválida.");
  if (manifest.identity?.logo !== undefined && !isMediaDescriptor(manifest.identity.logo))
    throw new Error("O manifesto contém um logo inválido.");
  return {
    ...(manifest as Manifest),
    purpose: ["content", "queue", "notice"].includes(String(manifest.purpose))
      ? manifest.purpose!
      : "content",
    notice,
    layout,
    regions: manifest.regions ?? { main: { kind: "playlist" } },
    widgets,
    queue,
    playlist: {
      loop: true,
      items: normalizedItems.sort((a, b) => a.order - b.order),
    },
  };
}
export function resolveMediaUrl(url: string, serverUrl: string) {
  return new URL(url, `${serverUrl.replace(/\/+$/, "")}/`).toString();
}
