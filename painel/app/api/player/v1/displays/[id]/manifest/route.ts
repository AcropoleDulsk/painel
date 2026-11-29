import { authenticatePlayer, getMedia } from "@/lib/storage";
export const runtime = "nodejs";
export async function GET(request: Request, context: RouteContext<"/api/player/v1/displays/[id]/manifest">) {
  const { id } = await context.params;
  const auth = await authenticatePlayer(id, request.headers.get("x-player-id") ?? "", request.headers.get("x-binding-token") ?? "");
  if (auth.code === "DISPLAY_NOT_FOUND") return Response.json({ error: { code: auth.code, message: "Display não encontrado." } }, { status: 404 });
  if (auth.code === "PLAYER_UNLINKED") return Response.json({ error: { code: auth.code, message: "Este dispositivo foi desconectado do painel." } }, { status: 403 });
  const display = auth.display, publication = display.publication;
  if (!publication) return Response.json({ error: { code: "NOT_PUBLISHED", message: "Este display ainda não possui publicação." } }, { status: 409 });
  const noticeImage = publication.notice.imageMediaId ? await getMedia(publication.notice.imageMediaId) : null;
  const identityLogo = publication.identity.logoMediaId ? await getMedia(publication.identity.logoMediaId) : null;
  const notice = {
    title: publication.notice.title,
    message: publication.notice.message,
    qrValue: publication.notice.qrValue,
    showDateTime: publication.notice.showDateTime,
    template: publication.notice.template,
  };
  console.info("ORIENTATION_RECEIVED", { boundary: "manifest", displayId: display.id, revision: publication.revision, orientation: publication.orientation });
  return Response.json({
    protocolVersion: 1, displayId: display.id, revision: publication.revision,
    mediaRevision: publication.mediaRevision ?? publication.revision,
    purpose: publication.purpose ?? "content", notice: {
      ...notice,
      ...(noticeImage ? { image: { url: `/api/player/v1/media/${noticeImage.id}`, mimeType: noticeImage.mimeType, size: noticeImage.size, sha256: noticeImage.sha256 } } : {}),
    },
    visualContractVersion: 1, identity: {
      ...publication.identity,
      ...(identityLogo ? { logo: { url: `/api/player/v1/media/${identityLogo.id}`, mimeType: identityLogo.mimeType, size: identityLogo.size, sha256: identityLogo.sha256 } } : {}),
    },
    publishedAt: publication.publishedAt, orientation: publication.orientation,
    layout: { type: publication.layoutType ?? "fullscreen" }, regions: { main: { kind: "playlist" } },
    widgets: publication.widgets ?? [], queue: publication.queue,
    playlist: { loop: true, items: publication.items.map((item, order) => ({ id: item.id, order, type: item.media.kind, fitMode: item.fitMode ?? "contain", transition: item.transition ?? "none", transitionDurationMs: item.transitionDurationMs ?? 500, media: { url: `/api/player/v1/media/${item.media.id}`, mimeType: item.media.mimeType, size: item.media.size, sha256: item.media.sha256 }, ...(item.media.kind === "video" ? {} : { durationSeconds: item.durationSeconds ?? 10 }) })) },
  }, { headers: { "Cache-Control": "no-store", ETag: `"display-${display.id}-${publication.revision}"` } });
}
