import AsyncStorage from "@react-native-async-storage/async-storage";
import { Directory, File, Paths } from "expo-file-system";
import { NativeModules } from "react-native";
import { sha256 } from "js-sha256";
import { Manifest, MediaDescriptor, parseManifest, resolveMediaUrl } from "./protocol";
import { errorMessage, performanceLog, syncLog, withTimeout } from "./diagnostics";
import { canReuseValidatedMedia, type CachedMediaIdentity } from "./cache-reuse";
import { MediaJobRegistry } from "./media-job-registry";

const ACTIVE_KEY = "painel-digital:active-publication-v1";
const root = new Directory(Paths.document, "painel-digital-v1");
const files = new Directory(root, "media");
export type LocalItem = Manifest["playlist"]["items"][number] & { localUri: string };
type LocalNotice = Manifest["notice"] & { image?: MediaDescriptor & { localUri: string } };
type LocalIdentity = Omit<NonNullable<Manifest["identity"]>, "logo"> & {
  logo?: MediaDescriptor & { localUri: string };
};
export type LocalPublication = Omit<Manifest, "playlist" | "notice" | "identity"> & {
  identity?: LocalIdentity;
  notice: LocalNotice;
  playlist: { loop: true; items: LocalItem[] };
};

const DOWNLOAD_TIMEOUT_MS = 60_000;
const mediaJobs = new MediaJobRegistry<string>(2);
function ensureDirectories() {
  syncLog("directories", "Verificando diretório raiz.", { uri: root.uri, exists: root.exists });
  if (!root.exists) root.create({ intermediates: true, idempotent: true });
  syncLog("directories", "Verificando diretório de mídias.", { uri: files.uri, exists: files.exists });
  if (!files.exists) files.create({ intermediates: true, idempotent: true });
  syncLog("directories", "Diretórios prontos.");
}
function extension(mime: string) { return mime === "video/mp4" ? "mp4" : mime === "image/gif" ? "gif" : mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg"; }
type NativeHasher = { sha256File?: (uri: string) => Promise<string> };
const nextJsTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
async function hashFile(file: File, itemId: string) {
  const started = performance.now();
  const bytes = file.size;
  performanceLog("MEDIA_HASH_START", { itemId, uri: file.uri, bytes });
  const nativeHasher = NativeModules.PlayerSystem as NativeHasher | undefined;
  let actualHash: string;
  let implementation = "android-native";
  if (nativeHasher?.sha256File) actualHash = await nativeHasher.sha256File(file.uri);
  else {
    implementation = "js-cooperative-fallback";
    const hash = sha256.create(), handle = file.open();
    try {
      while (handle.offset !== null && handle.size !== null && handle.offset < handle.size) {
        hash.update(handle.readBytes(Math.min(1024 * 1024, handle.size - handle.offset)));
        await nextJsTurn();
      }
      actualHash = hash.hex();
    } finally { handle.close(); }
  }
  const elapsedMs = performance.now() - started;
  performanceLog("MEDIA_HASH_END", {
    itemId, bytes, elapsedMs: Math.round(elapsedMs), implementation,
    jsWorkUnitsPerMb: implementation === "android-native" ? 0 : 1,
    wallMsPerMb: bytes ? Number((elapsedMs / (bytes / 1048576)).toFixed(2)) : 0,
  });
  return actualHash;
}
async function inspectFile(file: File, expectedHash: string, expectedSize: number, itemId: string) {
  const actualSize = file.exists ? file.size : 0;
  syncLog("media-size", "Tamanho conferido.", { itemId, uri: file.uri, expected: expectedSize, actual: actualSize });
  if (!file.exists || actualSize !== expectedSize) return false;
  const actualHash = await hashFile(file, itemId);
  syncLog("media-sha256", "SHA-256 conferido.", { itemId, expected: expectedHash, actual: actualHash });
  return actualHash === expectedHash;
}

export async function loadActive(): Promise<LocalPublication | null> {
  syncLog("local-load", "Carregando publicação local.");
  try { const raw = await AsyncStorage.getItem(ACTIVE_KEY); if (!raw) { syncLog("local-load", "Nenhuma publicação local persistida."); return null; } const parsed = parseManifest(JSON.parse(raw)) as LocalPublication; for (const item of parsed.playlist.items) if (!(await inspectFile(new File(item.localUri), item.media.sha256, item.media.size, item.id))) { syncLog("local-load", "Cache local inválido.", { itemId: item.id }); return null; } if (parsed.notice.image && !(await inspectFile(new File(parsed.notice.image.localUri), parsed.notice.image.sha256, parsed.notice.image.size, "notice-image"))) return null; if (parsed.identity?.logo && !(await inspectFile(new File(parsed.identity.logo.localUri), parsed.identity.logo.sha256, parsed.identity.logo.size, "identity-logo"))) return null; syncLog("local-load", "Publicação local válida.", { displayId: parsed.displayId, revision: parsed.revision, items: parsed.playlist.items.length }); return parsed; }
  catch (error) { syncLog("error", "Falha ao carregar publicação local.", { error: errorMessage(error) }); return null; }
}

export type PreparedPublication = { publication: LocalPublication; downloaded: number; cacheBytes: number };

/** Materializes an editorial-only revision without touching the filesystem or media pipeline. */
export function prepareMetadataOnlyPublication(manifest: Manifest, active: LocalPublication): PreparedPublication {
  const validated = new Map<string, string>();
  for (const item of active.playlist.items)
    validated.set(`${item.media.sha256}:${item.media.size}:${item.media.mimeType}`, item.localUri);
  if (active.notice.image)
    validated.set(`${active.notice.image.sha256}:${active.notice.image.size}:${active.notice.image.mimeType}`, active.notice.image.localUri);
  if (active.identity?.logo)
    validated.set(`${active.identity.logo.sha256}:${active.identity.logo.size}:${active.identity.logo.mimeType}`, active.identity.logo.localUri);
  const localItems: LocalItem[] = manifest.playlist.items.map((item) => {
    const localUri = validated.get(`${item.media.sha256}:${item.media.size}:${item.media.mimeType}`);
    if (!localUri) throw new Error(`A revisão editorial referencia mídia não preparada: ${item.id}.`);
    return { ...item, localUri };
  });
  const noticeWithoutImage = {
    title: manifest.notice.title,
    message: manifest.notice.message,
    qrValue: manifest.notice.qrValue,
    showDateTime: manifest.notice.showDateTime,
    template: manifest.notice.template,
  };
  const noticeImageUri = manifest.notice.image
    ? validated.get(`${manifest.notice.image.sha256}:${manifest.notice.image.size}:${manifest.notice.image.mimeType}`)
    : undefined;
  if (manifest.notice.image && !noticeImageUri)
    throw new Error("A revisão editorial referencia uma imagem de aviso não preparada.");
  const localNotice: LocalNotice = manifest.notice.image
    ? { ...noticeWithoutImage, image: { ...manifest.notice.image, localUri: noticeImageUri! } }
    : noticeWithoutImage;
  const logoUri = manifest.identity?.logo
    ? validated.get(`${manifest.identity.logo.sha256}:${manifest.identity.logo.size}:${manifest.identity.logo.mimeType}`)
    : undefined;
  if (manifest.identity?.logo && !logoUri)
    throw new Error("A revisão editorial referencia um logo não preparado.");
  const localIdentity: LocalIdentity | undefined = manifest.identity
    ? (() => {
        const { logo, ...identity } = manifest.identity;
        return { ...identity, ...(logo ? { logo: { ...logo, localUri: logoUri! } } : {}) };
      })()
    : undefined;
  return {
    publication: { ...manifest, identity: localIdentity, notice: localNotice, playlist: { loop: true, items: localItems } },
    downloaded: 0,
    cacheBytes: localItems.reduce((total, item) => total + item.media.size, (localNotice.image?.size ?? 0) + (localIdentity?.logo?.size ?? 0)),
  };
}

export async function preparePublication(manifest: Manifest, serverUrl: string, active: LocalPublication | null, onDownload?: (done: number, total: number) => void): Promise<PreparedPublication> {
  const jobStartedAt = Date.now();
  performanceLog("MEDIA_JOB_START", { displayId: manifest.displayId, revision: manifest.revision });
  try {
  ensureDirectories();
  if (active?.displayId === manifest.displayId && active.revision === manifest.revision) return { publication: active, downloaded: 0, cacheBytes: active.playlist.items.reduce((total, item) => total + item.media.size, (active.notice.image?.size ?? 0) + (active.identity?.logo?.size ?? 0)) };
  let downloaded = 0, done = 0; const localItems: LocalItem[] = [];
  const total = manifest.playlist.items.length + (manifest.notice.image ? 1 : 0) + (manifest.identity?.logo ? 1 : 0);
  const validatedById = new Map<string, CachedMediaIdentity>(
    active?.playlist.items.map((item) => [item.id, item]) ?? [],
  );
  const validatedByMedia = new Map<string, CachedMediaIdentity>();
  for (const item of active?.playlist.items ?? [])
    validatedByMedia.set(`${item.media.sha256}:${item.media.size}:${item.media.mimeType}`, item);
  if (active?.notice.image)
    validatedByMedia.set(
      `${active.notice.image.sha256}:${active.notice.image.size}:${active.notice.image.mimeType}`,
      { id: "notice-image", localUri: active.notice.image.localUri, media: active.notice.image },
    );
  if (active?.identity?.logo)
    validatedByMedia.set(
      `${active.identity.logo.sha256}:${active.identity.logo.size}:${active.identity.logo.mimeType}`,
      { id: "identity-logo", localUri: active.identity.logo.localUri, media: active.identity.logo },
    );
  const validatedNotice = active?.notice.image
    ? { id: "notice-image", localUri: active.notice.image.localUri, media: active.notice.image }
    : undefined;
  const validatedLogo = active?.identity?.logo
    ? { id: "identity-logo", localUri: active.identity.logo.localUri, media: active.identity.logo }
    : undefined;
  async function cacheMedia(media: MediaDescriptor, itemId: string, previous?: CachedMediaIdentity) {
    const target = new File(files, `${media.sha256}.${extension(media.mimeType)}`);
    const validatedByContent = validatedByMedia.get(`${media.sha256}:${media.size}:${media.mimeType}`);
    const reusable = previous ?? (validatedByContent
      ? { ...validatedByContent, id: itemId }
      : undefined);
    const mediaUrl = resolveMediaUrl(media.url, serverUrl);
    syncLog("url-resolution", "URL de mídia resolvida.", { itemId, source: media.url, resolved: mediaUrl });
    if (canReuseValidatedMedia(reusable, { id: itemId, localUri: target.uri, media })) {
      syncLog("media-download", "Validação anterior reutilizada; mídia inalterada.", { itemId, uri: target.uri });
    } else {
      const contentKey = `${manifest.displayId}:${media.sha256}:${media.size}:${media.mimeType}`;
      const job = mediaJobs.run(contentKey, async () => {
            if (await inspectFile(target, media.sha256, media.size, itemId)) {
              syncLog("media-download", "Download dispensado; mídia válida já está no cache.", { itemId, uri: target.uri });
              return target.uri;
            }
            const temporary = new File(files, `${media.sha256}.${Date.now()}.${Math.random().toString(36).slice(2)}.part`);
            const downloadStartedAt = Date.now();
            performanceLog("MEDIA_DOWNLOAD_START", { itemId, contentKey, url: mediaUrl, expectedBytes: media.size });
            try {
              await withTimeout(`Download da mídia ${itemId}`, DOWNLOAD_TIMEOUT_MS, async () => File.downloadFileAsync(mediaUrl, temporary));
              if (!(await inspectFile(temporary, media.sha256, media.size, itemId)))
                throw new Error(`A mídia ${itemId} falhou na validação de integridade.`);
              if (target.exists) target.delete();
              temporary.move(target);
              downloaded += 1;
              performanceLog("MEDIA_DOWNLOAD_END", { itemId, contentKey, bytes: media.size, elapsedMs: Date.now() - downloadStartedAt, status: "promoted" });
              return target.uri;
            } catch (error) {
              if (temporary.exists) temporary.delete();
              performanceLog("MEDIA_DOWNLOAD_END", { itemId, contentKey, elapsedMs: Date.now() - downloadStartedAt, status: "failed", error: errorMessage(error) });
              throw new Error(`Não foi possível baixar a mídia ${itemId}: ${errorMessage(error)}`);
            }
      });
      await job;
    }
    done++; onDownload?.(done, total);
    return target.uri;
  }
  for (const item of manifest.playlist.items) {
    localItems.push({ ...item, localUri: await cacheMedia(item.media, item.id, validatedById.get(item.id)) });
  }
  const noticeWithoutImage = {
    title: manifest.notice.title,
    message: manifest.notice.message,
    qrValue: manifest.notice.qrValue,
    showDateTime: manifest.notice.showDateTime,
    template: manifest.notice.template,
  };
  const localNotice: LocalNotice = manifest.notice.image
    ? { ...noticeWithoutImage, image: { ...manifest.notice.image, localUri: await cacheMedia(manifest.notice.image, "notice-image", validatedNotice) } }
    : noticeWithoutImage;
  const manifestIdentity = manifest.identity;
  const localIdentity: LocalIdentity | undefined = manifestIdentity
    ? await (async () => {
        const { logo, ...identity } = manifestIdentity;
        return { ...identity, ...(logo ? { logo: { ...logo, localUri: await cacheMedia(logo, "identity-logo", validatedLogo) } } : {}) };
      })()
    : undefined;
  const publication: LocalPublication = { ...manifest, identity: localIdentity, notice: localNotice, playlist: { loop: true, items: localItems } };
  return { publication, downloaded, cacheBytes: localItems.reduce((total, item) => total + item.media.size, (localNotice.image?.size ?? 0) + (localIdentity?.logo?.size ?? 0)) };
  } finally {
    performanceLog("MEDIA_JOB_END", { displayId: manifest.displayId, revision: manifest.revision, elapsedMs: Date.now() - jobStartedAt });
  }
}

/** Commits only a fully prepared publication. The currently active index is untouched before this point. */
export async function activatePreparedPublication(prepared: PreparedPublication): Promise<void> {
  const { publication } = prepared;
  syncLog("persistence", "Persistindo publicação validada.", { displayId: publication.displayId, revision: publication.revision });
  await AsyncStorage.setItem(ACTIVE_KEY, JSON.stringify(publication));
  syncLog("persistence", "Publicação persistida.", { revision: publication.revision });
}

export async function synchronize(manifest: Manifest, serverUrl: string, active: LocalPublication | null, onDownload?: (done: number, total: number) => void): Promise<PreparedPublication> {
  const prepared = await preparePublication(manifest, serverUrl, active, onDownload);
  await activatePreparedPublication(prepared);
  return prepared;
}
export async function clearActivePublication() { await AsyncStorage.removeItem(ACTIVE_KEY); }

export function getMediaCacheSize(): number {
  if (!files.exists) return 0;
  return files.list().reduce(
    (total, entry) => total + (entry instanceof File && entry.exists ? entry.size : 0),
    0,
  );
}

/** Removes only downloaded media and its publication index. Connection keys live elsewhere. */
export async function clearMediaCache(): Promise<void> {
  await AsyncStorage.removeItem(ACTIVE_KEY);
  if (!files.exists) return;
  for (const entry of files.list()) {
    if (entry instanceof File && entry.exists) entry.delete();
  }
}
