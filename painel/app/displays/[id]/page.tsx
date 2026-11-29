/* eslint-disable @next/next/no-img-element, react-hooks/set-state-in-effect */
"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ChangeEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { PreviewController, type PreviewState } from "@/lib/preview-controller";
import { AutosaveGate } from "@/lib/autosave-gate";
import { generateActionId } from "@/lib/action-id";
import { mediaCompatibility } from "@/lib/visual-contract";
import { ThemeControl } from "@/app/theme-control";
import styles from "./page.module.css";

type Purpose = "content" | "queue" | "notice";
type EditorPanel = "resources" | "queue" | "notice" | "identity" | "element" | "media";
type Orientation =
  "landscape" | "portrait" | "landscape-inverted" | "portrait-inverted";
type Command = "play" | "pause" | "next" | "previous" | "restart";
type Media = {
  id: string;
  originalName: string;
  kind: "image" | "gif" | "video";
  size: number;
  width?: number;
  height?: number;
};
type Item = {
  id: string;
  mediaId: string;
  order: number;
  durationSeconds?: number;
  fitMode: "contain" | "cover";
  transition: "none" | "fade" | "slide-left" | "slide-right";
  transitionDurationMs: number;
};
type QueueCall = {
  id: string;
  ticket?: string;
  name?: string;
  location?: string;
  status?: "waiting" | "called" | "in_service" | "completed" | "no_show";
  calledAt: string;
};
type QueueConfig = {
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
  destinationLabel?: string;
  destinationRequired?: boolean;
};
type Notice = {
  title: string;
  message: string;
  imageMediaId?: string;
  qrValue?: string;
  showDateTime: boolean;
  template: "centered" | "editorial";
};
type ScreenIdentity = {
  primaryColor: string;
  supportColor: string;
  font: "system" | "humanist" | "rounded";
  appearance: "light" | "dark";
  logoMediaId?: string;
};
type PlayerStatus = {
  revision: number | null;
  state: string;
  lastSeenAt: string;
  playbackState?: "playing" | "paused";
  currentIndex?: number;
  controlSequence?: number;
};
type Display = {
  id: string;
  name: string;
  purpose: Purpose;
  draft: {
    orientation: Orientation;
    items: Item[];
    queue: QueueConfig;
    notice: Notice;
    identity?: ScreenIdentity;
    widgets?: Array<{
      id: string;
      type: ElementKind;
      config: { content?: string; position?: ElementPosition };
    }>;
    updatedAt: string;
  };
  publication: {
    revision: number;
    publishedAt: string;
    purpose?: Purpose;
  } | null;
  playerBinding: { playerId: string } | null;
  playerStatus: PlayerStatus | null;
  eventChannelConnected?: boolean;
};
type ElementKind = "text" | "clock" | "date" | "qr" | "ticker";
type ElementPosition =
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
type Element = {
  id: string;
  type: ElementKind;
  position: ElementPosition;
  content?: string;
};

const emptyQueue: QueueConfig = {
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
  destinationLabel: "Guichê",
  destinationRequired: true,
};
const emptyNotice: Notice = {
  title: "Novo aviso",
  message: "Escreva aqui a informação principal.",
  showDateTime: false,
  template: "centered",
};
const emptyIdentity: ScreenIdentity = { primaryColor: "#2563eb", supportColor: "#0f172a", font: "system", appearance: "dark" };
const uid = () => generateActionId().slice(0, 12);
const elementLabel = (kind: ElementKind) => kind === "clock" ? "Relógio" : kind === "date" ? "Data" : kind === "qr" ? "QR Code" : kind === "ticker" ? "Faixa informativa" : "Texto";
const elementIcon = (kind: ElementKind) => kind === "clock" ? "◷" : kind === "qr" ? "▦" : kind === "ticker" ? "═" : "T";
const elementDescription = (kind: ElementKind) => kind === "clock" ? "Hora visível na programação" : kind === "qr" ? "Atalho para link ou informação" : kind === "ticker" ? "Informação fixa na faixa inferior" : "Mensagem fixa sobre a mídia";
const defaultElement = (kind: ElementKind): Element => ({
  id: uid(),
  type: kind,
  position: kind === "ticker" ? "bottom-span" : "top-right",
  ...(kind === "text" ? { content: "Texto informativo" } : {}),
  ...(kind === "qr" ? { content: "https://" } : {}),
  ...(kind === "ticker" ? { content: "Informação importante" } : {}),
});
async function fileDimensions(file: File): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    if (file.type === "video/mp4") {
      const video = document.createElement("video");
      video.preload = "metadata";
      await new Promise<void>((resolve, reject) => { video.onloadedmetadata = () => resolve(); video.onerror = () => reject(new Error("Não foi possível ler as dimensões do vídeo.")); video.src = url; });
      return { width: video.videoWidth, height: video.videoHeight };
    }
    const image = new window.Image();
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error("Não foi possível ler as dimensões da imagem.")); image.src = url; });
    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally { URL.revokeObjectURL(url); }
}
const normalize = (
  item: Partial<Item> & Pick<Item, "id" | "mediaId">,
  order: number,
): Item => ({
  ...item,
  order,
  fitMode: item.fitMode ?? "contain",
  transition: item.transition ?? "fade",
  transitionDurationMs: item.transitionDurationMs ?? 500,
});
const online = (display: Display | null) =>
  !!display?.playerBinding &&
  display.eventChannelConnected === true;

