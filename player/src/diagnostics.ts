const PREFIX = "[PainelDigital]";

export type PerformanceEvent =
  | "OP_EVENT_RECEIVED"
  | "OP_EVENT_HANDLED"
  | "MEDIA_JOB_START"
  | "MEDIA_JOB_END"
  | "QUEUE_RENDER"
  | "VIDEO_MOUNT"
  | "VIDEO_UNMOUNT"
  | "VIDEO_PLAYER_CREATE"
  | "VIDEO_PLAYER_RELEASE"
  | "MEDIA_HASH_START"
  | "MEDIA_HASH_END"
  | "MEDIA_DOWNLOAD_START"
  | "MEDIA_DOWNLOAD_END"
  | "CURSOR_PERSISTED"
  | "ACK_ENQUEUED"
  | "ACK_SENT"
  | "PRESENCE_REFRESH"
  | "MANIFEST_SYNC_START"
  | "MANIFEST_SYNC_END"
  | "TTS_START"
  | "TTS_END"
  | "TTS_ERROR";

export function performanceLog(event: PerformanceEvent, details?: Record<string, unknown>) {
  const suffix = details ? ` ${JSON.stringify(details)}` : "";
  console.log(`${PREFIX}[perf][${event}][${new Date().toISOString()}][mono=${performance.now().toFixed(1)}]${suffix}`);
}

export type SyncStage =
  | "local-load"
  | "manifest-request"
  | "manifest-http"
  | "manifest-validation"
  | "revision"
  | "url-resolution"
  | "directories"
  | "media-download"
  | "media-size"
  | "media-sha256"
  | "persistence"
  | "activation"
  | "cleanup"
  | "playback"
  | "error";

export function syncLog(stage: SyncStage, message: string, details?: Record<string, unknown>) {
  const suffix = details ? ` ${JSON.stringify(details)}` : "";
  console.log(`${PREFIX}[sync][${stage}][${new Date().toISOString()}] ${message}${suffix}`);
}

export function errorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : String(error || "Erro desconhecido.");
}

export async function withTimeout<T>(label: string, milliseconds: number, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`${label} excedeu ${Math.round(milliseconds / 1000)} segundos.`));
        }, milliseconds);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
