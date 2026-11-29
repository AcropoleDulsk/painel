import AsyncStorage from "@react-native-async-storage/async-storage";
import QRCode from "react-native-qrcode-svg";
import * as Speech from "expo-speech";
import { StatusBar } from "expo-status-bar";
import * as NavigationBar from "expo-navigation-bar";
import { useKeepAwake } from "expo-keep-awake";
import { VideoView, useVideoPlayer } from "expo-video";
import {
  Component,
  type ErrorInfo,
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Animated,
  Alert,
  BackHandler,
  DeviceEventEmitter,
  Easing,
  Image,
  Linking,
  KeyboardAvoidingView,
  NativeModules,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import {
  applyOrientation,
  restoreInterfaceOrientation,
} from "./src/orientation";
import {
  loadActive,
  clearMediaCache,
  getMediaCacheSize,
  LocalItem,
  LocalPublication,
  activatePreparedPublication,
  prepareMetadataOnlyPublication,
  preparePublication,
} from "./src/cache";
import {
  AppRoute,
  backDestination,
  formatBytes,
} from "./src/tv-policy";
import { decideQueueEvent, QUEUE_DUCK_VOLUME, queueEventKey } from "./src/event-policy";
import { parseManifest } from "./src/protocol";
import {
  DiscoveredPanel,
  DiscoverySession,
  startDiscovery,
} from "./src/discovery";
import { errorMessage, performanceLog, syncLog, withTimeout } from "./src/diagnostics";
import { PollLoop, PollOutcome } from "./src/polling";
import { classifyCommunication } from "./src/connection-policy";
import { eventConnection, EventChannelPresence, PlayerEvent } from "./src/event-connection";
import { PublicationSyncCoordinator } from "./src/publication-sync-coordinator";
import { CoalescingRunner } from "./src/coalescing-runner";
import {
  BootState,
  decideBootState,
  parsePersistedConfig,
  PersistedConfig,
} from "./src/boot";
import { DOCS_URL, KORELY_URL } from "./src/branding";
import {
  ManualConnectionError,
  normalizeManualServerUrl,
  requestManualConnection,
} from "./src/manual-connection";
const CONFIG_KEY = "painel-digital:connection-v2",
  LEGACY_CONFIG_KEY = "painel-digital:connection-v1",
  PLAYER_KEY = "painel-digital:player-id",
  PENDING_DISCONNECT_KEY = "painel-digital:pending-disconnect-v1",
  CONTROL_SEQUENCE_KEY = "painel-digital:last-control-sequence-v1",
  REALTIME_WATCHDOG_MS = 60000,
  MAX_SYNC_RETRY_MS = 60000,
  REQUEST_TIMEOUT_MS = 15000;
type Config = PersistedConfig;
type Screen = AppRoute;
type PlayerState =
  | "UNPAIRED"
  | "DISCOVERING"
  | "PANEL_FOUND"
  | "NO_PANEL_FOUND"
  | "DISCOVERY_UNAVAILABLE"
  | "PAIRING"
  | "CONNECTED"
  | "WAITING_CONTENT"
  | "SYNCING"
  | "PLAYING"
  | "OFFLINE_WITH_CACHE"
  | "SERVER_UNREACHABLE"
  | "DISPLAY_NOT_FOUND"
  | "PLAYER_UNLINKED"
  | "PROTOCOL_ERROR"
  | "SYNC_ERROR";
type ApiError = { error?: { code?: string; message?: string } };
type StatusReport = {
  config: Config;
  status: "syncing" | "ready" | "error";
  revision: number | null;
  details?: {
    message?: string;
    cacheBytes?: number;
    playbackState?: "playing" | "paused";
    currentIndex?: number;
    controlSequence?: number;
  };
};
type Presence = { panel: DiscoveredPanel; token: string; code: string };
const PRODUCT_LOGO = require("./assets/product-logo.png"),
  KORELY_LOGO = require("./assets/korely.png");
const makeId = () =>
  `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
const authHeaders = (c: Config, p: string) => ({
  "X-Player-Id": p,
  "X-Binding-Token": c.bindingToken,
});
const openExternal = (url: string) => void Linking.openURL(url);
type PlayerSystemModule = {
  coldStartCheckpoint?: (label: string) => Promise<void> | void;
  exitApp?: () => void;
};
const getPlayerSystem = (): PlayerSystemModule | null => {
  if (Platform.OS !== "android") return null;
  try {
    return (NativeModules.PlayerSystem as PlayerSystemModule | undefined) ?? null;
  } catch (error) {
    console.warn("[PainelDigital][native] PlayerSystem indisponível.", error);
    return null;
  }
};
const markColdStart = (label: "T1_REACT_READY" | "T2_LOCAL_HYDRATED" | "T3_USEFUL_SCREEN" | "T4_PLAYBACK_RESUMED") => {
  try {
    const result = getPlayerSystem()?.coldStartCheckpoint?.(label);
    if (result && typeof result === "object" && "catch" in result)
      void result.catch(() => undefined);
  } catch (error) {
    console.warn("[PainelDigital][native] Checkpoint ignorado.", error);
  }
};
const VideoItem = memo(function VideoItem({
  item,
  onEnd,
  paused,
  ducked,
}: {
  item: LocalItem;
  onEnd: () => void;
  paused: boolean;
  ducked: boolean;
}) {
  const volume = useRef(1);
  const player = useVideoPlayer(item.localUri, (i) => {
    performanceLog("VIDEO_PLAYER_CREATE", { itemId: item.id, uri: item.localUri });
    i.loop = false;
    i.play();
  });
  useEffect(() => {
    performanceLog("VIDEO_MOUNT", { itemId: item.id });
    return () => {
      performanceLog("VIDEO_UNMOUNT", { itemId: item.id });
      performanceLog("VIDEO_PLAYER_RELEASE", { itemId: item.id });
    };
  }, [item.id]);
  useEffect(() => {
    paused ? player.pause() : player.play();
  }, [paused, player]);
  useEffect(() => {
    const target = ducked ? QUEUE_DUCK_VOLUME : 1;
    volume.current = target;
    player.volume = target;
  }, [ducked, player]);
  useEffect(() => {
    const s = player.addListener("playToEnd", onEnd);
    return () => s.remove();
  }, [onEnd, player]);
  return (
    <VideoView
      player={player}
      style={styles.media}
      contentFit={item.fitMode}
      nativeControls={false}
    />
  );
});
function WidgetView({
  widget,
  onDark = false,
}: {
  widget: LocalPublication["widgets"][number];
  onDark?: boolean;
}) {
  const [now, setNow] = useState(new Date());
  const viewport = useWindowDimensions();
  const clockSize = Math.max(
    22,
    Math.min(58, Math.min(viewport.width, viewport.height) * 0.09),
  );
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  if (widget.type === "clock")
    return (
      <Text
        style={[
          styles.widgetLarge,
          { fontSize: clockSize },
          onDark && styles.widgetOnDark,
        ]}
      >
        {now.toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: widget.config.format === "12h",
        })}
      </Text>
    );
  if (widget.type === "date")
    return (
      <Text style={[styles.widgetText, onDark && styles.widgetOnDark]}>
        {now.toLocaleDateString("pt-BR", {
          weekday: "long",
          day: "2-digit",
          month: "long",
        })}
      </Text>
    );
  if (widget.type === "qr" && widget.config.content)
    return (
      <View style={styles.qr}>
        <QRCode value={widget.config.content} size={120} />
      </View>
    );
  return (
    <Text
      style={[
        styles.widgetText,
        onDark && styles.widgetOnDark,
        widget.config.weight === "bold" && styles.widgetBold,
      ]}
    >
      {widget.config.content}
    </Text>
  );
}
const widgetPositionStyle = (
  position?: LocalPublication["widgets"][number]["config"]["position"],
) => {
  switch (position) {
    case "top-left":
      return styles.widgetTopLeft;
    case "top-center":
      return styles.widgetTopCenter;
    case "top-right":
      return styles.widgetTopRight;
    case "middle-left":
      return styles.widgetMiddleLeft;
    case "center":
      return styles.widgetCenter;
    case "middle-right":
      return styles.widgetMiddleRight;
    case "bottom-left":
      return styles.widgetBottomLeft;
    case "bottom-center":
      return styles.widgetBottomCenter;
    case "bottom-right":
      return styles.widgetBottomRight;
    case "bottom-span":
      return styles.widgetBottomSpan;
    default:
      return styles.widgetTopRight;
  }
};
function QueuePane({ publication, current }: { publication: LocalPublication; current: LocalPublication["queue"]["current"] }) {
  const q = publication.queue,
    c = current;
  return (
    <View style={styles.queuePane}>
      <Text style={styles.queueLabel}>CHAMADA ATUAL</Text>
      <Text style={styles.queueTicket}>{c?.ticket || c?.name || "—"}</Text>
      {c?.name && c.ticket && <Text style={styles.queueName}>{c.name}</Text>}
      <Text style={styles.queueLocation}>{c?.location || ""}</Text>
      <Text style={styles.queueLabel}>ÚLTIMAS CHAMADAS</Text>
      {q.history.slice(1, q.historyLimit).map((x) => (
        <Text style={styles.queueHistory} key={x.id}>
          {x.ticket || x.name} • {x.location}
        </Text>
      ))}
    </View>
  );
}
const Playback = memo(function Playback({
  publication,
  queueCurrent,
  onSettings,
  control,
  onControlApplied,
  onPlaybackState,
}: {
  publication: LocalPublication;
  queueCurrent: LocalPublication["queue"]["current"];
  onSettings: () => void;
  control: {
    sequence: number;
    command: "play" | "pause" | "next" | "previous" | "restart";
  } | null;
  onControlApplied: (sequence: number, playing: boolean, index: number) => void;
  onPlaybackState: (playing: boolean, index: number) => void;
}) {
  useKeepAwake();
  useEffect(() => markColdStart("T4_PLAYBACK_RESUMED"), []);
  const [index, setIndex] = useState(0),
    [paused, setPaused] = useState(false),
    [playbackEpoch, setPlaybackEpoch] = useState(0),
    [overlay, setOverlay] = useState(false),
    items = publication.playlist.items,
    progress = useRef(new Animated.Value(1)).current,
    overlayProgress = useRef(new Animated.Value(0)).current,
    lastCall = useRef<string | null>(queueEventKey(publication.queue.current)),
    eventHydrated = useRef(false),
    imageClock = useRef<{
      id: string;
      remaining: number;
      started: number;
    } | null>(null),
    layout = publication.layout.type;
  const renderCount = useRef(0);
  renderCount.current += 1;
  performanceLog("QUEUE_RENDER", {
    renderCount: renderCount.current,
    callKey: queueEventKey(queueCurrent),
    itemId: items[index]?.id ?? null,
  });
  const speechGeneration = useRef(0);
  useEffect(() => {
    if (!control) return;
    let nextIndex = index;
    if (control.command === "play") setPaused(false);
    if (control.command === "pause") setPaused(true);
    if (control.command === "next") {
      nextIndex = items.length ? (index + 1) % items.length : 0;
      setIndex(nextIndex);
      imageClock.current = null;
      setPlaybackEpoch((value) => value + 1);
    }
    if (control.command === "previous") {
      nextIndex = items.length ? (index - 1 + items.length) % items.length : 0;
      setIndex(nextIndex);
      imageClock.current = null;
      setPlaybackEpoch((value) => value + 1);
    }
    if (control.command === "restart") {
      nextIndex = 0;
      setIndex(0);
      imageClock.current = null;
      setPlaybackEpoch((value) => value + 1);
    }
    onControlApplied(
      control.sequence,
      control.command === "pause"
        ? false
        : control.command === "play"
          ? true
          : !paused,
      nextIndex,
    );
  }, [control?.sequence]);
  const advance = useCallback(
    () => setIndex((v) => (items.length ? (v + 1) % items.length : 0)),
    [items.length],
  );
  useEffect(() => {
    onPlaybackState(!paused, index);
  }, [index, onPlaybackState, paused, publication.revision]);
  useEffect(() => {
    const currentCall = queueCurrent;
    const decision = decideQueueEvent({
      hydrated: eventHydrated.current,
      activePurpose: publication.purpose,
      queueEnabled: publication.queue.enabled,
      current: currentCall,
      consumedKey: lastCall.current,
    });
    eventHydrated.current = true;
    lastCall.current = decision.consumedKey;
    if (currentCall && decision.announce) {
      setOverlay(true);
      overlayProgress.setValue(0);
      Animated.timing(overlayProgress, {
        toValue: 1,
        duration: 280,
        useNativeDriver: true,
      }).start();
      const c = currentCall;
      if (publication.queue.voiceEnabled) {
        const generation = ++speechGeneration.current;
        void Speech.stop().finally(() => {
          if (generation !== speechGeneration.current) return;
          Speech.speak(
            [
              c.ticket ? `Senha ${c.ticket}` : "",
              c.name,
              c.location ? `dirigir-se ao ${c.location}` : "",
            ]
              .filter(Boolean)
              .join(", "),
            {
              language: "pt-BR",
              onStart: () => performanceLog("TTS_START", { callKey: queueEventKey(c) }),
              onDone: () => {
                if (generation === speechGeneration.current)
                  performanceLog("TTS_END", { callKey: queueEventKey(c) });
              },
              onError: (error) => performanceLog("TTS_ERROR", { callKey: queueEventKey(c), error: errorMessage(error) }),
            },
          );
        });
      }
      const t = setTimeout(
        () =>
          Animated.timing(overlayProgress, {
            toValue: 0,
            duration: 240,
            useNativeDriver: true,
          }).start(({ finished }) => {
            if (finished) setOverlay(false);
          }),
        publication.queue.overlaySeconds * 1000,
      );
      return () => clearTimeout(t);
    }
  }, [overlayProgress, publication.purpose, publication.queue.enabled, publication.queue.overlaySeconds, publication.queue.voiceEnabled, queueCurrent]);
  useEffect(() => {
    syncLog("playback", "Reprodução ativa.", {
      revision: publication.revision,
      items: items.length,
    });
  }, [items.length, publication.revision]);
  const item = items[index];
  useEffect(() => {
    if (!item) return;
    progress.setValue(item.transition === "none" ? 1 : 0);
    if (item.transition !== "none")
      Animated.timing(progress, {
        toValue: 1,
        duration: item.transitionDurationMs,
        useNativeDriver: true,
        easing: Easing.out(Easing.cubic),
      }).start();
  }, [item, progress]);
  useEffect(() => {
    if (!item || item.type === "video") return;
    if (imageClock.current?.id !== item.id)
      imageClock.current = {
        id: item.id,
        remaining: (item.durationSeconds ?? 10) * 1000,
        started: 0,
      };
    if (paused) return;
    const clock = imageClock.current;
    clock.started = Date.now();
    const timer = setTimeout(() => {
      clock.remaining = 0;
      advance();
    }, clock.remaining);
    return () => {
      clearTimeout(timer);
      if (clock.remaining > 0)
        clock.remaining = Math.max(
          0,
          clock.remaining - (Date.now() - clock.started),
        );
    };
  }, [advance, item, paused, playbackEpoch]);
  const transform =
      item?.transition === "slide-left"
        ? [
            {
              translateX: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [120, 0],
              }),
            },
          ]
        : item?.transition === "slide-right"
          ? [
              {
                translateX: progress.interpolate({
                  inputRange: [0, 1],
                  outputRange: [-120, 0],
                }),
              },
            ]
          : undefined,
    opacity = item?.transition === "fade" ? progress : 1,
    aux = publication.widgets.filter(
      (w) =>
        w.region ===
        (layout === "bottom_bar"
          ? "bottom"
          : layout === "split"
            ? "secondary"
            : "sidebar"),
    );
  const portrait = publication.orientation.includes("portrait");
  const identityLogo = publication.identity?.logo;
  if (publication.purpose === "notice")
    return (
      <Pressable
        focusable={false}
        style={[
          styles.noticeScreen,
          portrait && styles.noticeScreenPortrait,
          publication.notice.template === "editorial" &&
            !portrait &&
            styles.noticeEditorial,
        ]}
        delayLongPress={1800}
        onLongPress={onSettings}
      >
        <StatusBar hidden />
        {publication.notice.image && (
          <Image
            source={{ uri: publication.notice.image.localUri }}
            style={styles.noticeImage}
            resizeMode="contain"
          />
        )}
        <View style={styles.noticeBody}>
          <Text style={styles.noticeMark}>AVISO</Text>
          <Text
            style={[styles.noticeTitle, portrait && styles.noticeTitlePortrait]}
          >
            {publication.notice.title}
          </Text>
          <Text
            style={[
              styles.noticeMessage,
              portrait && styles.noticeMessagePortrait,
            ]}
          >
            {publication.notice.message}
          </Text>
          {!!publication.notice.qrValue && (
            <View style={styles.noticeQr}>
              <QRCode
                value={publication.notice.qrValue}
                size={portrait ? 120 : 160}
              />
            </View>
          )}
          {publication.notice.showDateTime && (
            <Text style={styles.noticeDate}>
              {new Date().toLocaleString("pt-BR")}
            </Text>
          )}
        </View>
        {identityLogo && (
          <Image source={{ uri: identityLogo.localUri }} style={styles.identityLogo} resizeMode="contain" />
        )}
      </Pressable>
    );
  return (
    <Pressable
      focusable={false}
      style={[
        styles.player,
        !publication.orientation.includes("portrait") &&
          (layout === "sidebar" ||
            layout === "queue" ||
            layout === "split" ||
            layout === "notice") &&
          styles.rowLayout,
        (publication.orientation.includes("portrait") ||
          layout === "bottom_bar") &&
          styles.columnLayout,
      ]}
      delayLongPress={1800}
      onLongPress={onSettings}
    >
      <StatusBar hidden />
      <View style={styles.mainMedia}>
        {item ? (
          <Animated.View style={[styles.fill, { opacity, transform }]}>
            {item.type === "video" ? (
              <VideoItem
                key={`${item.id}:${playbackEpoch}`}
                item={item}
                paused={paused}
                ducked={overlay}
                onEnd={advance}
              />
            ) : (
              <Image
                source={{ uri: item.localUri }}
                style={styles.imageMedia}
                resizeMode={item.fitMode}
              />
            )}
          </Animated.View>
        ) : (
          <Text style={styles.playerMessage}>Publicação sem itens.</Text>
        )}
        {publication.widgets
          .filter((w) => w.region === "main" || w.region === "overlay")
          .map((w) => (
            <View
              style={
                w.region === "overlay"
                  ? [
                      styles.overlayWidget,
                      widgetPositionStyle(w.config.position),
                    ]
                  : undefined
              }
              key={w.id}
            >
              <WidgetView widget={w} onDark={w.region === "overlay"} />
            </View>
          ))}
      </View>
      {layout !== "fullscreen" && (
        <View style={styles.auxPane}>
          {layout === "queue" ? (
            <QueuePane publication={publication} current={queueCurrent} />
          ) : (
            aux.map((w) => <WidgetView key={w.id} widget={w} />)
          )}
        </View>
      )}
      {overlay && queueCurrent && (
        <Animated.View
          style={[styles.callOverlay, portrait && styles.callOverlayPortrait, { opacity: overlayProgress }]}
        >
          <Text style={styles.callMark}>ATENDIMENTO</Text>
          <Text
            style={[styles.callTicket, portrait && styles.callTicketPortrait]}
          >
            {queueCurrent.ticket || queueCurrent.name}
          </Text>
          {queueCurrent.name &&
            queueCurrent.ticket && (
              <Text style={styles.callName}>
                {queueCurrent.name}
              </Text>
            )}
          <Text
            style={[
              styles.callLocation,
              portrait && styles.callLocationPortrait,
            ]}
          >
            {queueCurrent.location
              ? `Dirija-se ao ${queueCurrent.location}`
              : ""}
          </Text>
        </Animated.View>
      )}
      {identityLogo && (
        <Image source={{ uri: identityLogo.localUri }} style={styles.identityLogo} resizeMode="contain" />
      )}
    </Pressable>
  );
});
function PlayerApp() {
  const viewport = useWindowDimensions();
  const [bootState, setBootState] = useState<BootState>("loading"),
    [screen, setScreen] = useState<Screen>("welcome"),
    [config, setConfig] = useState<Config | null>(null),
    [active, setActive] = useState<LocalPublication | null>(null),
    [panels, setPanels] = useState<DiscoveredPanel[]>([]),
    [message, setMessage] = useState(""),
    [serverInput, setServerInput] = useState(""),
    [displayInput, setDisplayInput] = useState(""),
    [serverFocused, setServerFocused] = useState(false),
    [displayFocused, setDisplayFocused] = useState(false),
    [pairCode, setPairCode] = useState(""),
    [syncLabel, setSyncLabel] = useState(""),
    [syncing, setSyncing] = useState(false),
    [state, setState] = useState<PlayerState>("UNPAIRED"),
    [lastAttempt, setLastAttempt] = useState<string | null>(null),
    [lastSync, setLastSync] = useState<string | null>(null),
    [lastError, setLastError] = useState(""),
    [cacheBytes, setCacheBytes] = useState(0),
    [replaceAvailable, setReplaceAvailable] = useState(false),
    [realtimePresence, setRealtimePresence] = useState<EventChannelPresence>("DEGRADED"),
    [remoteControl, setRemoteControl] = useState<{
      sequence: number;
      command: "play" | "pause" | "next" | "previous" | "restart";
    } | null>(null),
    [operationalCall, setOperationalCall] = useState<LocalPublication["queue"]["current"] | undefined>(undefined);
  const discovery = useRef<DiscoverySession | null>(null),
    playerId = useRef(""),
    activeRef = useRef<LocalPublication | null>(null),
    latestRequestedRevision = useRef(0),
    publicationSyncCoordinator = useRef(new PublicationSyncCoordinator()).current,
    statusRunnerRef = useRef<CoalescingRunner<StatusReport> | null>(null),
    configRef = useRef<Config | null>(null),
    presenceRef = useRef(new Map<string, Presence>()),
    discoveryTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    panelFound = useRef(false),
    aboutReturnRef = useRef<"welcome" | "configuration">("welcome"),
    lastHandledBackAt = useRef(0),
    lastControlSequence = useRef(0);
  const usefulScreenMarked = useRef(false);
  useEffect(() => markColdStart("T1_REACT_READY"), []);
  useEffect(() => {
    if (bootState !== "loading" && !usefulScreenMarked.current) {
      usefulScreenMarked.current = true;
      markColdStart("T3_USEFUL_SCREEN");
    }
  }, [bootState]);
  const installConfig = useCallback(async (next: Config) => {
    const previous = configRef.current;
    await AsyncStorage.setItem(CONFIG_KEY, JSON.stringify(next));
    await AsyncStorage.removeItem(LEGACY_CONFIG_KEY);
    await AsyncStorage.setItem(
      CONTROL_SEQUENCE_KEY,
      JSON.stringify({
        displayId: next.displayId,
        bindingToken: next.bindingToken,
        sequence: 0,
      }),
    );
    lastControlSequence.current = 0;
    latestRequestedRevision.current = 0;
    configRef.current = next;
    setConfig(next);
    if (activeRef.current?.displayId !== next.displayId) {
      activeRef.current = null;
      setActive(null);
      setCacheBytes(0);
    }
    setServerInput(next.serverUrl);
    setDisplayInput(next.displayId);
    setScreen("player");
    setState("CONNECTED");
    setBootState("configured-without-publication");
    setMessage("");
    if (previous && previous.bindingToken !== next.bindingToken) {
      try {
        const response = await withTimeout(
          "Desconexão anterior",
          REQUEST_TIMEOUT_MS,
          (signal) =>
            fetch(`${previous.serverUrl}/api/player/v1/disconnect`, {
              method: "POST",
              signal,
              headers: {
                "Content-Type": "application/json",
                ...authHeaders(previous, playerId.current),
              },
              body: JSON.stringify({ displayId: previous.displayId }),
            }),
        );
        if (!response.ok && response.status !== 403 && response.status !== 404)
          throw new Error();
      } catch {
        await AsyncStorage.setItem(
          PENDING_DISCONNECT_KEY,
          JSON.stringify(previous),
        );
      }
    }
  }, []);
  const flushPending = useCallback(async () => {
    const raw = await AsyncStorage.getItem(PENDING_DISCONNECT_KEY);
    if (!raw) return;
    try {
      const pending = JSON.parse(raw) as Config;
      await withTimeout("Desconexão pendente", REQUEST_TIMEOUT_MS, (signal) =>
        fetch(`${pending.serverUrl}/api/player/v1/disconnect`, {
          method: "POST",
          signal,
          headers: {
            "Content-Type": "application/json",
            ...authHeaders(pending, playerId.current),
          },
          body: JSON.stringify({ displayId: pending.displayId }),
        }),
      );
      await AsyncStorage.removeItem(PENDING_DISCONNECT_KEY);
    } catch {
      /* retry on the next connection attempt */
    }
  }, []);
  useEffect(() => {
    let mounted = true;
    const bootstrap = async () => {
      try {
        const [publication, saved, legacy, savedPlayer] = await Promise.all([
          loadActive().catch((error) => {
            syncLog("error", "Cache ignorado durante o boot.", { error: errorMessage(error) });
            return null;
          }),
          AsyncStorage.getItem(CONFIG_KEY),
          AsyncStorage.getItem(LEGACY_CONFIG_KEY),
          AsyncStorage.getItem(PLAYER_KEY),
        ]);
        if (!mounted) return;
        playerId.current = savedPlayer || makeId();
        if (!savedPlayer)
          await AsyncStorage.setItem(PLAYER_KEY, playerId.current);
        if (saved) {
          const parsed = parsePersistedConfig(saved);
          const matchingPublication =
            publication?.displayId === parsed.displayId ? publication : null;
          activeRef.current = matchingPublication;
          latestRequestedRevision.current = matchingPublication?.revision ?? 0;
          setActive(matchingPublication);
          if (matchingPublication) {
            try { setCacheBytes(getMediaCacheSize()); }
            catch (error) {
              syncLog("error", "Tamanho do cache ignorado durante o boot.", { error: errorMessage(error) });
            }
          }
          const savedControl = await AsyncStorage.getItem(CONTROL_SEQUENCE_KEY);
          if (savedControl) {
            const control = JSON.parse(savedControl) as {
              displayId?: string;
              bindingToken?: string;
              sequence?: number;
            };
            if (
              control.displayId === parsed.displayId &&
              control.bindingToken === parsed.bindingToken &&
              Number.isInteger(control.sequence)
            )
              lastControlSequence.current = control.sequence ?? 0;
          }
          configRef.current = parsed;
          setConfig(parsed);
          setServerInput(parsed.serverUrl);
          setDisplayInput(parsed.displayId);
          setScreen("player");
          setState(matchingPublication ? "PLAYING" : "CONNECTED");
          setBootState(decideBootState(parsed, publication?.displayId ?? null));
        } else if (legacy) {
          // Android Auto Backup can restore AsyncStorage after an uninstall.
          // A v1 record has no binding token and must never select a route.
          await AsyncStorage.removeItem(LEGACY_CONFIG_KEY);
          setScreen("welcome");
          setBootState("unconfigured");
        } else setBootState("unconfigured");
        markColdStart("T2_LOCAL_HYDRATED");
        void flushPending().catch((error) =>
          syncLog("error", "Desconexão pendente adiada.", { error: errorMessage(error) }),
        );
      } catch (e) {
        if (!mounted) return;
        syncLog("error", "Falha na inicialização.", { error: errorMessage(e) });
        configRef.current = null;
        activeRef.current = null;
        setConfig(null);
        setActive(null);
        setScreen("welcome");
        setState("UNPAIRED");
        setMessage("Não foi possível carregar a configuração local.");
        setBootState("unconfigured");
        markColdStart("T2_LOCAL_HYDRATED");
      }
    };
    void bootstrap();
    return () => { mounted = false; };
  }, [flushPending]);
  useEffect(() => {
    if (Platform.OS === "android" && screen === "player") {
      void NavigationBar.setVisibilityAsync("hidden").catch(() => undefined);
      void NavigationBar.setBehaviorAsync("overlay-swipe").catch(
        () => undefined,
      );
    } else if (Platform.OS === "android")
      void NavigationBar.setVisibilityAsync("visible").catch(() => undefined);
  }, [screen]);
  const handleSemantic = useCallback(async (code: string) => {
    if (code !== "DISPLAY_NOT_FOUND" && code !== "PLAYER_UNLINKED")
      return false;
    await AsyncStorage.removeItem(CONFIG_KEY);
    configRef.current = null;
    setConfig(null);
    setActive(null);
    activeRef.current = null;
    setSyncLabel("");
    setSyncing(false);
    setBootState("invalid-binding");
    if (code === "DISPLAY_NOT_FOUND") {
      setState("DISPLAY_NOT_FOUND");
      setScreen("removed");
    } else {
      setState("PLAYER_UNLINKED");
      setScreen("disconnected");
    }
    return true;
  }, []);
  const report = useCallback(
    async (
      c: Config,
      status: "syncing" | "ready" | "error",
      revision: number | null,
      details?: {
        message?: string;
        cacheBytes?: number;
        playbackState?: "playing" | "paused";
        currentIndex?: number;
        controlSequence?: number;
      },
    ) => {
      if (!statusRunnerRef.current)
        statusRunnerRef.current = new CoalescingRunner<StatusReport>(async (request) => {
          const { config: nextConfig, status: nextStatus, revision: nextRevision, details: nextDetails } = request;
          try {
            const r = await withTimeout(
              "Envio de status",
              REQUEST_TIMEOUT_MS,
              (signal) =>
                fetch(`${nextConfig.serverUrl}/api/player/v1/status`, {
                  method: "POST",
                  signal,
                  headers: {
                    "Content-Type": "application/json",
                    ...authHeaders(nextConfig, playerId.current),
                  },
                  body: JSON.stringify({
                    displayId: nextConfig.displayId,
                    playerId: playerId.current,
                    revision: nextRevision,
                    state: nextStatus,
                    ...nextDetails,
                  }),
                }),
            );
            if (r.status === 403 || r.status === 404) {
              const body = (await r.json()) as ApiError;
              await handleSemantic(body.error?.code ?? "");
            }
          } catch (e) {
            syncLog("error", "Envio de status ignorado.", { error: errorMessage(e) });
          }
        });
      await statusRunnerRef.current.run({ config: c, status, revision, details });
    },
    [handleSemantic],
  );
  const sync = useCallback(
    (c: Config): Promise<PollOutcome> => {
      const operation = (async (): Promise<PollOutcome> => {
      const startedAt = Date.now();
      performanceLog("MANIFEST_SYNC_START", { displayId: c.displayId });
      const cached = activeRef.current;
      let serverResponded = false;
      syncLog("revision", "Iniciando ciclo de sincronização.", {
        displayId: c.displayId,
        cachedRevision: cached?.revision ?? null,
      });
      if (!cached) setLastAttempt(new Date().toISOString());
      if (!cached) {
        setSyncing(true);
        setSyncLabel("Consultando publicação…");
      }
      try {
        if (cached) {
          const revisionUrl = `${c.serverUrl}/api/player/v1/displays/${encodeURIComponent(c.displayId)}/revision`;
          const revisionResponse = await withTimeout(
            "Consulta de revisão",
            5000,
            (signal) =>
              fetch(revisionUrl, {
                cache: "no-store",
                signal,
                headers: authHeaders(c, playerId.current),
              }),
          );
          serverResponded = true;
          if (revisionResponse.ok) {
            const revisionBody = (await revisionResponse.json()) as {
              revision: number | null;
              mediaRevision?: number;
            };
            if (revisionBody.revision === cached.revision) {
              syncLog("revision", "Revisão local já está atualizada.", {
                revision: cached.revision,
                elapsedMs: Date.now() - startedAt,
              });
              setState("PLAYING");
              return "success";
            }
            syncLog("revision", "Nova revisão detectada.", {
              localRevision: cached.revision,
              remoteRevision: revisionBody.revision,
              elapsedMs: Date.now() - startedAt,
            });
            if (revisionBody.revision !== null)
              latestRequestedRevision.current = Math.max(latestRequestedRevision.current, revisionBody.revision);
            if (revisionBody.revision === null) {
              setState("PLAYING");
              setLastError("");
              return "content-unavailable";
            }
          } else if (revisionResponse.status === 403 || revisionResponse.status === 404) {
            const api = (await revisionResponse.json()) as ApiError;
            if (await handleSemantic(api.error?.code ?? "")) return "success";
          }
        }
        const url = `${c.serverUrl}/api/player/v1/displays/${encodeURIComponent(c.displayId)}/manifest`;
        if (!cached) setState("SYNCING");
        const r = await withTimeout(
          "Consulta do manifesto",
          REQUEST_TIMEOUT_MS,
          (signal) =>
            fetch(url, {
              cache: "no-store",
              signal,
              headers: authHeaders(c, playerId.current),
            }),
        );
        serverResponded = true;
        const body = (await withTimeout(
          "Leitura do manifesto",
          REQUEST_TIMEOUT_MS,
          async () => r.json(),
        )) as unknown;
        if (!r.ok) {
          const api = body as ApiError;
          const communication = classifyCommunication({ status: r.status, code: api.error?.code });
          if (communication === "SEMANTIC_UNLINK") {
            await handleSemantic(api.error?.code ?? "");
            return "success";
          }
          if (communication === "CONTENT_UNAVAILABLE") {
            setState(cached ? "PLAYING" : "WAITING_CONTENT");
            setBootState("configured-without-publication");
            setMessage("Aguardando conteúdo do painel.");
            setLastError("");
            await report(c, "ready", cached?.revision ?? null);
            syncLog("manifest-http", "Tela conectada sem publicação.", {
              elapsedMs: Date.now() - startedAt,
            });
            return "content-unavailable";
          }
          throw new Error(
            api.error?.message ?? `Servidor respondeu HTTP ${r.status}.`,
          );
        }
        const manifest = parseManifest(body);
        if (manifest.displayId !== c.displayId)
          throw new Error("O servidor respondeu com outro display.");
        if (
          cached?.displayId === manifest.displayId &&
          cached.revision > manifest.revision
        )
          throw new Error("O servidor retornou uma revisão anterior à ativa.");
        if (
          cached?.revision !== manifest.revision ||
          cached.displayId !== manifest.displayId
        ) {
          const metadataOnly = !!cached && manifest.mediaRevision !== undefined &&
            cached.mediaRevision === manifest.mediaRevision;
          if (!cached) {
            setSyncLabel("Sincronizando atualização…");
            await report(c, "syncing", null);
          }
          const result = metadataOnly
            ? prepareMetadataOnlyPublication(manifest, cached)
            : await preparePublication(
                manifest,
                c.serverUrl,
                cached,
                cached ? undefined : (done, total) => setSyncLabel(`Baixando conteúdo ${done}/${total}…`),
              );
          const currentConfig = configRef.current;
          if (!currentConfig || currentConfig.serverUrl !== c.serverUrl || currentConfig.displayId !== c.displayId || currentConfig.bindingToken !== c.bindingToken) {
            syncLog("activation", "Publicação preparada pertence a uma associação anterior; promoção ignorada.", {
              preparedRevision: result.publication.revision,
              displayId: c.displayId,
            });
            return "success";
          }
          if (latestRequestedRevision.current > result.publication.revision) {
            syncLog("activation", "Publicação preparada foi superada; promoção ignorada.", {
              preparedRevision: result.publication.revision,
              requestedRevision: latestRequestedRevision.current,
            });
            return "success";
          }
          await activatePreparedPublication(result);
          activeRef.current = result.publication;
          setActive(result.publication);
          setBootState("configured-with-cache");
          setCacheBytes(result.cacheBytes);
          await report(c, "ready", result.publication.revision, {
            cacheBytes: result.cacheBytes,
          });
        } else
          await report(c, "ready", cached.revision, {
            cacheBytes: cached.playlist.items.reduce(
              (n, i) => n + i.media.size,
              (cached.notice.image?.size ?? 0) + (cached.identity?.logo?.size ?? 0),
            ),
          });
        setLastSync(new Date().toISOString());
        setLastError("");
        setMessage("");
        setState("PLAYING");
        syncLog("activation", "Publicação ativada no Player.", {
          revision: activeRef.current?.revision ?? null,
          elapsedMs: Date.now() - startedAt,
        });
        return "success";
      } catch (e) {
        const text = errorMessage(e);
        setLastError(text);
        syncLog("error", "Sincronização falhou.", {
          error: text,
          cacheAvailable: !!cached,
        });
        if (cached) {
          // The active publication and operational UI are intentionally
          // untouched. Failed or stalled preparation is invisible to playback.
        } else {
          setState(
            text.includes("Protocolo") || text.includes("manifesto")
              ? "PROTOCOL_ERROR"
              : "SERVER_UNREACHABLE",
          );
          setMessage(text);
        }
        return serverResponded ? "success" : "network-error";
      } finally {
        performanceLog("MANIFEST_SYNC_END", { displayId: c.displayId, elapsedMs: Date.now() - startedAt });
        if (!cached) {
          setSyncLabel("");
          setSyncing(false);
        }
      }
      })();
      return operation;
    },
    [handleSemantic, report],
  );
  useEffect(() => {
    eventConnection.updateHandlers({
      onPresence: setRealtimePresence,
      onSemanticError: async (code) => { await handleSemantic(code); },
      onConnectionRestored: () => {
        if (!config) return;
        const association = `${config.serverUrl}|${config.displayId}|${playerId.current}|${config.bindingToken}`;
        const revision = Math.max(latestRequestedRevision.current, (activeRef.current?.revision ?? 0) + 1);
        publicationSyncCoordinator.signal(association, revision, () => sync(config));
      },
      onEvent: async (command: PlayerEvent) => {
        if (command.type === "PUBLICATION_CHANGED") {
          if (!config || activeRef.current?.revision === command.payload.revision) return;
          if (typeof command.payload.revision === "number")
            latestRequestedRevision.current = Math.max(latestRequestedRevision.current, command.payload.revision);
          const association = `${config.serverUrl}|${config.displayId}|${playerId.current}|${config.bindingToken}`;
          // The protocol's existing "executed" ACK means the notification was
          // accepted. Completion is recovered from the latest server revision.
          const revision = typeof command.payload.revision === "number"
            ? command.payload.revision
            : Math.max(latestRequestedRevision.current, (activeRef.current?.revision ?? 0) + 1);
          publicationSyncCoordinator.signal(association, revision, () => sync(config));
          return;
        }
        const playback = { PLAY: "play", PAUSE: "pause", NEXT: "next", PREVIOUS: "previous", RESTART: "restart" } as const;
        if (command.type in playback) {
          const sequence = typeof command.payload.sequence === "number" ? command.payload.sequence : Date.now();
          setRemoteControl({ sequence, command: playback[command.type as keyof typeof playback] });
          return;
        }
        if ((command.type === "QUEUE_CALL" || command.type === "QUEUE_REPEAT") && command.payload.call && activeRef.current) {
          setOperationalCall(command.payload.call as LocalPublication["queue"]["current"]);
        }
      },
    });
  }, [config, handleSemantic, publicationSyncCoordinator, sync]);
  useEffect(() => {
    if (!config || !playerId.current) {
      eventConnection.disconnect("App:association-missing-or-unlinked");
      return;
    }
    eventConnection.configure({
      serverUrl: config.serverUrl,
      displayId: config.displayId,
      playerId: playerId.current,
      bindingToken: config.bindingToken,
    });
  }, [config?.serverUrl, config?.displayId, config?.bindingToken]);
  useEffect(
    () => () => eventConnection.disconnect("App:component-unmount"),
    [],
  );
  useEffect(() => {
    if (!config) return;
    const loop = new PollLoop({
      intervalMs: REALTIME_WATCHDOG_MS,
      maxBackoffMs: MAX_SYNC_RETRY_MS,
      task: () => {
        if (!activeRef.current) return sync(config);
        const association = `${config.serverUrl}|${config.displayId}|${playerId.current}|${config.bindingToken}`;
        const revision = Math.max(latestRequestedRevision.current, activeRef.current.revision + 1);
        publicationSyncCoordinator.signal(association, revision, () => sync(config));
        return Promise.resolve("success");
      },
    });
    loop.start();
    return () => loop.stop();
  }, [config, sync]);
  async function announce(panel: DiscoveredPanel) {
    try {
      const r = await withTimeout(
        "Registro de presença",
        REQUEST_TIMEOUT_MS,
        (signal) =>
          fetch(`${panel.baseUrl}/api/pairing/request`, {
            method: "POST",
            signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              playerId: playerId.current,
              playerName: "Novo dispositivo",
              platform:
                Platform.OS === "android" ? "Android / Player" : "Player",
              protocolVersion: 1,
            }),
          }),
      );
      if (!r.ok) throw new Error();
      const data = (await r.json()) as { token: string; code: string };
      const presence = { panel, token: data.token, code: data.code };
      presenceRef.current.set(panel.baseUrl, presence);
      return presence;
    } catch {
      return null;
    }
  }
  async function beginDiscovery() {
    await flushPending();
    if (discoveryTimer.current) clearTimeout(discoveryTimer.current);
    await discovery.current?.stop().catch(() => undefined);
    presenceRef.current.clear();
    panelFound.current = false;
    setScreen("find");
    setState("DISCOVERING");
    setPanels([]);
    setMessage("");
    const fail = () => {
      if (panelFound.current) return;
      if (discoveryTimer.current) clearTimeout(discoveryTimer.current);
      setState("NO_PANEL_FOUND");
      setMessage(
        "Verifique se o painel está aberto e se os dispositivos estão na mesma rede.",
      );
    };
    try {
      discovery.current = await startDiscovery((panel) => {
        panelFound.current = true;
        if (discoveryTimer.current) clearTimeout(discoveryTimer.current);
        setState("PANEL_FOUND");
        setPanels([panel]);
        void announce(panel);
      }, fail);
      discoveryTimer.current = setTimeout(() => {
        if (!panelFound.current) {
          void discovery.current?.stop().catch(() => undefined);
          fail();
        }
      }, 12000);
    } catch (e) {
      syncLog("error", "Descoberta indisponível.", { error: errorMessage(e) });
      setState("DISCOVERY_UNAVAILABLE");
      setMessage(
        "Verifique se o painel está aberto e se os dispositivos estão na mesma rede.",
      );
    }
  }
  async function cancelDiscovery() {
    if (discoveryTimer.current) clearTimeout(discoveryTimer.current);
    await discovery.current?.stop().catch(() => undefined);
    setScreen("welcome");
    setState("UNPAIRED");
    setPanels([]);
    setMessage("");
  }
  async function beginPairing(panel: DiscoveredPanel) {
    await discovery.current?.stop().catch(() => undefined);
    setScreen("pairing");
    setState("PAIRING");
    setMessage("Solicitando conexão…");
    const presence =
      presenceRef.current.get(panel.baseUrl) ?? (await announce(panel));
    if (presence) {
      setPairCode(presence.code);
      setMessage("Digite este código no painel.");
    } else setMessage("Não foi possível iniciar o pareamento.");
  }
  useEffect(() => {
    if (screen !== "find" && screen !== "pairing") return;
    const poll = async () => {
      for (const presence of presenceRef.current.values()) {
        try {
          const r = await fetch(
            `${presence.panel.baseUrl}/api/pairing/status/${presence.token}`,
            { cache: "no-store" },
          );
          if (!r.ok) continue;
          const data = (await r.json()) as {
            status: string;
            displayId: string | null;
            displayName: string | null;
            bindingToken: string | null;
          };
          if (
            data.status === "claimed" &&
            data.displayId &&
            data.bindingToken
          ) {
            await installConfig({
              serverUrl: presence.panel.baseUrl,
              displayId: data.displayId,
              displayName: data.displayName ?? "Tela",
              bindingToken: data.bindingToken,
              mode: "official",
            });
            return;
          }
        } catch {
          /* presence is best effort while discovery remains active */
        }
      }
    };
    void poll();
    const statusTimer = setInterval(() => void poll(), 2000),
      heartbeatTimer = setInterval(() => {
        for (const presence of presenceRef.current.values())
          void announce(presence.panel);
      }, 10000);
    return () => {
      clearInterval(statusTimer);
      clearInterval(heartbeatTimer);
    };
  }, [installConfig, screen]);
  async function connectManual(replace = false) {
    const serverUrl = normalizeManualServerUrl(serverInput),
      displayId = displayInput.trim();
    if (!serverUrl) {
      setMessage("Informe um IP, domínio ou URL HTTP/HTTPS válida.");
      return;
    }
    if (!displayId) {
      setMessage("Informe um ID de tela válido.");
      return;
    }
    setServerInput(serverUrl);
    setMessage("Validando conexão…");
    setReplaceAvailable(false);
    try {
      await flushPending();
      const data = await withTimeout(
        "Conexão manual",
        REQUEST_TIMEOUT_MS,
        (signal) =>
          requestManualConnection({
            serverUrl,
            displayId,
            playerId: playerId.current,
            replace,
            signal,
          }),
      );
      await installConfig({
        serverUrl,
        displayId: data.displayId ?? displayId,
        displayName: data.displayName ?? "Tela",
        bindingToken: data.bindingToken,
        mode: "custom",
      });
    } catch (e) {
      if (e instanceof ManualConnectionError) {
        if (e.code === "DISPLAY_OCCUPIED") setReplaceAvailable(true);
        setMessage(e.message);
      } else {
        setMessage(
          "Não foi possível acessar este servidor. Verifique o endereço e tente novamente.",
        );
      }
    }
  }
  async function leave(next: "manual" | "find" | "disconnected") {
    const current = configRef.current;
    if (current) {
      try {
        const r = await withTimeout(
          "Desconexão",
          REQUEST_TIMEOUT_MS,
          (signal) =>
            fetch(`${current.serverUrl}/api/player/v1/disconnect`, {
              method: "POST",
              signal,
              headers: {
                "Content-Type": "application/json",
                ...authHeaders(current, playerId.current),
              },
              body: JSON.stringify({ displayId: current.displayId }),
            }),
        );
        if (!r.ok && r.status !== 403 && r.status !== 404) throw new Error();
      } catch {
        await AsyncStorage.setItem(
          PENDING_DISCONNECT_KEY,
          JSON.stringify(current),
        );
      }
    }
    await AsyncStorage.removeItem(CONFIG_KEY);
    configRef.current = null;
    setConfig(null);
    activeRef.current = null;
    setActive(null);
    setState("UNPAIRED");
    if (next === "find") await beginDiscovery();
    else {
      setScreen(next);
      setMessage(
        next === "disconnected" ? "Este dispositivo foi desconectado." : "",
      );
    }
  }
  async function switchDisplay() {
    const current = configRef.current;
    if (!current) return;
    await beginPairing({ name: "Painel atual", baseUrl: current.serverUrl });
  }
  function confirmSwitchDisplay() {
    Alert.alert(
      "Trocar de tela?",
      "O vínculo atual será encerrado e você escolherá outra tela deste painel. O conteúdo local permanece disponível até a troca.",
      [
        { text: "Cancelar", style: "cancel" },
        { text: "Trocar de tela", onPress: () => void switchDisplay() },
      ],
    );
  }
  function confirmDisconnect() {
    Alert.alert(
      "Desconectar dispositivo?",
      "O vínculo com esta tela será removido. Será necessário conectar novamente para voltar à reprodução.",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Desconectar",
          style: "destructive",
          onPress: () => void leave("disconnected"),
        },
      ],
    );
  }
  function confirmClearCache() {
    Alert.alert(
      "Limpar cache de mídia?",
      "As mídias baixadas serão removidas e poderão precisar ser baixadas novamente. O vínculo e a configuração serão preservados.",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Limpar cache",
          style: "destructive",
          onPress: () => {
            // Unmount playback before deleting files it may have open.
            activeRef.current = null;
            setActive(null);
            setCacheBytes(0);
            setState("CONNECTED");
            setBootState("configured-without-publication");
            void clearMediaCache()
              .then(() => setMessage("Cache limpo. Conecte-se para baixar as mídias novamente."))
              .catch((error) => {
                syncLog("error", "Falha ao limpar cache.", { error: errorMessage(error) });
                setMessage("Não foi possível limpar o cache.");
              });
          },
        },
      ],
    );
  }
  function confirmExit() {
    const PlayerSystem = getPlayerSystem();
    Alert.alert(
      "Sair do aplicativo?",
      undefined,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Sair",
          onPress: () => {
            try {
              if (PlayerSystem?.exitApp) {
                PlayerSystem.exitApp();
                return;
              }
              if (Platform.OS === "android") {
                // Expo Go não contém PlayerSystem. BackHandler.exitApp é o
                // fallback de desenvolvimento disponível no React Native.
                BackHandler.exitApp();
                return;
              }
              console.warn("[PainelDigital][exit] Encerramento indisponível nesta plataforma.");
            } catch (error) {
              // Sair é best effort no host Expo Go; falhar não pode quebrar a Home.
              console.warn("[PainelDigital][exit] Não foi possível encerrar o aplicativo.", error);
            }
          },
        },
      ],
    );
  }
  function openAbout(from: "welcome" | "configuration") {
    aboutReturnRef.current = from;
    setScreen("about");
  }
  useEffect(() => {
    if (screen === "player" && active)
      void applyOrientation(active.orientation).catch(() => undefined);
    else void restoreInterfaceOrientation().catch(() => undefined);
  }, [active, screen]);
  const handleBackNavigation = useCallback(() => {
    // MainActivity can emit the TV event close to hardwareBackPress. Consume
    // both, but navigate only once so player/settings cannot toggle twice.
    const now = Date.now();
    if (now - lastHandledBackAt.current < 200) return true;
    lastHandledBackAt.current = now;

    if (screen === "about") {
      setScreen(aboutReturnRef.current);
      return true;
    }
    if (screen === "find" || screen === "pairing") {
      if (discoveryTimer.current) clearTimeout(discoveryTimer.current);
      void discovery.current?.stop().catch(() => undefined);
      setScreen("welcome");
      setState("UNPAIRED");
      setPanels([]);
      setMessage("");
      return true;
    }
    const destination = backDestination(screen, !!configRef.current);
    if (destination) setScreen(destination);
    // In welcome (and for any future route), Android Back is always consumed.
    return true;
  }, [screen]);
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const hardwareSubscription = BackHandler.addEventListener(
      "hardwareBackPress",
      handleBackNavigation,
    );
    let customSubscription: { remove(): void } | null = null;
    try {
      // Mantido para MainActivity/controle remoto no APK. Expo Go usa o
      // BackHandler acima porque não contém o módulo PlayerSystem customizado.
      if (getPlayerSystem())
        customSubscription = DeviceEventEmitter.addListener(
          "playerHardwareBack",
          handleBackNavigation,
        );
    } catch (error) {
      console.warn("[PainelDigital][native] Back customizado indisponível.", error);
    }
    return () => {
      hardwareSubscription.remove();
      customSubscription?.remove();
    };
  }, [handleBackNavigation]);
  const stateLabel: Record<PlayerState, string> = {
    UNPAIRED: "Não configurado",
    DISCOVERING: "Procurando painel",
    PANEL_FOUND: "Painel encontrado",
    NO_PANEL_FOUND: "Nenhum painel encontrado",
    DISCOVERY_UNAVAILABLE: "Descoberta indisponível",
    PAIRING: "Pareando",
    CONNECTED: "Conectado",
    WAITING_CONTENT: "Aguardando conteúdo",
    SYNCING: "Sincronizando",
    PLAYING: "Sincronizado",
    OFFLINE_WITH_CACHE: "Offline · conteúdo local ativo",
    SERVER_UNREACHABLE: "Servidor indisponível",
    DISPLAY_NOT_FOUND: "Tela removida",
    PLAYER_UNLINKED: "Dispositivo desconectado",
    PROTOCOL_ERROR: "Protocolo incompatível",
    SYNC_ERROR: "Erro de sincronização",
  };
  const handleControlApplied = useCallback((sequence: number, playing: boolean, currentIndex: number) => {
    lastControlSequence.current = sequence;
    if (!config || !active) return;
    void AsyncStorage.setItem(CONTROL_SEQUENCE_KEY, JSON.stringify({
      displayId: config.displayId, bindingToken: config.bindingToken, sequence,
    }));
    void report(config, "ready", active.revision, {
      playbackState: playing ? "playing" : "paused", currentIndex, controlSequence: sequence,
    });
  }, [active?.revision, config, report]);
  const handlePlaybackState = useCallback((playing: boolean, currentIndex: number) => {
    if (config && active) void report(config, "ready", active.revision, {
      playbackState: playing ? "playing" : "paused", currentIndex,
    });
  }, [active?.revision, config, report]);
  const openSettings = useCallback(() => setScreen("settings"), []);
  if (bootState === "loading")
    return (
      <View style={styles.bootScreen} accessibilityLabel="Carregando Painel Digital">
        <StatusBar hidden />
        <ProductLogo />
        <ActivityIndicator size="large" color="#2563eb" />
      </View>
    );
  if (screen === "player" && active)
    return (
      <Playback
        publication={active}
        queueCurrent={operationalCall === undefined ? active.queue.current : operationalCall}
        control={remoteControl}
        onControlApplied={handleControlApplied}
        onPlaybackState={handlePlaybackState}
        onSettings={openSettings}
      />
    );
  if (screen === "player")
    return (
      <View style={styles.darkFeedback}>
        <StatusBar hidden />
        {syncing && <ActivityIndicator size="large" color="#fff" />}
        <Text style={styles.darkTitle}>
          {syncing
            ? "Sincronizando…"
            : state === "WAITING_CONTENT"
              ? "Tela conectada"
              : "Não foi possível acessar o painel"}
        </Text>
        <Text style={styles.darkText}>
          {syncLabel || message || "Conectando ao painel…"}
        </Text>
        {!syncing && config && state !== "WAITING_CONTENT" && (
          <ActionButton label="Tentar novamente" primary onPress={() => void sync(config)} />
        )}
        {config ? <ActionButton label="Abrir menu" onPress={() => setScreen("settings")} /> : null}
      </View>
    );
  if (screen === "settings" && config)
    return (
      <SafeAreaView style={styles.setup}>
        <ScrollView
          style={styles.screenScroll}
          contentContainerStyle={styles.settings}
        >
          <View style={styles.settingsHead}>
            <View>
              <Text style={styles.eyebrow}>Configurações</Text>
              <Text style={styles.title}>{config.displayName}</Text>
              <Text style={styles.stateText}>{stateLabel[state]}</Text>
            </View>
            <FocusableTextButton
              label="Fechar menu"
              onPress={() => setScreen("player")}
              text="×"
              textStyle={styles.close}
            />
          </View>
          <View style={styles.summary}>
            <Row label="Tela atual" value={config.displayName} />
            <Row label="Estado" value={stateLabel[state]} />
            <Row
              label="Última sincronização"
              value={
                lastSync
                  ? new Date(lastSync).toLocaleString("pt-BR")
                  : "Ainda não concluída"
              }
            />
          </View>
          <View style={styles.actionList}>
            <Action
              title="Continuar reprodução"
              subtitle="Fechar este menu e voltar ao conteúdo"
              primary
              onPress={() => setScreen("player")}
            />
            <Action
              title="Sincronizar agora"
              subtitle="Buscar a publicação mais recente"
              onPress={() => {
                setScreen("player");
                void sync(config);
              }}
            />
            <Action
              title="Trocar de tela"
              subtitle="Escolher outra tela deste painel"
              onPress={confirmSwitchDisplay}
            />
            <Action
              title="Configuração"
              subtitle="Ver vínculo, armazenamento e diagnóstico"
              onPress={() => setScreen("configuration")}
            />
            <Action
              title="Desconectar este dispositivo"
              subtitle="Encerrar o vínculo com esta tela"
              danger
              onPress={confirmDisconnect}
            />
            <Action
              title="Voltar para início"
              subtitle="Preservar vínculo e conteúdo local"
              onPress={() => setScreen("welcome")}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  if (screen === "configuration" && config)
    return (
      <SafeAreaView style={styles.setup}>
        <ScrollView style={styles.screenScroll} contentContainerStyle={styles.settings}>
          <View style={styles.settingsHead}>
            <View>
              <Text style={styles.eyebrow}>Configuração</Text>
              <Text style={styles.title}>Player e dispositivo</Text>
              <Text style={styles.stateText}>Informações locais e diagnóstico</Text>
            </View>
            <FocusableTextButton label="Voltar ao menu" onPress={() => setScreen("settings")} text="←" textStyle={styles.close} />
          </View>
          <Section title="Conexão e vínculo">
            <Row label="Tela" value={config.displayName} />
            <Row label="Estado" value={stateLabel[state]} />
            <Row label="Servidor" value={config.serverUrl} />
            <Row label="ID da tela" value={config.displayId} />
          </Section>
          <Section title="Armazenamento">
            <Row label="Cache de mídia" value={formatBytes(cacheBytes)} />
            <ActionButton label="Limpar cache" danger onPress={confirmClearCache} />
          </Section>
          <Section title="Diagnóstico">
            <Row label="Conexão em tempo real" value={realtimePresence === "CONNECTED" ? "Conectada" : realtimePresence === "SYNCING" ? "Sincronizando" : "Instável / modo de contingência"} />
            <Row label="Protocolo" value="Player Protocol v1" />
            <Row label="Revisão" value={activeRef.current ? String(activeRef.current.revision) : "—"} />
            <Row label="Última tentativa" value={lastAttempt ? new Date(lastAttempt).toLocaleString("pt-BR") : "—"} />
            {lastError ? <Row label="Último erro técnico" value={lastError} /> : null}
          </Section>
          <Section title="Aplicativo">
            <ActionButton label="Sobre o Painel Digital" onPress={() => openAbout("configuration")} />
          </Section>
        </ScrollView>
      </SafeAreaView>
    );
  if (screen === "about")
    return (
      <SafeAreaView style={styles.setup}>
        <ScrollView
          style={styles.screenScroll}
          contentContainerStyle={styles.aboutCard}
        >
          <ProductLogo />
          <Image
            source={KORELY_LOGO}
            style={styles.korelyLogo}
            resizeMode="contain"
          />
          <Text style={styles.title}>Sobre a Korely</Text>
          <Text style={styles.aboutLead}>
            Tecnologia para simplificar a operação de negócios.
          </Text>
          <Text style={styles.subtitle}>
            O Painel Digital é uma ferramenta desenvolvida pela Korely.
          </Text>
          <ActionButton
            label="Conhecer a Korely"
            primary
            onPress={() => openExternal(KORELY_URL)}
          />
          <Text style={styles.site}>korely.com.br</Text>
          <View style={styles.aboutDivider} />
          <Text style={styles.developerHint}>
            Desenvolvedor? Consulte a documentação de integração.
          </Text>
          <ActionButton
            label="Ver documentação"
            onPress={() => openExternal(DOCS_URL)}
          />
          <ActionButton label="Voltar" onPress={() => setScreen(aboutReturnRef.current)} />
        </ScrollView>
      </SafeAreaView>
    );
  if (screen === "disconnected" || screen === "removed")
    return (
      <StateScreen
        title={
          screen === "removed"
            ? "Esta tela foi removida do painel."
            : "Este dispositivo foi desconectado do painel."
        }
        subtitle={
          screen === "removed"
            ? "Você pode conectá-lo a outra tela sem reinstalar o aplicativo."
            : "Escolha como deseja conectar este dispositivo novamente."
        }
      >
        <ActionButton
          label="Conectar novamente"
          primary
          onPress={() => void beginDiscovery()}
        />
        <ActionButton
          label="Procurar outro painel"
          onPress={() => void beginDiscovery()}
        />
        <ActionButton
          label="Configuração avançada"
          onPress={() => {
            setScreen("manual");
            setMessage("");
          }}
        />
      </StateScreen>
    );
  return (
    <KeyboardAvoidingView
      style={styles.flexOne}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <SafeAreaView
        style={[styles.setup, screen === "manual" && styles.manualSetup]}
      >
        <ScrollView
          style={styles.screenScroll}
          contentContainerStyle={[
            styles.setupScroll,
            screen === "manual" && styles.manualScroll,
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          automaticallyAdjustKeyboardInsets={screen === "manual"}
        >
          <View
            style={[
              styles.card,
              screen === "manual" && styles.manualCard,
              screen === "manual" &&
                (viewport.width <= 400 || viewport.height < 700) &&
                styles.manualCardCompact,
              screen === "manual" &&
                viewport.width >= 900 &&
                styles.manualCardLarge,
            ]}
          >
            <ProductLogo />
            {screen === "welcome" ? (
              <>
                <Text style={styles.eyebrow}>Painel Digital</Text>
                <Text style={styles.title}>Conteúdo no lugar certo.</Text>
                <Text style={styles.subtitle}>
                  Conecte esta tela ao painel local. Depois disso, ela continua
                  funcionando mesmo offline.
                </Text>
                <ActionButton
                  label={config ? "Retomar reprodução" : "Começar"}
                  primary
                  onPress={() =>
                    config
                      ? setScreen("player")
                      : void beginDiscovery()
                  }
                />
                <ActionButton
                  label="Configuração avançada"
                  onPress={() => setScreen(config ? "configuration" : "manual")}
                />
                <ActionButton
                  label="Sair do aplicativo"
                  onPress={confirmExit}
                />
                <FocusableTextButton
                  label="Sobre a Korely"
                  onPress={() => openAbout("welcome")}
                  text="Desenvolvido pela Korely ›"
                  textStyle={styles.korely}
                />
              </>
            ) : screen === "find" ? (
              <>
                <Text style={styles.eyebrow}>Conectar</Text>
                <Text style={styles.title}>
                  {panels.length
                    ? "Painel encontrado"
                    : message
                      ? "Não encontramos um painel nesta rede."
                      : "Procurando painel…"}
                </Text>
                {!panels.length && !message && (
                  <ActivityIndicator color="#2563eb" />
                )}
                {panels.map((panel) => (
                  <View
                    key={panel.baseUrl}
                    style={[
                      styles.panelChoice,
                      viewport.width < 600 && styles.panelChoiceNarrow,
                    ]}
                  >
                    <Text style={styles.choiceTitle}>{panel.name}</Text>
                    <ActionButton
                      label="Conectar"
                      primary
                      onPress={() => void beginPairing(panel)}
                    />
                  </View>
                ))}
                {message && <Text style={styles.notice}>{message}</Text>}
                {message && !panels.length ? (
                  <>
                    <ActionButton
                      label="Tentar novamente"
                      primary
                      onPress={() => void beginDiscovery()}
                    />
                    <ActionButton
                      label="Conectar manualmente"
                      onPress={() => {
                        setScreen("manual");
                        setMessage("");
                      }}
                    />
                  </>
                ) : null}
                <ActionButton
                  label="Cancelar"
                  onPress={() => void cancelDiscovery()}
                />
              </>
            ) : screen === "pairing" ? (
              <>
                <Text style={styles.eyebrow}>Pareamento</Text>
                <Text style={styles.title}>Conecte esta tela</Text>
                <Text style={styles.subtitle}>
                  No painel, configure o dispositivo com o código:
                </Text>
                <Text style={styles.code}>
                  {pairCode
                    ? `${pairCode.slice(0, 3)} ${pairCode.slice(3)}`
                    : "—"}
                </Text>
                <ActivityIndicator color="#2563eb" />
                <Text style={styles.notice}>{message}</Text>
                <ActionButton
                  label="Cancelar pareamento"
                  onPress={() => void cancelDiscovery()}
                />
              </>
            ) : (
              <>
                <Text style={styles.eyebrow}>Configuração avançada</Text>
                <Text
                  style={[
                    styles.title,
                    viewport.width >= 900 && styles.manualTitleLarge,
                  ]}
                >
                  Conexão manual
                </Text>
                <Text
                  style={[
                    styles.subtitle,
                    viewport.width >= 900 && styles.manualTextLarge,
                  ]}
                >
                  Conecte este dispositivo manualmente a um painel compatível.
                </Text>
                <Text style={[styles.fieldLabel, viewport.width >= 900 && styles.manualLabelLarge]}>Servidor</Text>
                <TextInput
                  accessibilityLabel="Servidor"
                  accessibilityHint="IP local, domínio ou URL pública"
                  focusable
                  style={[
                    styles.input,
                    serverFocused && styles.focusedInput,
                    viewport.width >= 900 && styles.manualInputLarge,
                  ]}
                  value={serverInput}
                  onChangeText={setServerInput}
                  onFocus={() => setServerFocused(true)}
                  onBlur={() => setServerFocused(false)}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder="IP local, domínio ou URL pública"
                  returnKeyType="next"
                />
                <Text style={styles.helper}>
                  Ex.: 192.168.1.50:3000 ou https://painel.exemplo.com.br
                </Text>
                <Text style={[styles.fieldLabel, viewport.width >= 900 && styles.manualLabelLarge]}>ID da tela</Text>
                <TextInput
                  accessibilityLabel="ID da tela"
                  focusable
                  style={[
                    styles.input,
                    displayFocused && styles.focusedInput,
                    viewport.width >= 900 && styles.manualInputLarge,
                  ]}
                  value={displayInput}
                  onChangeText={setDisplayInput}
                  onFocus={() => setDisplayFocused(true)}
                  onBlur={() => setDisplayFocused(false)}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="ID da tela"
                  returnKeyType="done"
                  onSubmitEditing={() => void connectManual()}
                />
                <Text style={styles.helper}>
                  O ID está disponível nas configurações da tela no painel.
                </Text>
                <ActionButton
                  label="Conectar"
                  primary
                  large={viewport.width >= 900}
                  onPress={() => void connectManual()}
                />
                {replaceAvailable && (
                  <ActionButton
                    label="Substituir dispositivo conectado"
                    danger
                    large={viewport.width >= 900}
                    onPress={() => void connectManual(true)}
                  />
                )}
                {message && <Text style={styles.notice}>{message}</Text>}
                <View style={styles.docsSection}>
                  <Text style={styles.docsTitle}>
                    Quer usar seu próprio painel?
                  </Text>
                  <Text style={styles.helper}>
                    O player também pode se conectar a servidores compatíveis
                    desenvolvidos por terceiros. Opção destinada a
                    desenvolvedores e usuários avançados.
                  </Text>
                  <FocusableTextButton
                    label="Acessar documentação"
                    onPress={() => openExternal(DOCS_URL)}
                    text="Acessar documentação ›"
                    textStyle={styles.docsLink}
                  />
                </View>
                <ActionButton
                  label="Voltar"
                  large={viewport.width >= 900}
                  onPress={() => setScreen(config ? "player" : "welcome")}
                />
              </>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

type BootBoundaryState = { error: Error | null };
class BootBoundary extends Component<{ children?: ReactNode }, BootBoundaryState> {
  state: BootBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): Partial<BootBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[PainelDigital][boot-boundary] Falha recuperada; exibindo Home.", {
      error: errorMessage(error),
      componentStack: info.componentStack,
    });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <SafeAreaView style={styles.bootFallback}>
        <StatusBar style="dark" />
        <ProductLogo />
        <Text style={styles.bootFallbackTitle}>Painel Digital</Text>
        <Text style={styles.bootFallbackMessage}>
          O aplicativo encontrou um erro ao iniciar. Você ainda pode voltar à Home e tentar novamente.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Voltar à Home"
          style={styles.bootFallbackButton}
          onPress={() => this.setState({ error: null })}
        >
          <Text style={styles.bootFallbackButtonText}>Voltar à Home</Text>
        </Pressable>
      </SafeAreaView>
    );
  }
}

export default function App() {
  return (
    <BootBoundary>
      <PlayerApp />
    </BootBoundary>
  );
}
function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <View style={styles.details}><Text style={styles.detailsTitle}>{title}</Text>{children}</View>;
}
function Action({
  title,
  subtitle,
  onPress,
  danger,
  primary,
}: {
  title: string;
  subtitle: string;
  onPress: () => void;
  danger?: boolean;
  primary?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      focusable
      style={({ pressed }) => [
        styles.action,
        primary && styles.primaryAction,
        focused && styles.focusedControl,
        { transform: [{ scale: pressed ? 0.99 : focused ? 1.012 : 1 }] },
        pressed && styles.pressedControl,
      ]}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
    >
      <View>
        <Text style={[styles.actionTitle, primary && styles.primaryActionText, danger && styles.dangerText, focused && styles.focusedControlText]}>
          {title}
        </Text>
        <Text style={[styles.actionSubtitle, focused && styles.focusedControlSubtext]}>{subtitle}</Text>
      </View>
      <Text style={[styles.chevron, focused && styles.focusedControlText]}>›</Text>
    </Pressable>
  );
}
function FocusableTextButton({
  label,
  text,
  textStyle,
  onPress,
}: {
  label: string;
  text: string;
  textStyle: object;
  onPress: () => void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      focusable
      style={({ pressed }) => [
        styles.textControl,
        focused && styles.focusedTextControl,
        { transform: [{ scale: pressed ? 0.99 : focused ? 1.012 : 1 }] },
        pressed && styles.pressedControl,
      ]}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
    >
      <Text style={[textStyle, focused && styles.focusedControlText]}>{text}</Text>
    </Pressable>
  );
}
function ActionButton({
  label,
  onPress,
  primary,
  danger,
  large,
  disabled,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  danger?: boolean;
  large?: boolean;
  disabled?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      focusable={!disabled}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        primary && styles.primaryButton,
        danger && styles.dangerButton,
        large && styles.buttonLarge,
        focused && styles.focusedControl,
        { transform: [{ scale: pressed ? 0.99 : focused ? 1.012 : 1 }] },
        disabled && styles.disabledControl,
        pressed && styles.pressedControl,
      ]}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
    >
      <Text
        style={[
          styles.buttonText,
          primary && styles.primaryButtonText,
          danger && styles.dangerText,
          large && styles.buttonTextLarge,
          focused && styles.focusedControlText,
          disabled && styles.disabledControlText,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}
function ProductLogo() {
  return (
    <Image source={PRODUCT_LOGO} style={styles.logo} resizeMode="contain" />
  );
}
function StateScreen({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <SafeAreaView style={styles.setup}>
      <ScrollView
        style={styles.screenScroll}
        contentContainerStyle={styles.stateScroll}
      >
        <View style={styles.card}>
          <ProductLogo />
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>{subtitle}</Text>
          {children}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  bootFallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 16,
    backgroundColor: "#f8fafc",
  },
  bootFallbackTitle: { color: "#0f172a", fontSize: 28, fontWeight: "700" },
  bootFallbackMessage: {
    maxWidth: 520,
    color: "#334155",
    fontSize: 17,
    lineHeight: 25,
    textAlign: "center",
  },
  bootFallbackButton: {
    minHeight: 48,
    minWidth: 180,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    paddingHorizontal: 20,
    backgroundColor: "#2563eb",
  },
  bootFallbackButtonText: { color: "#ffffff", fontSize: 17, fontWeight: "700" },
  flexOne: { flex: 1 },
  bootScreen: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 20,
    backgroundColor: "#09090b",
  },
  screenScroll: { width: "100%" },
  stateScroll: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 20,
  },
  player: { flex: 1, backgroundColor: "#000" },
  identityLogo: {
    position: "absolute",
    top: "4%",
    right: "4%",
    width: "16%",
    height: "12%",
    zIndex: 30,
  },
  rowLayout: { flexDirection: "row" },
  columnLayout: { flexDirection: "column" },
  mainMedia: { flex: 7, position: "relative", overflow: "hidden" },
  auxPane: {
    flex: 3,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    backgroundColor: "#eef2ff",
  },
  fill: { width: "100%", height: "100%", overflow: "hidden" },
  overlayWidget: {
    position: "absolute",
    right: "4%",
    bottom: "4%",
    padding: 14,
    borderRadius: 10,
    backgroundColor: "#000b",
  },
  widgetTopLeft: { top: "4%", left: "4%", right: undefined, bottom: undefined },
  widgetTopCenter: {
    top: "4%",
    left: "25%",
    right: "25%",
    bottom: undefined,
    alignItems: "center",
  },
  widgetTopRight: { top: "4%", right: "4%", bottom: undefined },
  widgetMiddleLeft: {
    top: "42%",
    left: "4%",
    right: undefined,
    bottom: undefined,
  },
  widgetCenter: {
    top: "42%",
    left: "25%",
    right: "25%",
    bottom: undefined,
    alignItems: "center",
  },
  widgetMiddleRight: { top: "42%", right: "4%", bottom: undefined },
  widgetBottomLeft: { left: "4%", right: undefined, bottom: "4%" },
  widgetBottomCenter: {
    left: "25%",
    right: "25%",
    bottom: "4%",
    alignItems: "center",
  },
  widgetBottomRight: { right: "4%", bottom: "4%" },
  widgetBottomSpan: { left: "4%", right: "4%", bottom: "4%", alignItems: "center" },
  widgetLarge: { color: "#111827", fontSize: 58, fontWeight: "800" },
  widgetText: { color: "#111827", fontSize: 25, textAlign: "center" },
  widgetOnDark: { color: "#fff" },
  widgetBold: { fontWeight: "800" },
  qr: { padding: 12, backgroundColor: "#fff" },
  queuePane: { width: "100%", gap: 8 },
  queueLabel: {
    marginTop: 18,
    color: "#64748b",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.4,
  },
  queueTicket: { color: "#1d4ed8", fontSize: 62, fontWeight: "900" },
  queueName: { color: "#111827", fontSize: 22, fontWeight: "700" },
  queueLocation: { color: "#111827", fontSize: 27, fontWeight: "800" },
  queueHistory: { color: "#475569", fontSize: 16 },
  callOverlay: {
    position: "absolute",
    top: "9%",
    right: "8%",
    bottom: "9%",
    left: "8%",
    alignItems: "flex-start",
    justifyContent: "center",
    paddingHorizontal: "8%",
    borderLeftWidth: 10,
    borderLeftColor: "#5b8cff",
    borderRadius: 28,
    zIndex: 20,
    backgroundColor: "#07101af2",
  },
  callOverlayPortrait: { top: "12%", right: "7%", bottom: "12%", left: "7%", justifyContent: "flex-end", paddingBottom: "14%" },
  callMark: { color: "#a9c2ff", fontSize: 18, fontWeight: "900", letterSpacing: 2.2 },
  callTicket: { color: "#fff", fontSize: 112, fontWeight: "900" },
  callName: { color: "#dbeafe", fontSize: 34, fontWeight: "700" },
  callLocation: {
    marginTop: 20,
    color: "#fff",
    fontSize: 38,
    fontWeight: "700",
  },
  media: { width: "100%", height: "100%" },
  imageMedia: { width: "100%", height: "100%" },
  playerMessage: { margin: "auto", color: "#d4d4d8" },
  setup: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: "5%",
    paddingVertical: 28,
    backgroundColor: "#f4f4f5",
  },
  setupScroll: {
    flexGrow: 1,
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 20,
  },
  homeExitHint: {
    position: "absolute",
    bottom: 28,
    alignSelf: "center",
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: "#18181be8",
  },
  homeExitHintText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
  },
  manualSetup: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  manualScroll: {
    justifyContent: "flex-start",
    paddingHorizontal: 4,
    paddingVertical: 12,
  },
  card: {
    width: "100%",
    maxWidth: 760,
    padding: 26,
    gap: 14,
    borderWidth: 1,
    borderColor: "#e4e4e7",
    borderRadius: 20,
    backgroundColor: "#fff",
  },
  manualCard: {
    maxWidth: 620,
    alignSelf: "center",
  },
  manualCardCompact: {
    padding: 18,
    gap: 11,
    borderRadius: 16,
  },
  manualCardLarge: {
    maxWidth: 720,
    padding: 34,
    gap: 18,
  },
  logo: { width: 64, height: 64, marginBottom: 4, borderRadius: 14 },
  eyebrow: {
    color: "#2563eb",
    fontSize: 14,
    fontWeight: "800",
    letterSpacing: 1.2,
    textTransform: "uppercase",
  },
  title: {
    color: "#18181b",
    fontSize: 34,
    lineHeight: 42,
    fontWeight: "700",
    letterSpacing: -0.8,
  },
  manualTitleLarge: { fontSize: 36, lineHeight: 44 },
  manualTextLarge: { fontSize: 20, lineHeight: 29 },
  manualLabelLarge: { fontSize: 17 },
  subtitle: { color: "#52525b", fontSize: 18, lineHeight: 27 },
  button: {
    minHeight: 58,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#d4d4d8",
    borderRadius: 11,
    backgroundColor: "#fff",
  },
  buttonLarge: { minHeight: 58, borderRadius: 13 },
  primaryButton: { borderColor: "#2563eb", backgroundColor: "#2563eb" },
  dangerButton: { borderColor: "#fecaca", backgroundColor: "#fff" },
  buttonText: { color: "#3f3f46", fontSize: 18, fontWeight: "700" },
  buttonTextLarge: { fontSize: 19 },
  primaryButtonText: { color: "#fff" },
  dangerText: { color: "#b42318" },
  korely: {
    marginTop: 8,
    color: "#71717a",
    fontSize: 11,
    fontWeight: "600",
    textAlign: "center",
  },
  notice: {
    color: "#71717a",
    fontSize: 16,
    lineHeight: 24,
    textAlign: "center",
  },
  panelChoice: {
    minHeight: 62,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 13,
    borderWidth: 1,
    borderColor: "#e4e4e7",
    borderRadius: 12,
    backgroundColor: "#fafafa",
  },
  panelChoiceNarrow: {
    flexDirection: "column",
    alignItems: "stretch",
    gap: 12,
  },
  choiceTitle: {
    flexShrink: 1,
    color: "#18181b",
    fontSize: 18,
    fontWeight: "700",
  },
  choiceText: { marginTop: 3, color: "#8a8a93", fontSize: 11 },
  chevron: { color: "#a1a1aa", fontSize: 25 },
  code: {
    color: "#18181b",
    fontSize: 39,
    fontWeight: "800",
    letterSpacing: 5,
    textAlign: "center",
  },
  fieldLabel: {
    marginTop: 3,
    color: "#3f3f46",
    fontSize: 16,
    fontWeight: "700",
  },
  input: {
    minHeight: 58,
    paddingHorizontal: 13,
    borderWidth: 1,
    borderColor: "#d4d4d8",
    borderRadius: 10,
    color: "#18181b",
    fontSize: 18,
    backgroundColor: "#fff",
  },
  focusedInput: {
    borderColor: "#2563eb",
    borderWidth: 3,
    backgroundColor: "#eff6ff",
  },
  manualInputLarge: { minHeight: 58, fontSize: 20 },
  helper: { color: "#62626b", fontSize: 14, lineHeight: 21 },
  docsSection: {
    gap: 7,
    marginTop: 6,
    paddingTop: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#d4d4d8",
  },
  docsTitle: { color: "#27272a", fontSize: 13, fontWeight: "700" },
  docsLink: {
    paddingVertical: 5,
    color: "#2563eb",
    fontSize: 12,
    fontWeight: "700",
  },
  aboutCard: {
    flexGrow: 1,
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
    justifyContent: "center",
    gap: 14,
    padding: 26,
  },
  korelyLogo: { width: 142, height: 48, marginTop: 9 },
  aboutLead: {
    color: "#27272a",
    fontSize: 16,
    fontWeight: "600",
    lineHeight: 23,
  },
  site: { color: "#71717a", fontSize: 12, textAlign: "center" },
  aboutDivider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 5,
    backgroundColor: "#d4d4d8",
  },
  developerHint: { color: "#71717a", fontSize: 12, lineHeight: 18 },
  darkFeedback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    padding: 24,
    backgroundColor: "#09090b",
  },
  darkTitle: { color: "#fff", fontSize: 21, fontWeight: "700" },
  darkText: {
    maxWidth: 460,
    color: "#a1a1aa",
    textAlign: "center",
    lineHeight: 20,
  },
  lightButton: {
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 9,
    backgroundColor: "#fff",
  },
  lightButtonText: { color: "#18181b", fontWeight: "700" },
  diagnosticHint: { marginTop: 28, color: "#52525b", fontSize: 10 },
  settings: {
    width: "100%",
    maxWidth: 1040,
    alignSelf: "center",
    paddingHorizontal: "4%",
    paddingVertical: 28,
    gap: 22,
  },
  settingsHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  stateText: { marginTop: 7, color: "#52525b", fontSize: 17 },
  close: { padding: 4, color: "#71717a", fontSize: 30 },
  summary: {
    padding: 16,
    borderWidth: 1,
    borderColor: "#e4e4e7",
    borderRadius: 14,
    backgroundColor: "#fff",
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 18,
    paddingVertical: 8,
  },
  rowLabel: { color: "#62626b", fontSize: 16 },
  rowValue: {
    flex: 1,
    color: "#27272a",
    fontSize: 16,
    fontWeight: "600",
    textAlign: "right",
  },
  actionList: {
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#e4e4e7",
    borderRadius: 14,
    backgroundColor: "#fff",
  },
  action: {
    minHeight: 82,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 22,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#e4e4e7",
  },
  focusedControl: {
    borderColor: "#60a5fa",
    borderWidth: 2,
    backgroundColor: "#2563eb",
    elevation: 8,
  },
  pressedControl: { opacity: 0.82 },
  disabledControl: { opacity: 0.4, backgroundColor: "#e4e4e7", borderColor: "#d4d4d8" },
  disabledControlText: { color: "#71717a" },
  focusedControlText: { color: "#fff" },
  focusedControlSubtext: { color: "#dbeafe" },
  primaryAction: { backgroundColor: "#eff6ff" },
  primaryActionText: { color: "#1d4ed8", fontWeight: "800" },
  textControl: { minHeight: 48, minWidth: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: 10, borderRadius: 10 },
  focusedTextControl: {
    borderRadius: 8,
    backgroundColor: "#2563eb",
    elevation: 6,
  },
  actionTitle: { color: "#27272a", fontSize: 19, fontWeight: "700" },
  actionSubtitle: { marginTop: 5, color: "#62626b", fontSize: 15 },
  noticeScreen: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: 32,
    padding: 48,
    backgroundColor: "#182039",
  },
  noticeScreenPortrait: { gap: 20, padding: 24 },
  noticeEditorial: { flexDirection: "row" },
  noticeImage: { width: "42%", height: "54%" },
  noticeBody: { maxWidth: 920, alignItems: "center", gap: 24 },
  noticeMark: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    color: "#fff",
    backgroundColor: "#ffffff22",
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 1.2,
  },
  noticeTitle: {
    maxWidth: 900,
    color: "#fff",
    fontSize: 56,
    lineHeight: 64,
    fontWeight: "800",
    textAlign: "center",
  },
  noticeTitlePortrait: { fontSize: 38, lineHeight: 44 },
  noticeMessage: {
    maxWidth: 920,
    color: "#e1e5ed",
    fontSize: 30,
    lineHeight: 42,
    textAlign: "center",
  },
  noticeMessagePortrait: { fontSize: 22, lineHeight: 31 },
  noticeQr: { padding: 16, borderRadius: 16, backgroundColor: "#fff" },
  noticeDate: { color: "#bfc6d4", fontSize: 20 },
  callTicketPortrait: { fontSize: 72 },
  callLocationPortrait: { fontSize: 28, textAlign: "left" },
  details: { padding: 20, borderRadius: 14, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e4e4e7", gap: 4 },
  detailsTitle: {
    marginBottom: 7,
    color: "#52525b",
    fontSize: 14,
    fontWeight: "800",
    textTransform: "uppercase",
  },
});