function ScreenPreview({
  items,
  media,
  orientation,
  connected,
  status,
  onCommand,
  elements = [],
  queue,
  notice,
  identity,
  previewOverlay,
}: {
  items: Item[];
  media: Map<string, Media>;
  orientation: Orientation;
  connected: boolean;
  status: PlayerStatus | null;
  onCommand: (command: Command) => Promise<void>;
  elements?: Element[];
  queue?: QueueConfig;
  notice?: Notice;
  identity?: ScreenIdentity;
  previewOverlay?: "queue" | "notice" | null;
}) {
  const entries = useMemo(
    () =>
      items.map((item) => ({
        id: item.id,
        kind: media.get(item.mediaId)?.kind ?? ("image" as const),
        durationMs: (item.durationSeconds ?? 10) * 1000,
      })),
    [items, media],
  );
  const [playback, setPlayback] = useState<PreviewState>({
    currentIndex: 0,
    playing: false,
    remainingMs: null,
    transitionKey: 0,
  });
  const [controller] = useState(
    () => new PreviewController(entries, setPlayback),
  );
  const video = useRef<HTMLVideoElement>(null),
    item = items[playback.currentIndex],
    current = item ? media.get(item.mediaId) : undefined,
    next = items[items.length ? (playback.currentIndex + 1) % items.length : 0];
  useEffect(() => controller.update(entries), [controller, entries]);
  useEffect(() => () => controller.dispose(), [controller]);
  useEffect(() => {
    if (!connected || status?.currentIndex === undefined) return;
    controller.setOperational(
      status.currentIndex,
      status.playbackState !== "paused",
    );
  }, [connected, status?.currentIndex, status?.playbackState, controller]);
  useEffect(() => {
    if (!video.current) return;
    if (playback.playing) void video.current.play().catch(() => undefined);
    else video.current.pause();
  }, [playback.playing, playback.currentIndex]);
  async function act(command: Command) {
    if (connected) {
      await onCommand(command);
      return;
    }
    if (command === "play") controller.play();
    if (command === "pause") controller.pause();
    if (command === "next") controller.next();
    if (command === "previous") controller.previous();
    if (command === "restart") controller.restart();
  }
  return (
    <div className={styles.previewBlock}>
      <div className={styles.previewHeading}>
        <div>
          <span>{connected ? "Tela conectada" : "Prévia local"}</span>
          <strong>
            {connected
              ? status?.playbackState === "paused"
                ? "Pausada"
                : "Em reprodução"
              : "Somente neste navegador"}
          </strong>
        </div>
        <span className={connected ? styles.live : styles.local}>
          {connected ? "● Ao vivo" : "Sem dispositivo"}
        </span>
      </div>
      <div
        className={`${styles.screen} ${orientation.includes("portrait") ? styles.portrait : ""}`}
        style={{
          "--screen-accent": identity?.primaryColor ?? "#2563eb",
          "--screen-support": identity?.supportColor ?? "#0f172a",
        } as React.CSSProperties}
      >
        {item && current ? (
          <div
            key={`${item.id}:${playback.transitionKey}`}
            className={`${styles.mediaFrame} ${styles[`transition_${item.transition}`]}`}
            style={{ animationDuration: `${item.transitionDurationMs}ms` }}
          >
            {current.kind === "video" ? (
              <video
                ref={video}
                src={`/api/media/${current.id}`}
                muted
                playsInline
                preload="auto"
                onEnded={() => controller.mediaEnded()}
                style={{ objectFit: item.fitMode }}
              />
            ) : (
              <img
                src={`/api/media/${current.id}`}
                alt={current.originalName}
                style={{ objectFit: item.fitMode }}
              />
            )}
          </div>
        ) : (
          <div className={styles.emptyScreen}>
            <strong>Esta tela ainda não tem conteúdo.</strong>
            <span>Adicione uma imagem, vídeo ou elemento.</span>
          </div>
        )}
        {elements.map((element) => (
          <div
            key={element.id}
            className={`${styles.element} ${styles[`element_${element.type}`]} ${styles[element.position]}`}
          >
            {element.type === "clock"
              ? "14:32"
              : element.type === "date"
                ? "26 de agosto"
                : element.type === "qr"
                  ? "▦"
                  : element.content || "Texto"}
          </div>
        ))}
        {identity?.logoMediaId && media.get(identity.logoMediaId) && (
          <img className={styles.previewLogo} src={`/api/media/${identity.logoMediaId}`} alt="Logo da tela" />
        )}
        {previewOverlay === "queue" && queue?.enabled && (
          <div className={styles.previewQueueOverlay}>
            <span>Chamada</span>
            <strong>{queue.current?.ticket || queue.current?.name || `${queue.prefix}001`}</strong>
            <small>{queue.current?.location || queue.destinationLabel || "Guichê 01"}</small>
          </div>
        )}
        {previewOverlay === "notice" && notice && (
          <div className={styles.previewNoticeOverlay}>
            <span>Aviso</span>
            <strong>{notice.title || "Título do aviso"}</strong>
            <p>{notice.message || "Sua mensagem aparecerá aqui."}</p>
          </div>
        )}
        {next && media.get(next.mediaId)?.kind !== "video" && (
          <img
            className={styles.preload}
            src={`/api/media/${next.mediaId}`}
            alt=""
          />
        )}
      </div>
      <div
        className={styles.controls}
        aria-label={connected ? "Controle da tela" : "Controle da prévia"}
      >
        <button onClick={() => void act("previous")} disabled={!items.length}>
          ‹ <span>Anterior</span>
        </button>
        <button
          className={styles.play}
          onClick={() => void act(playback.playing ? "pause" : "play")}
          disabled={!items.length}
        >
          {playback.playing ? "Ⅱ Pausar" : "▶ Reproduzir"}
        </button>
        <button onClick={() => void act("next")} disabled={!items.length}>
          <span>Próximo</span> ›
        </button>
        <button onClick={() => void act("restart")} disabled={!items.length}>
          ↻ <span>Reiniciar</span>
        </button>
      </div>
    </div>
  );
}

function NoticePreview({
  notice,
  orientation,
  media,
}: {
  notice: Notice;
  orientation: Orientation;
  media: Map<string, Media>;
}) {
  const image = notice.imageMediaId
    ? media.get(notice.imageMediaId)
    : undefined;
  return (
    <div
      className={`${styles.noticePreview} ${orientation.includes("portrait") ? styles.portrait : ""} ${styles[`notice_${notice.template}`]}`}
    >
      {image && <img src={`/api/media/${image.id}`} alt="" />}
      <div>
        <span className={styles.noticeMark}>Aviso</span>
        <h2>{notice.title || "Título do aviso"}</h2>
        <p>{notice.message || "Sua mensagem aparecerá aqui."}</p>
        {notice.qrValue && (
          <div className={styles.qrPreview}>
            QR<small>{notice.qrValue}</small>
          </div>
        )}
        {notice.showDateTime && <time>26 de agosto · 14:32</time>}
      </div>
    </div>
  );
}

