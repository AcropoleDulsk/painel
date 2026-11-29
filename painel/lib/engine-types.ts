export const orientations = [
  "landscape",
  "portrait",
  "landscape-inverted",
  "portrait-inverted",
] as const;
export type Orientation = (typeof orientations)[number];
export type MediaKind = "image" | "gif" | "video";
export const fitModes = ["contain", "cover"] as const;
export type FitMode = (typeof fitModes)[number];
export const transitions = [
  "none",
  "fade",
  "slide-left",
  "slide-right",
] as const;
export type Transition = (typeof transitions)[number];
export const layoutTypes = [
  "fullscreen",
  "sidebar",
  "bottom_bar",
  "split",
  "queue",
  "notice",
] as const;
export type LayoutType = (typeof layoutTypes)[number];
export const regions = [
  "main",
  "sidebar",
  "bottom",
  "secondary",
  "overlay",
] as const;
export type Region = (typeof regions)[number];
export const widgetTypes = [
  "text",
  "clock",
  "date",
  "qr",
  "notice",
  "ticker",
] as const;
export type WidgetType = (typeof widgetTypes)[number];
export type WidgetConfig = {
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
export type Widget = {
  id: string;
  type: WidgetType;
  region: Region;
  config: WidgetConfig;
};
export const displayPurposes = ["content", "queue", "notice"] as const;
export type DisplayPurpose = (typeof displayPurposes)[number];
export type NoticeConfig = {
  title: string;
  message: string;
  imageMediaId?: string;
  qrValue?: string;
  showDateTime: boolean;
  template: "centered" | "editorial";
};
export type ScreenIdentity = {
  logoMediaId?: string;
  primaryColor: string;
  supportColor: string;
  font: "system" | "humanist" | "rounded";
  appearance: "light" | "dark";
};
export type PlaybackCommandType =
  "play" | "pause" | "next" | "previous" | "restart";
export type PlaybackControl = {
  sequence: number;
  command: PlaybackCommandType | null;
  requestedAt: string | null;
};
export type QueueMode =
  "ticket" | "ticket_counter" | "name" | "name_location" | "full";
export type QueueCallState =
  "waiting" | "called" | "in_service" | "completed" | "no_show";
export type QueueCall = {
  id: string;
  displayId?: string;
  ticket?: string;
  name?: string;
  location?: string;
  status?: QueueCallState;
  createdAt?: string;
  calledAt: string;
  serviceStartedAt?: string;
  completedAt?: string;
  updatedAt?: string;
};
export type QueueConfig = {
  enabled: boolean;
  mode: QueueMode;
  historyLimit: number;
  voiceEnabled: boolean;
  noShowEnabled: boolean;
  current: QueueCall | null;
  history: QueueCall[];
  sequence: number;
  prefix: string;
  overlaySeconds: number;
  destinationLabel?: string;
  destinationRequired?: boolean;
};
export type Media = {
  id: string;
  originalName: string;
  storedName: string;
  kind: MediaKind;
  mimeType: string;
  size: number;
  sha256: string;
  createdAt: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
};
export type DraftItem = {
  id: string;
  mediaId: string;
  order: number;
  durationSeconds?: number;
  fitMode: FitMode;
  transition: Transition;
  transitionDurationMs: number;
};
export type Draft = {
  orientation: Orientation;
  loop: true;
  items: DraftItem[];
  layoutType: LayoutType;
  widgets: Widget[];
  queue: QueueConfig;
  notice: NoticeConfig;
  identity: ScreenIdentity;
  updatedAt: string;
};
export type PublishedItem = DraftItem & { media: Media };
export type Publication = {
  revision: number;
  mediaRevision?: number;
  publishedAt: string;
  orientation: Orientation;
  loop: true;
  items: PublishedItem[];
  layoutType: LayoutType;
  widgets: Widget[];
  queue: QueueConfig;
  purpose: DisplayPurpose;
  notice: NoticeConfig;
  identity: ScreenIdentity;
};
export type PlayerStatus = {
  playerId: string;
  revision: number | null;
  state: "syncing" | "ready" | "error";
  lastSeenAt: string;
  message?: string;
  cacheBytes?: number;
  playbackState?: "playing" | "paused";
  currentIndex?: number;
  controlSequence?: number;
};
export type PlayerBinding = {
  playerId: string;
  token: string;
  linkedAt: string;
};
export type Display = {
  id: string;
  name: string;
  purpose: DisplayPurpose;
  createdAt: string;
  updatedAt: string;
  draft: Draft;
  publication: Publication | null;
  playbackControl: PlaybackControl;
  playerBinding: PlayerBinding | null;
  playerStatus: PlayerStatus | null;
};
export type Pairing = {
  token: string;
  code: string;
  playerId: string;
  playerName: string;
  platform: string;
  protocolVersion: 1;
  lastSeenAt: string;
  createdAt: string;
  expiresAt: string;
  status: "pending" | "claimed";
  displayId?: string;
  bindingToken?: string;
};
export type EngineState = {
  schemaVersion: 1;
  media: Media[];
  displays: Display[];
  pairings: Pairing[];
  playerOutbox?: PlayerOutboxRecord[];
  actionReceipts?: ActionReceipt[];
};
export type PlayerOutboxRecord = {
  actionId: string;
  displayId: string;
  type: "PLAY" | "PAUSE" | "PREVIOUS" | "NEXT" | "RESTART" | "QUEUE_CALL" | "QUEUE_REPEAT" | "PUBLICATION_CHANGED";
  payload: Record<string, unknown>;
  createdAt: string;
  deliveredEventId?: number;
};
export type ActionReceipt = {
  key: string;
  actionId: string;
  displayId: string;
  kind: "control" | "queue";
  fingerprint: string;
  result: unknown;
  createdAt: string;
};