export default function DisplayEditor() {
  const { id } = useParams<{ id: string }>();
  const [display, setDisplay] = useState<Display | null>(null),
    [media, setMedia] = useState<Media[]>([]),
    [name, setName] = useState(""),
    [purpose, setPurpose] = useState<Purpose>("content"),
    [activeResource, setActiveResource] = useState<Purpose>("content"),
    [activePanel, setActivePanel] = useState<EditorPanel>("resources"),
    [activeElementKind, setActiveElementKind] = useState<ElementKind>("clock"),
    [previewOverlay, setPreviewOverlay] = useState<"queue" | "notice" | null>(null),
    [queueTab, setQueueTab] = useState<"operation" | "settings">("operation"),
    [orientation, setOrientation] = useState<Orientation>("landscape"),
    [items, setItems] = useState<Item[]>([]),
    [queue, setQueue] = useState<QueueConfig>(emptyQueue),
    [notice, setNotice] = useState<Notice>(emptyNotice),
    [identity, setIdentity] = useState<ScreenIdentity>(emptyIdentity),
    [elements, setElements] = useState<Element[]>([]),
    [dirty, setDirty] = useState(false),
    [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "error">(
      "saved",
    ),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [queuedActions, setQueuedActions] = useState(0),
    [message, setMessage] = useState(""),
    [modal, setModal] = useState<
      "" | "media" | "item" | "manual" | "queue-setup"
    >(""),
    [editing, setEditing] = useState<number | null>(null),
    [mediaTab, setMediaTab] = useState<"library" | "upload">("library"),
    [selected, setSelected] = useState<string[]>([]),
    [query, setQuery] = useState(""),
    [pendingCommand, setPendingCommand] = useState<{
      sequence: number;
      commandId?: string;
      command: Command;
      deadline: number;
    } | null>(null),
    [manual, setManual] = useState({
      ticket: "",
      name: "",
      location: "Guichê 01",
    });
  const hydrated = useRef(false),
    orientationRef = useRef<Orientation>("landscape"),
    saveTimer = useRef<number | null>(null),
    autosaveGate = useRef(new AutosaveGate()),
    pendingCommandRef = useRef(pendingCommand),
    changeVersion = useRef(0),
    queueActionBuffer = useRef<Array<Record<string, unknown> & { actionId: string; transportFailures: number }>>([]),
    queueActionRunning = useRef(false),
    byId = useMemo(
      () => new Map(media.map((value) => [value.id, value])),
      [media],
    );
  const load = useCallback(
    async (reset = true) => {
      try {
        const [a, b] = await Promise.all([
          fetch(`/api/displays/${id}`, { cache: "no-store" }),
          fetch("/api/media", { cache: "no-store" }),
        ]);
        const data = await a.json();
        if (!a.ok) throw new Error(data.error);
        setDisplay(data.display);
        setMedia(b.ok ? ((await b.json()).media ?? []) : []);
        if (reset) {
          setName(data.display.name);
          setPurpose(data.display.purpose ?? "content");
          setOrientation(data.display.draft.orientation);
          orientationRef.current = data.display.draft.orientation;
          setItems(data.display.draft.items.map(normalize));
          setQueue({ ...emptyQueue, ...data.display.draft.queue });
          setNotice({ ...emptyNotice, ...data.display.draft.notice });
          setIdentity({ ...emptyIdentity, ...data.display.draft.identity });
          setElements(
            (data.display.draft.widgets ?? [])
              .filter((widget: { type: string }) =>
                ["text", "clock", "date", "qr", "ticker"].includes(widget.type),
              )
              .map(
                (widget: {
                  id: string;
                  type: ElementKind;
                  config: { content?: string; position?: ElementPosition };
                }) => ({
                  id: widget.id,
                  type: widget.type,
                  content: widget.config.content,
                  position:
                    widget.config.position ??
                    (widget.type === "ticker" ? "bottom-span" : "top-right"),
                }),
              ),
          );
          setDirty(false);
          hydrated.current = true;
        }
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : "Não foi possível acessar a tela. Tente novamente.",
        );
      } finally {
        setLoading(false);
      }
    },
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    pendingCommandRef.current = pendingCommand;
  }, [pendingCommand]);
  useEffect(() => {
    let timer: number | null = null;
    let cancelled = false;
    let polling = false;
    const controller = new AbortController();
    const poll = async () => {
      if (polling || cancelled) return;
      polling = true;
      try {
        const response = await fetch(`/api/displays/${id}/player`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.ok) {
          const status = await response.json() as {
            playerBinding: Display["playerBinding"];
            playerStatus: PlayerStatus | null;
            publicationRevision: number | null;
            eventChannelConnected?: boolean;
          };
          setDisplay((current) => current ? {
            ...current,
            playerBinding: status.playerBinding,
            playerStatus: status.playerStatus,
            eventChannelConnected: status.eventChannelConnected,
            publication: current.publication && status.publicationRevision !== null
              ? { ...current.publication, revision: status.publicationRevision }
              : current.publication,
          } : current);
          const waiting = pendingCommandRef.current;
          let confirmed = waiting && status.playerStatus?.controlSequence === waiting.sequence;
          if (waiting?.commandId) {
            const commandResponse = await fetch(`/api/commands/${encodeURIComponent(waiting.commandId)}?displayId=${encodeURIComponent(id)}`, { cache: "no-store", signal: controller.signal });
            if (commandResponse.ok) {
              const commandStatus = await commandResponse.json() as { status: "pending" | "acknowledged" | "failed" | "timed_out"; error?: { message?: string } };
              confirmed = commandStatus.status === "acknowledged";
              if (commandStatus.status === "failed") { setPendingCommand(null); setMessage(commandStatus.error?.message ?? "A tela recusou o comando."); }
            }
          }
          if (confirmed) setPendingCommand(null);
          else if (waiting && Date.now() > waiting.deadline) {
            setPendingCommand(null);
            setMessage("O comando não foi confirmado a tempo. A conexão da tela continua sendo verificada separadamente.");
          }
        }
      } catch {
        /* draft local remains available */
      }
      polling = false;
      if (!cancelled)
        timer = window.setTimeout(
          poll,
          document.visibilityState === "hidden"
            ? 30000
            : pendingCommandRef.current
              ? 750
              : 10000,
        );
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        if (timer !== null) clearTimeout(timer);
        void poll();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    void poll();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer !== null) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [id]);
  const draftPayload = useCallback(
    (selectedOrientation: Orientation = orientationRef.current) => ({
      orientation: selectedOrientation,
      items: items.map(normalize),
      queue,
      notice,
      identity,
      widgets: elements.map((element) => ({
        id: element.id,
        type: element.type,
        region: "overlay",
        config: { content: element.content, position: element.position },
      })),
    }),
    [items, queue, notice, identity, elements],
  );
  useEffect(() => {
    if (!hydrated.current || !dirty) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const version = changeVersion.current;
    const snapshot = {
      // Orientation has one source of truth: the draft that is published into
      // the manifest. Sending it through metadata too created a competing write.
      metadata: { name, purpose },
      draft: draftPayload(),
    };
    const fingerprint = JSON.stringify(snapshot);
    if (autosaveGate.current.shouldSkip(fingerprint)) {
      setDirty(false);
      setSaveStatus("saved");
      return;
    }
    const save = async () => {
      if (!autosaveGate.current.tryStart()) {
        saveTimer.current = window.setTimeout(save, 200);
        return;
      }
      const startedAt = performance.now();
      console.info("AUTOSAVE_CYCLE_START", { displayId: id, version, atMonoMs: startedAt });
      setSaveStatus("saving");
      try {
        const metadata = await fetch(`/api/displays/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(snapshot.metadata),
        });
        if (!metadata.ok) throw new Error((await metadata.json()).error);
        const draft = await fetch(`/api/displays/${id}/draft`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(snapshot.draft),
        });
        if (!draft.ok) throw new Error((await draft.json()).error);
        const published = await fetch(`/api/displays/${id}/publish`, {
          method: "POST",
        });
        const data = await published.json();
        const emptyContent =
          purpose === "content" && !items.length && published.status === 400;
        if (!published.ok && !emptyContent) throw new Error(data.error);
        if (published.ok) {
          setDisplay(data.display);
          console.info("[PainelDigital][sync][panel-published]", {
            displayId: id,
            revision: data.display.publication?.revision ?? null,
            elapsedMs: Math.round(performance.now() - startedAt),
            at: new Date().toISOString(),
          });
        }
        autosaveGate.current.complete(fingerprint);
        console.info("AUTOSAVE_CYCLE_END", { displayId: id, version, elapsedMs: Math.round(performance.now() - startedAt) });
        if (changeVersion.current === version) {
          setDirty(false);
          setSaveStatus("saved");
        }
      } catch (error) {
        setSaveStatus("error");
        setMessage(
          error instanceof Error
            ? error.message
            : "Não foi possível salvar as alterações. Tente novamente.",
        );
      } finally {
        autosaveGate.current.finish();
      }
    };
    saveTimer.current = window.setTimeout(save, 400);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [dirty, name, purpose, orientation, draftPayload, id, items.length]);
  const change = () => {
    changeVersion.current += 1;
    setDirty(true);
    setSaveStatus("saving");
  };
  const selectOrientation = (selected: Orientation) => {
    orientationRef.current = selected;
    console.info("ORIENTATION_CLICK", { displayId: id, orientation: selected, at: new Date().toISOString() });
    setOrientation(selected);
    change();
  };
  async function command(value: Command) {
    if (!display?.playerBinding) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/displays/${id}/control`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ command: value, actionId: generateActionId() }),
        }),
        data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setPendingCommand({
        sequence: data.control.sequence,
        commandId: data.realtime?.command?.commandId,
        command: value,
        deadline: Date.now() + 5000,
      });
    } catch {
      setMessage(
        "Não foi possível enviar o comando. Verifique a conexão e tente novamente.",
      );
    } finally {
      setBusy(false);
    }
  }
  function addMedia(ids = selected, freshlyAdded: Media[] = []) {
    const resolveAsset = (mediaId: string) =>
      freshlyAdded.find((asset) => asset.id === mediaId) ?? byId.get(mediaId);
    if (activePanel === "notice") {
      const imageId = ids.find(
        (mediaId) => resolveAsset(mediaId)?.kind !== "video",
      );
      if (imageId) setNotice((value) => ({ ...value, imageMediaId: imageId }));
      else {
        setMessage("Escolha uma imagem ou GIF para o aviso.");
        return;
      }
    } else if (activePanel === "identity") {
      const logoId = ids.find((mediaId) => resolveAsset(mediaId)?.kind !== "video");
      if (logoId) setIdentity((value) => ({ ...value, logoMediaId: logoId }));
      else { setMessage("Escolha uma imagem ou GIF para o logo."); return; }
    } else {
      const screenFormat = orientation.includes("portrait") ? "portrait" : "landscape";
      const incompatible = ids.map(resolveAsset).find((asset) =>
        asset && asset.kind !== "video" && !mediaCompatibility(asset.width, asset.height, screenFormat).compatible,
      );
      if (incompatible) {
        const mediaDirection = (incompatible.width ?? 0) < (incompatible.height ?? 0) ? "vertical" : "horizontal";
        const screenDirection = screenFormat === "landscape" ? "horizontal" : "vertical";
        setMessage(`Esta imagem é ${mediaDirection} e esta tela está configurada como ${screenDirection}.`);
        return;
      }
      setItems((value) => [
        ...value,
        ...ids.map((mediaId, index) =>
          normalize(
            {
              id: uid(),
              mediaId,
              ...(resolveAsset(mediaId)?.kind === "video"
                ? {}
                : { durationSeconds: 10 }),
            },
            value.length + index,
          ),
        ),
      ]);
    }
    setSelected([]);
    setModal("");
    change();
  }
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])];
    if (!files.length) return;
    setBusy(true);
    try {
      const added: Media[] = [];
      for (const file of files) {
        if (activePanel !== "notice" && activePanel !== "identity") {
          const dimensions = await fileDimensions(file);
          const screenFormat = orientation.includes("portrait") ? "portrait" : "landscape";
          if (!mediaCompatibility(dimensions.width, dimensions.height, screenFormat).compatible) {
            const mediaDirection = dimensions.width < dimensions.height ? "vertical" : "horizontal";
            const screenDirection = screenFormat === "landscape" ? "horizontal" : "vertical";
            throw new Error(`Esta mídia é ${mediaDirection} e esta tela está configurada como ${screenDirection}.`);
          }
        }
        const body = new FormData();
        body.append("file", file);
        const response = await fetch("/api/media", { method: "POST", body }),
          data = await response.json();
        if (!response.ok) throw new Error(data.error);
        added.push(data.media);
      }
      setMedia((value) => [
        ...value,
        ...added.filter((entry) => !value.some((old) => old.id === entry.id)),
      ]);
      addMedia(added.map((entry) => entry.id), added);
      setMessage("Arquivos enviados e adicionados à programação.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Não foi possível enviar os arquivos. Tente novamente.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function drainQueueActions() {
    if (queueActionRunning.current) return;
    queueActionRunning.current = true;
    while (queueActionBuffer.current.length) {
      const body = queueActionBuffer.current[0];
      let response: Response;
      try {
        response = await fetch(`/api/displays/${id}/queue`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      } catch {
        body.transportFailures += 1;
        setMessage("Conexão interrompida; a ação permanece na fila e será reenviada com a mesma identidade.");
        await new Promise((resolve) => window.setTimeout(resolve, Math.min(10000, 500 * 2 ** Math.min(body.transportFailures - 1, 5))));
        continue;
      }
      try {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        setQueue(data.display.draft.queue);
        setDisplay(data.display);
        setManual((value) => ({ ...value, ticket: "", name: "" }));
        setMessage(body.action === "completed" ? "Atendimento finalizado." : body.action === "in_service" ? "Atendimento iniciado." : "Chamada enviada para a tela.");
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Não foi possível atualizar a fila. Tente novamente.");
      } finally {
        queueActionBuffer.current.shift();
        setQueuedActions(queueActionBuffer.current.length);
      }
    }
    queueActionRunning.current = false;
  }
  async function queueAction(body: Record<string, unknown>) {
    if (queueActionBuffer.current.length >= 200) {
      setMessage("Há muitas ações aguardando envio. Aguarde a fila terminar.");
      return;
    }
    queueActionBuffer.current.push({ ...body, actionId: generateActionId(), transportFailures: 0 });
    setQueuedActions(queueActionBuffer.current.length);
    void drainQueueActions();
  }
  if (loading)
    return <main className={styles.feedback}>Preparando editor…</main>;
  if (!display)
    return (
      <main className={styles.feedback}>
        <h1>Não foi possível acessar a tela.</h1>
        <p>{message || "Verifique a conexão e tente novamente."}</p>
        <button onClick={() => void load()}>Tentar novamente</button>
      </main>
    );
  const connected = online(display),
    isSynced =
      !!display.publication &&
      display.playerStatus?.revision === display.publication.revision &&
      display.playerStatus.state === "ready",
    filtered = media.filter((value) =>
      value.originalName.toLowerCase().includes(query.toLowerCase()),
    );
  return (
    <main className={styles.shell}>
      <header className={styles.header}>
        <Link href="/" className={styles.back}>
          ← Suas telas
        </Link>
        <div className={styles.identity}>
          <input
            aria-label="Nome da tela"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              change();
            }}
          />
        </div>
        <div className={styles.headerMeta}>
          <span className={connected ? styles.connected : styles.disconnected}>
            {connected ? "● Conectada" : "○ Sem conexão"}
          </span>
          <div className={styles.orientation}>
            <button
              className={
                !orientation.includes("portrait") ? styles.selected : ""
              }
              onClick={() => {
                selectOrientation(
                  orientation.includes("inverted")
                    ? "landscape-inverted"
                    : "landscape",
                );
              }}
            >
              16:9
            </button>
            <button
              className={
                orientation.includes("portrait") ? styles.selected : ""
              }
              onClick={() => {
                selectOrientation(
                  orientation.includes("inverted")
                    ? "portrait-inverted"
                    : "portrait",
                );
              }}
            >
              9:16
            </button>
            <button
              className={
                orientation.includes("inverted") ? styles.selected : ""
              }
              onClick={() => {
                selectOrientation(orientation.includes("inverted")
                  ? (orientation.replace("-inverted", "") as Orientation)
                  : (`${orientation}-inverted` as Orientation));
              }}
            >
              Invertida
            </button>
          </div>
          <span className={styles.updated} role="status">
            {saveStatus === "saving"
              ? "Salvando…"
              : saveStatus === "error"
                ? "Falha ao salvar"
                : isSynced
                  ? "✓ Tela atualizada"
                  : display.publication
                    ? "✓ Alterações salvas"
                    : "✓ Configuração salva"}
          </span>
          <ThemeControl className={styles.themeButton} />
        </div>
      </header>
      <section className={styles.editorWorkspace}>
        <aside className={styles.inspector} aria-label="Configuração da tela">
          <div className={styles.inspectorHeader}>
            {activePanel !== "resources" && (
              <button className={styles.inspectorBack} onClick={() => { setActivePanel("resources"); setEditing(null); setPreviewOverlay(null); }}>← Recursos</button>
            )}
            <div>
              <span>{activePanel === "resources" ? "Tela" : "Configuração"}</span>
              <h2>{activePanel === "resources" ? "Recursos" : activePanel === "queue" ? "Fila / Atendimento" : activePanel === "notice" ? "Avisos" : activePanel === "identity" ? "Identidade / Logo" : activePanel === "element" ? elementLabel(activeElementKind) : "Propriedades da mídia"}</h2>
            </div>
          </div>
          <div className={styles.inspectorBody}>
            {activePanel === "resources" && (
              <div className={styles.resourceList}>
                <ResourceRow icon="◎" title="Fila / Atendimento" description="Chamadas sobre a programação" enabled={queue.enabled} onOpen={() => { setActivePanel("queue"); setPreviewOverlay("queue"); }} onToggle={(enabled) => { setQueue({ ...queue, enabled }); change(); if (enabled) { setActivePanel("queue"); setPreviewOverlay("queue"); } }} />
                <ResourceRow icon="!" title="Avisos" description="Mensagens sobre o conteúdo" enabled={purpose === "notice"} onOpen={() => { setActivePanel("notice"); setPreviewOverlay("notice"); }} />
                {(["clock", "qr", "text", "ticker"] as ElementKind[]).map((kind) => {
                  const enabled = elements.some((element) => element.type === kind);
                  return <ResourceRow key={kind} icon={elementIcon(kind)} title={elementLabel(kind)} description={elementDescription(kind)} enabled={enabled} onOpen={() => { setActiveElementKind(kind); setActivePanel("element"); setPreviewOverlay(null); }} onToggle={(active) => {
                    setElements((current) => active
                      ? current.some((element) => element.type === kind) ? current : [...current, defaultElement(kind)]
                      : current.filter((element) => element.type !== kind));
                    change();
                  }} />;
                })}
                <ResourceRow icon="◇" title="Identidade / Logo" description="Marca, cores e tipografia da TV" enabled={!!identity.logoMediaId} onOpen={() => setActivePanel("identity")} />
              </div>
            )}
            {activePanel === "queue" && (
              <div className={styles.compactPanel}>
                <div className={styles.moduleTabs} role="tablist"><button className={queueTab === "operation" ? styles.moduleTabActive : ""} onClick={() => setQueueTab("operation")}>Operação</button><button className={queueTab === "settings" ? styles.moduleTabActive : ""} onClick={() => setQueueTab("settings")}>Configuração</button></div>
                {queueTab === "operation" ? <QueueExperience queue={queue} orientation={orientation} busy={false} manual={manual} setManual={setManual} onAction={queueAction} onSetup={() => setQueueTab("settings")} /> : <QueueConfiguration value={queue} onChange={(value) => { setQueue(value); change(); }} />}
              </div>
            )}
            {activePanel === "notice" && <NoticeExperience notice={notice} setNotice={(value) => { setNotice(value); change(); }} orientation={orientation} media={byId} onImage={() => { setActiveResource("notice"); setModal("media"); }} />}
            {activePanel === "identity" && (
              <div className={styles.identityControls}>
                <label>Logo<select value={identity.logoMediaId ?? ""} onChange={(event) => { setIdentity({ ...identity, logoMediaId: event.target.value || undefined }); change(); }}><option value="">Sem logo</option>{media.filter((asset) => asset.kind !== "video").map((asset) => <option key={asset.id} value={asset.id}>{asset.originalName}</option>)}</select></label>
                <button type="button" onClick={() => setModal("media")}>Escolher ou enviar logo</button>
                <label>Cor principal<input type="color" value={identity.primaryColor} onChange={(event) => { setIdentity({ ...identity, primaryColor: event.target.value }); change(); }} /></label>
                <label>Cor de apoio<input type="color" value={identity.supportColor} onChange={(event) => { setIdentity({ ...identity, supportColor: event.target.value }); change(); }} /></label>
                <label>Tipografia<select value={identity.font} onChange={(event) => { setIdentity({ ...identity, font: event.target.value as ScreenIdentity["font"] }); change(); }}><option value="system">Sistema</option><option value="humanist">Humanista</option><option value="rounded">Arredondada</option></select></label>
                <label>Aparência<select value={identity.appearance} onChange={(event) => { setIdentity({ ...identity, appearance: event.target.value as ScreenIdentity["appearance"] }); change(); }}><option value="dark">Escura</option><option value="light">Clara</option></select></label>
              </div>
            )}
            {activePanel === "element" && <ElementPanel kind={activeElementKind} elements={elements} onChange={(next) => { setElements(next); change(); }} />}
            {activePanel === "media" && editing !== null && items[editing] && <InlineItemEditor item={items[editing]} kind={byId.get(items[editing].mediaId)?.kind ?? "image"} onChange={(next) => { setItems((value) => value.map((item, index) => index === editing ? next : item)); change(); }} />}
          </div>
        </aside>
        <section className={styles.stage} aria-label="Prévia da tela">
          <ScreenPreview items={items} media={byId} orientation={orientation} connected={connected} status={display.playerStatus} onCommand={command} elements={elements} queue={queue} notice={notice} identity={identity} previewOverlay={previewOverlay} />
        </section>
        <aside className={styles.mediaRail} aria-label="Programação">
          <div className={styles.railHeader}><div><span>Programação</span><strong>{items.length} {items.length === 1 ? "mídia" : "mídias"}</strong></div><button onClick={() => { setActiveResource("content"); setModal("media"); }} aria-label="Adicionar mídia">＋</button></div>
          <ol className={styles.railList}>
            {items.map((item, index) => { const asset = byId.get(item.mediaId); return <li key={item.id} className={editing === index ? styles.railSelected : ""}>
              <button className={styles.railItem} onClick={() => { setEditing(index); setActivePanel("media"); setPreviewOverlay(null); }}>
                <span className={styles.railThumb}>{asset?.kind === "video" ? <video src={`/api/media/${asset.id}`} muted /> : asset && <img src={`/api/media/${asset.id}`} alt="" />}</span>
                <span className={styles.railCopy}><strong>{asset?.originalName || "Mídia indisponível"}</strong><small>{asset?.kind === "video" ? "Vídeo" : `${asset?.kind === "gif" ? "GIF" : "Imagem"} · ${item.durationSeconds ?? 10}s`}</small></span>
              </button>
              <div className={styles.railActions}><button disabled={!index} aria-label="Mover para cima" onClick={() => { setItems((value) => { const next = [...value]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next.map(normalize); }); change(); }}>↑</button><button disabled={index === items.length - 1} aria-label="Mover para baixo" onClick={() => { setItems((value) => { const next = [...value]; [next[index + 1], next[index]] = [next[index], next[index + 1]]; return next.map(normalize); }); change(); }}>↓</button><button aria-label="Remover mídia" onClick={() => { setItems((value) => value.filter((_, position) => position !== index).map(normalize)); if (editing === index) { setEditing(null); setActivePanel("resources"); } change(); }}>×</button></div>
            </li>; })}
          </ol>
          {!items.length && <button className={styles.railEmpty} onClick={() => setModal("media")}><strong>Adicionar primeira mídia</strong><span>Imagem, GIF ou vídeo</span></button>}
          <button className={styles.addMediaButton} onClick={() => { setActiveResource("content"); setModal("media"); }}>＋ Adicionar mídia</button>
        </aside>
      </section>
      <nav className={styles.workspaceNav} aria-label="Módulo do editor">
        <span>Editar tela</span>
        <div className={styles.segmented}>
          {(["content", "queue", "notice"] as Purpose[]).map((value) => (
            <button
              key={value}
              aria-current={activeResource === value ? "page" : undefined}
              className={activeResource === value ? styles.segmentActive : ""}
              onClick={() => setActiveResource(value)}
            >
              {value === "content" ? "Conteúdo" : value === "queue" ? "Fila" : "Avisos"}
            </button>
          ))}
        </div>
      </nav>
      {message && (
        <div className={styles.toast} role="status">
          <span>{message}</span>
          <button aria-label="Fechar mensagem" onClick={() => setMessage("")}>
            ×
          </button>
        </div>
      )}
      {queuedActions > 0 && (
        <div className={styles.toast} role="status" aria-live="polite">
          <span>{queuedActions} {queuedActions === 1 ? "ação aguardando envio" : "ações aguardando envio"}.</span>
        </div>
      )}
      {activeResource === "content" && (
        <section className={styles.contentExperience}>
          <ScreenPreview
            items={items}
            media={byId}
            orientation={orientation}
            connected={connected}
            status={display.playerStatus}
            onCommand={command}
          />
          <section className={styles.program}>
            <div className={styles.sectionHead}>
              <div>
                <p className={styles.eyebrow}>Programação</p>
                <h2>O que será exibido</h2>
                <span>
                  {items.length
                    ? `${items.length} ${items.length === 1 ? "item" : "itens"}`
                    : "Nenhum conteúdo"}
                </span>
              </div>
              <button
                className={styles.primary}
                onClick={() => setModal("media")}
              >
                ＋ Adicionar conteúdo
              </button>
            </div>
            {items.length ? (
              <ol className={styles.playlist}>
                {items.map((item, index) => {
                  const asset = byId.get(item.mediaId);
                  return (
                    <li key={item.id}>
                      <span className={styles.order}>
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <div className={styles.thumb}>
                        {asset?.kind === "video" ? (
                          <video src={`/api/media/${asset.id}`} muted />
                        ) : (
                          asset && <img src={`/api/media/${asset.id}`} alt="" />
                        )}
                      </div>
                      <div className={styles.itemCopy}>
                        <strong>
                          {asset?.originalName || "Mídia indisponível"}
                        </strong>
                        <span>
                          {asset?.kind === "video"
                            ? "Vídeo"
                            : `${asset?.kind === "gif" ? "GIF" : "Imagem"} · ${item.durationSeconds ?? 10} s`}{" "}
                          · {item.fitMode === "cover" ? "Preencher" : "Ajustar"}{" "}
                          ·{" "}
                          {item.transition === "none"
                            ? "Sem transição"
                            : "Fade"}
                        </span>
                      </div>
                      <div className={styles.itemActions}>
                        <button
                          onClick={() => {
                            setEditing(index);
                            setModal("item");
                          }}
                        >
                          Editar
                        </button>
                        <button
                          disabled={!index}
                          onClick={() => {
                            setItems((value) => {
                              const next = [...value];
                              [next[index - 1], next[index]] = [
                                next[index],
                                next[index - 1],
                              ];
                              return next.map(normalize);
                            });
                            change();
                          }}
                        >
                          Mover para cima
                        </button>
                        <button
                          disabled={index === items.length - 1}
                          onClick={() => {
                            setItems((value) => {
                              const next = [...value];
                              [next[index + 1], next[index]] = [
                                next[index],
                                next[index + 1],
                              ];
                              return next.map(normalize);
                            });
                            change();
                          }}
                        >
                          Mover para baixo
                        </button>
                        <button
                          className={styles.dangerText}
                          onClick={() => {
                            setItems((value) =>
                              value
                                .filter((_, position) => position !== index)
                                .map(normalize),
                            );
                            change();
                          }}
                        >
                          Remover
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <div className={styles.emptyState}>
                <strong>Esta tela ainda não tem conteúdo.</strong>
                <p>Adicione fotos, vídeos ou GIFs para começar.</p>
                <button
                  className={styles.primary}
                  onClick={() => setModal("media")}
                >
                  Adicionar conteúdo
                </button>
              </div>
            )}
          </section>
        </section>
      )}
      {activeResource === "queue" && (
        <section className={styles.moduleWorkspace}>
          <div className={styles.moduleTabs} role="tablist" aria-label="Área da fila">
            <button className={queueTab === "operation" ? styles.moduleTabActive : ""} onClick={() => setQueueTab("operation")}>Operação</button>
            <button className={queueTab === "settings" ? styles.moduleTabActive : ""} onClick={() => setQueueTab("settings")}>Configuração</button>
          </div>
          {queueTab === "operation" ? (
            <QueueExperience
              queue={queue}
              orientation={orientation}
              busy={false}
              manual={manual}
              setManual={setManual}
              onAction={queueAction}
              onSetup={() => { setQueueTab("settings"); }}
            />
          ) : (
            <QueueConfiguration value={queue} onChange={(value) => { setQueue(value); change(); }} />
          )}
        </section>
      )}
      {activeResource === "notice" && (
        <NoticeExperience
          notice={notice}
          setNotice={(value) => {
            setNotice(value);
            change();
          }}
          orientation={orientation}
          media={byId}
          onImage={() => setModal("media")}
        />
      )}
      {modal === "media" && (
        <Modal
          title={
            activeResource === "queue"
              ? "Conteúdo enquanto não há chamada"
              : "Adicionar conteúdo"
          }
          onClose={() => setModal("")}
        >
          <div className={styles.tabs}>
            <button
              className={mediaTab === "library" ? styles.active : ""}
              onClick={() => setMediaTab("library")}
            >
              Biblioteca
            </button>
            <button
              className={mediaTab === "upload" ? styles.active : ""}
              onClick={() => setMediaTab("upload")}
            >
              Enviar arquivos
            </button>
          </div>
          {mediaTab === "upload" ? (
            <label className={styles.upload}>
              <strong>Escolher arquivos</strong>
              <span>Imagens, GIFs ou vídeos MP4</span>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/gif,video/mp4"
                onChange={upload}
              />
              {busy && <progress />}
            </label>
          ) : (
            <>
              <input
                className={styles.search}
                placeholder="Buscar na biblioteca"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              {filtered.length ? (
                <div className={styles.mediaGrid}>
                  {filtered.map((asset) => (
                    <button
                      key={asset.id}
                      className={
                        selected.includes(asset.id) ? styles.mediaSelected : ""
                      }
                      onClick={() =>
                        setSelected((value) =>
                          value.includes(asset.id)
                            ? value.filter((entry) => entry !== asset.id)
                            : [...value, asset.id],
                        )
                      }
                    >
                      {asset.kind === "video" ? (
                        <video src={`/api/media/${asset.id}`} muted />
                      ) : (
                        <img src={`/api/media/${asset.id}`} alt="" />
                      )}
                      <span>{asset.originalName}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className={styles.modalEmpty}>
                  Nenhuma mídia encontrada. Envie um arquivo para continuar.
                </div>
              )}
              <div className={styles.modalActions}>
                <button
                  className={styles.secondary}
                  onClick={() => setModal("")}
                >
                  Cancelar
                </button>
                <button
                  className={styles.primary}
                  disabled={!selected.length}
                  onClick={() => addMedia()}
                >
                  Adicionar {selected.length || ""}
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
      {modal === "item" && editing !== null && items[editing] && (
        <ItemEditor
          item={items[editing]}
          kind={byId.get(items[editing].mediaId)?.kind ?? "image"}
          onChange={(next) => {
            setItems((value) =>
              value.map((item, index) => (index === editing ? next : item)),
            );
            change();
          }}
          onClose={() => {
            setModal("");
            setEditing(null);
          }}
        />
      )}
      {modal === "queue-setup" && (
        <QueueSetup
          value={queue}
          onSave={(value) => {
            setQueue({ ...value, enabled: true });
            change();
            setModal("");
          }}
          onClose={() => setModal("")}
        />
      )}
    </main>
  );
}

function ResourceRow({ icon, title, description, enabled, onOpen, onToggle }: { icon: string; title: string; description: string; enabled: boolean; onOpen: () => void; onToggle?: (enabled: boolean) => void }) {
  return <div className={`${styles.resourceRow} ${enabled ? styles.resourceEnabled : ""}`}>
    <button onClick={onOpen} aria-label={`Configurar ${title}`}><span className={styles.resourceIcon} aria-hidden="true">{icon}</span><span className={styles.resourceCopy}><strong>{title}</strong><span>{description}</span><small>{enabled ? "Ativo" : "Inativo"}</small></span></button>
    {onToggle ? <label className={styles.switch}><input aria-label={`${enabled ? "Desativar" : "Ativar"} ${title}`} type="checkbox" checked={enabled} onChange={(event) => onToggle(event.target.checked)} /><span /></label> : <button className={styles.chevron} aria-label={`Configurar ${title}`} onClick={onOpen}>›</button>}
  </div>;
}

function InlineItemEditor({ item, kind, onChange }: { item: Item; kind: Media["kind"]; onChange: (item: Item) => void }) {
  return <div className={styles.inlineForm}>
    {kind !== "video" && <label>Duração<div><input type="number" min={1} max={3600} value={item.durationSeconds ?? 10} onChange={(event) => onChange({ ...item, durationSeconds: Number(event.target.value) })} /><span>segundos</span></div></label>}
    <label>Enquadramento<select value={item.fitMode} onChange={(event) => onChange({ ...item, fitMode: event.target.value as Item["fitMode"] })}><option value="contain">Ajustar</option><option value="cover">Preencher</option></select></label>
    <label>Transição<select value={item.transition} onChange={(event) => onChange({ ...item, transition: event.target.value as Item["transition"] })}><option value="none">Sem transição</option><option value="fade">Fade</option></select></label>
    {item.transition !== "none" && <label>Velocidade<select value={item.transitionDurationMs} onChange={(event) => onChange({ ...item, transitionDurationMs: Number(event.target.value) })}><option value="300">Rápida</option><option value="500">Normal</option><option value="1000">Suave</option></select></label>}
  </div>;
}

function ElementPanel({ kind, elements, onChange }: { kind: ElementKind; elements: Element[]; onChange: (elements: Element[]) => void }) {
  const element = elements.find((entry) => entry.type === kind);
  const positions: ElementPosition[] = ["top-left", "top-center", "top-right", "middle-left", "center", "middle-right", "bottom-left", "bottom-center", "bottom-right"];
  const update = (patch: Partial<Element>) => element && onChange(elements.map((entry) => entry.id === element.id ? { ...entry, ...patch } : entry));
  if (!element) return <div className={styles.elementEmpty}><span className={styles.elementHeroIcon} aria-hidden="true">{elementIcon(kind)}</span><strong>{elementLabel(kind)} está inativo</strong><p>{elementDescription(kind)}.</p><button className={styles.primary} onClick={() => onChange([...elements, defaultElement(kind)])}>Ativar {elementLabel(kind)}</button></div>;
  return <div className={styles.elementPanel}>
    <div className={styles.elementStatus}><span aria-hidden="true">✓</span><div><strong>Ativo</strong><small>Visível na tela publicada</small></div></div>
    {!['clock', 'date'].includes(kind) && <label>{kind === "qr" ? "Link ou conteúdo" : "Conteúdo"}<input value={element.content ?? ""} onChange={(event) => update({ content: event.target.value })} /></label>}
    <fieldset className={styles.positionField} disabled={kind === "ticker"}><legend>Posição na tela</legend>{kind === "ticker" ? <div className={styles.spanChoice}>Faixa inferior completa</div> : <div className={styles.positionGrid}>{positions.map((position) => <button type="button" aria-label={position} aria-pressed={element.position === position} className={element.position === position ? styles.activePosition : ""} onClick={() => update({ position })} key={position} />)}</div>}</fieldset>
    <button className={styles.removeElement} onClick={() => onChange(elements.filter((entry) => entry.id !== element.id))}>Desativar e remover {elementLabel(kind)}</button>
  </div>;
}

function QueueExperience({
  queue,
  orientation,
  busy,
  manual,
  setManual,
  onAction,
  onSetup,
}: {
  queue: QueueConfig;
  orientation: Orientation;
  busy: boolean;
  manual: { ticket: string; name: string; location: string };
  setManual: (value: {
    ticket: string;
    name: string;
    location: string;
  }) => void;
  onAction: (body: Record<string, unknown>) => Promise<void>;
  onSetup: () => void;
}) {
  if (!queue.enabled)
    return (
      <section className={styles.queueWelcome}>
        <p className={styles.eyebrow}>Fila / Atendimento</p>
        <h1>Configure sua primeira chamada</h1>
        <p>
          Leva menos de um minuto. Depois, esta página se torna seu painel de
          atendimento.
        </p>
        <button className={styles.primary} onClick={onSetup}>
          Configurar fila
        </button>
      </section>
    );
  const current = queue.current,
    nameMode = ["name", "name_location"].includes(queue.mode),
    ticketMode = ["ticket", "ticket_counter", "full"].includes(queue.mode),
    terminal = current?.status === "completed" || current?.status === "no_show",
    currentHistoryIndex = current ? queue.history.findIndex((entry) => entry.id === current.id) : -1,
    hasPrevious = currentHistoryIndex >= 0 && queue.history.slice(currentHistoryIndex + 1).some((entry) => entry.id !== current?.id);
  return (
    <section className={styles.queueExperience}>
      <div className={styles.queueConsole}>
        <div className={styles.currentCall}>
          <span>Chamada atual</span>
          <strong>{current?.ticket || current?.name || "—"}</strong>
          {current?.ticket && current.name && <h2>{current.name}</h2>}
          <p>{current?.location || "Nenhuma chamada em andamento"}</p>
          <em>
            {current?.status === "in_service"
              ? "Em atendimento"
              : current?.status === "completed"
                ? "Finalizado"
                : current?.status === "no_show"
                  ? "Ausente"
                  : current
                    ? "Chamado"
                    : "Aguardando"}
          </em>
        </div>
        <div className={styles.queuePrimaryActions} aria-label="Controles de chamada">
          <button
            disabled={!hasPrevious || busy}
            onClick={() => void onAction({ action: "previous" })}
          >
            ← Anterior
          </button>
          <button
            className={styles.callNext}
            disabled={
              nameMode || busy || (queue.destinationRequired && !manual.location.trim())
            }
            title={nameMode ? "Use a chamada por nome abaixo" : undefined}
            onClick={() =>
              void onAction({ next: true, location: manual.location })
            }
          >
            Chamar próximo
          </button>
          <button
            disabled={!current || busy}
            onClick={() => void onAction({ action: "repeat" })}
          >
            Repetir
          </button>
        </div>
        <div className={styles.queueActions}>
          <button
            disabled={!current || busy || terminal}
            onClick={() => void onAction({ action: "in_service" })}
          >
            Em atendimento
          </button>
          <button
            disabled={!current || busy || terminal}
            onClick={() => void onAction({ action: "completed" })}
          >
            Finalizar
          </button>
          {queue.noShowEnabled && (
            <button
              disabled={!current || busy || terminal}
              onClick={() => void onAction({ action: "no_show" })}
            >
              Ausente
            </button>
          )}
        </div>
        <details className={styles.manualCall} open={nameMode || undefined}>
          <summary>{nameMode ? "Chamar por nome" : "Fazer chamada manual"}</summary>
          <div>
            {ticketMode && (
              <label>
                Senha
                <input
                  value={manual.ticket}
                  onChange={(event) =>
                    setManual({ ...manual, ticket: event.target.value })
                  }
                />
              </label>
            )}
            {(nameMode || queue.mode === "full") && (
              <label>
                Nome
                <input
                  value={manual.name}
                  onChange={(event) =>
                    setManual({ ...manual, name: event.target.value })
                  }
                />
              </label>
            )}
            {queue.destinationRequired && (
              <label>
                {queue.destinationLabel || "Destino"}
                <input
                  value={manual.location}
                  onChange={(event) =>
                    setManual({ ...manual, location: event.target.value })
                  }
                />
              </label>
            )}
            <button
              disabled={
                busy ||
                (ticketMode && !manual.ticket && queue.mode !== "full") ||
                (nameMode && !manual.name) ||
                (queue.mode === "full" && (!manual.ticket || !manual.name)) ||
                (queue.destinationRequired && !manual.location.trim())
              }
              onClick={() => void onAction(manual)}
            >
              Chamar
            </button>
          </div>
        </details>
      </div>
      <aside className={styles.queueSide}>
        <div
          className={`${styles.queueTv} ${orientation.includes("portrait") ? styles.portrait : ""}`}
        >
          <small>Visualização da tela</small>
          <strong>{current?.ticket || current?.name || "—"}</strong>
          <span>{current?.location || "Aguardando chamada"}</span>
        </div>
        <section>
          <div className={styles.sectionHead}>
            <h2>Em atendimento</h2>
          </div>
          {queue.history.filter((call) => call.status === "in_service")
            .length ? (
            queue.history
              .filter((call) => call.status === "in_service")
              .map((call) => (
                <p key={call.id}>
                  {call.ticket || call.name} <span>{call.location}</span>
                </p>
              ))
          ) : (
            <p className={styles.muted}>Nenhum atendimento em andamento.</p>
          )}
        </section>
        <section>
          <div className={styles.sectionHead}>
            <h2>Últimas chamadas</h2>
          </div>
          {queue.history.length ? (
            queue.history.slice(0, queue.historyLimit).map((call) => (
              <p key={call.id}>
                {call.ticket || call.name} <span>{call.location}</span>
              </p>
            ))
          ) : (
            <p className={styles.muted}>As chamadas aparecerão aqui.</p>
          )}
        </section>
      </aside>
    </section>
  );
}

function QueueConfiguration({ value, onChange }: { value: QueueConfig; onChange: (value: QueueConfig) => void }) {
  return (
    <div className={styles.queueConfiguration}>
      <div><p className={styles.eyebrow}>Estrutura da fila</p><h1>Como o atendimento funciona</h1><p>Estas opções definem as chamadas. A operação diária fica na guia Operação.</p></div>
      <div className={styles.configurationForm}>
        <label>Forma de chamada<select value={value.mode} onChange={(event) => onChange({ ...value, enabled: true, mode: event.target.value as QueueConfig["mode"] })}><option value="ticket">Senha numérica</option><option value="ticket_counter">Senha com prefixo</option><option value="name">Nome</option><option value="name_location">Nome e destino</option><option value="full">Nome e senha</option></select></label>
        {["ticket_counter", "full"].includes(value.mode) && <label>Prefixo<input maxLength={4} value={value.prefix} onChange={(event) => onChange({ ...value, enabled: true, prefix: event.target.value.toUpperCase() })} /></label>}
        <label>Nome do destino<input value={value.destinationLabel ?? ""} onChange={(event) => onChange({ ...value, enabled: true, destinationLabel: event.target.value })} /></label>
        <label>Duração do destaque<select value={value.overlaySeconds} onChange={(event) => onChange({ ...value, enabled: true, overlaySeconds: Number(event.target.value) })}><option value="4">4 segundos</option><option value="6">6 segundos</option><option value="10">10 segundos</option></select></label>
        <label>Histórico visível<select value={value.historyLimit} onChange={(event) => onChange({ ...value, enabled: true, historyLimit: Number(event.target.value) })}><option value="3">3 chamadas</option><option value="5">5 chamadas</option><option value="8">8 chamadas</option></select></label>
        <label className={styles.check}><input type="checkbox" checked={value.voiceEnabled} onChange={(event) => onChange({ ...value, enabled: true, voiceEnabled: event.target.checked })} /> Anunciar chamadas por voz</label>
        <label className={styles.check}><input type="checkbox" checked={value.noShowEnabled} onChange={(event) => onChange({ ...value, enabled: true, noShowEnabled: event.target.checked })} /> Permitir marcar como ausente</label>
      </div>
    </div>
  );
}

function NoticeExperience({
  notice,
  setNotice,
  orientation,
  media,
  onImage,
}: {
  notice: Notice;
  setNotice: (value: Notice) => void;
  orientation: Orientation;
  media: Map<string, Media>;
  onImage: () => void;
}) {
  return (
    <section className={styles.noticeExperience}>
      <NoticePreview notice={notice} orientation={orientation} media={media} />
      <form className={styles.noticeForm}>
        <p className={styles.eyebrow}>Composição do aviso</p>
        <div className={styles.compositions}>
          <button
            type="button"
            className={notice.template === "centered" ? styles.active : ""}
            onClick={() => setNotice({ ...notice, template: "centered" })}
          >
            Texto central
          </button>
          <button
            type="button"
            className={notice.template === "editorial" ? styles.active : ""}
            onClick={() => setNotice({ ...notice, template: "editorial" })}
          >
            Texto + imagem
          </button>
        </div>
        <label>
          Título
          <input
            maxLength={100}
            value={notice.title}
            onChange={(event) =>
              setNotice({ ...notice, title: event.target.value })
            }
          />
        </label>
        <label>
          Mensagem
          <textarea
            rows={6}
            maxLength={600}
            value={notice.message}
            onChange={(event) =>
              setNotice({ ...notice, message: event.target.value })
            }
          />
        </label>
        <label>
          QR Code opcional
          <input
            placeholder="URL ou texto"
            value={notice.qrValue ?? ""}
            onChange={(event) =>
              setNotice({ ...notice, qrValue: event.target.value })
            }
          />
        </label>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={notice.showDateTime}
            onChange={(event) =>
              setNotice({ ...notice, showDateTime: event.target.checked })
            }
          />{" "}
          Mostrar data e hora
        </label>
        <button type="button" className={styles.secondary} onClick={onImage}>
          {notice.imageMediaId ? "Trocar imagem" : "Adicionar imagem"}
        </button>
        {notice.imageMediaId && (
          <button
            type="button"
            className={styles.linkButton}
            onClick={() => setNotice({ ...notice, imageMediaId: undefined })}
          >
            Remover imagem
          </button>
        )}
      </form>
    </section>
  );
}

function ItemEditor({
  item,
  kind,
  onChange,
  onClose,
}: {
  item: Item;
  kind: Media["kind"];
  onChange: (item: Item) => void;
  onClose: () => void;
}) {
  return (
    <Modal title="Editar item" onClose={onClose}>
      <div className={styles.form}>
        {kind !== "video" && (
          <label>
            Duração em segundos
            <input
              type="number"
              min={1}
              max={3600}
              value={item.durationSeconds ?? 10}
              onChange={(event) =>
                onChange({
                  ...item,
                  durationSeconds: Number(event.target.value),
                })
              }
            />
          </label>
        )}
        <label>
          Encaixe
          <select
            value={item.fitMode}
            onChange={(event) =>
              onChange({
                ...item,
                fitMode: event.target.value as Item["fitMode"],
              })
            }
          >
            <option value="contain">Ajustar</option>
            <option value="cover">Preencher</option>
          </select>
        </label>
        <label>
          Transição
          <select
            value={item.transition}
            onChange={(event) =>
              onChange({
                ...item,
                transition: event.target.value as Item["transition"],
              })
            }
          >
            <option value="none">Sem transição</option>
            <option value="fade">Fade</option>
          </select>
        </label>
        {item.transition !== "none" && (
          <label>
            Velocidade
            <select
              value={item.transitionDurationMs}
              onChange={(event) =>
                onChange({
                  ...item,
                  transitionDurationMs: Number(event.target.value),
                })
              }
            >
              <option value="300">Rápida</option>
              <option value="500">Normal</option>
              <option value="1000">Suave</option>
            </select>
          </label>
        )}
        <div className={styles.modalActions}>
          <button type="button" className={styles.primary} onClick={onClose}>
            Concluir
          </button>
        </div>
      </div>
    </Modal>
  );
}

function QueueSetup({
  value,
  onSave,
  onClose,
}: {
  value: QueueConfig;
  onSave: (value: QueueConfig) => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState(1),
    [draft, setDraft] = useState(value);
  return (
    <Modal title="Configurar fila" onClose={onClose}>
      <div className={styles.steps}>Etapa {step} de 3</div>
      {step === 1 && (
        <>
          <h3>Como você chama seus clientes?</h3>
          <div className={styles.choiceList}>
            {[
              ["ticket", "Senha numérica", "001, 002, 003…"],
              ["ticket_counter", "Senha com prefixo", "A001, A002…"],
              ["name", "Nome", "João, Maria…"],
              ["full", "Nome + senha", "A023 · João"],
            ].map(([mode, title, help]) => (
              <button
                className={draft.mode === mode ? styles.activePurpose : ""}
                onClick={() =>
                  setDraft({ ...draft, mode: mode as QueueConfig["mode"] })
                }
                key={mode}
              >
                <strong>{title}</strong>
                <span>{help}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {step === 2 && (
        <>
          <h3>Para onde o cliente deve ir?</h3>
          <div className={styles.choiceList}>
            {[
              "Guichê",
              "Caixa",
              "Sala",
              "Mesa",
              "Consultório",
              "Não mostrar destino",
            ].map((label) => (
              <button
                className={
                  draft.destinationLabel === label ? styles.activePurpose : ""
                }
                onClick={() =>
                  setDraft({
                    ...draft,
                    destinationLabel: label,
                    destinationRequired: label !== "Não mostrar destino",
                  })
                }
                key={label}
              >
                {label}
              </button>
            ))}
          </div>
        </>
      )}
      {step === 3 && (
        <div className={styles.form}>
          {["ticket", "ticket_counter", "full"].includes(draft.mode) && (
            <label>
              Número inicial
              <input
                type="number"
                min={0}
                value={draft.sequence}
                onChange={(event) =>
                  setDraft({ ...draft, sequence: Number(event.target.value) })
                }
              />
            </label>
          )}
          {["ticket_counter", "full"].includes(draft.mode) && (
            <label>
              Prefixo
              <input
                maxLength={4}
                value={draft.prefix}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    prefix: event.target.value.toUpperCase(),
                  })
                }
              />
            </label>
          )}
          <label>
            Duração do destaque
            <select
              value={draft.overlaySeconds}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  overlaySeconds: Number(event.target.value),
                })
              }
            >
              <option value="4">4 segundos</option>
              <option value="6">6 segundos</option>
              <option value="10">10 segundos</option>
            </select>
          </label>
          <label>
            Últimas chamadas
            <select
              value={draft.historyLimit}
              onChange={(event) =>
                setDraft({ ...draft, historyLimit: Number(event.target.value) })
              }
            >
              <option value="3">3 chamadas</option>
              <option value="5">5 chamadas</option>
              <option value="8">8 chamadas</option>
            </select>
          </label>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={draft.voiceEnabled}
              onChange={(event) =>
                setDraft({ ...draft, voiceEnabled: event.target.checked })
              }
            />{" "}
            Anunciar chamadas por voz
          </label>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={draft.noShowEnabled}
              onChange={(event) =>
                setDraft({ ...draft, noShowEnabled: event.target.checked })
              }
            />{" "}
            Permitir marcar como ausente
          </label>
        </div>
      )}
      <div className={styles.modalActions}>
        {step > 1 && (
          <button
            className={styles.secondary}
            onClick={() => setStep((value) => value - 1)}
          >
            Voltar
          </button>
        )}
        <button
          className={styles.primary}
          onClick={() =>
            step < 3 ? setStep((value) => value + 1) : onSave(draft)
          }
        >
          {step < 3 ? "Continuar" : "Concluir configuração"}
        </button>
      </div>
    </Modal>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className={styles.backdrop}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          <button aria-label="Fechar" onClick={onClose}>
            ×
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
