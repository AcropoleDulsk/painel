import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";

test("QUEUE_CALL e QUEUE_REPEAT preservam a revisão publicada", async () => {
  const storage = await mkdtemp(path.join(tmpdir(), "painel-queue-revision-"));
  process.env.PAINEL_STORAGE_DIR = storage;
  try {
    const { callQueue, createDisplay, getDisplay, publishDisplay, transitionQueue } =
      await import(`../lib/storage.ts?queue-revision=${Date.now()}`);
    const display = await createDisplay("Fila", "landscape", "queue");
    await publishDisplay(display.id);
    const publishedRevision = (await getDisplay(display.id)).publication.revision;

    await callQueue(display.id, { next: true, location: "Guichê 01" }, "call-action", "call-fingerprint");
    assert.equal((await getDisplay(display.id)).publication.revision, publishedRevision);

    await transitionQueue(display.id, "repeat", "repeat-action", "repeat-fingerprint");
    assert.equal((await getDisplay(display.id)).publication.revision, publishedRevision);
  } finally {
    await rm(storage, { recursive: true, force: true });
    delete process.env.PAINEL_STORAGE_DIR;
  }
});

test("publicação informa mudança de mídia separadamente da revisão editorial", async () => {
  const storage = await mkdtemp(path.join(tmpdir(), "painel-media-revision-"));
  process.env.PAINEL_STORAGE_DIR = storage;
  try {
    const { addMedia, createDisplay, publishDisplay, saveDraft } =
      await import(`../lib/storage.ts?media-revision=${Date.now()}`);
    const png = await sharp({ create: { width: 2, height: 2, channels: 4, background: "#ffffff" } }).png().toBuffer();
    const firstMedia = await addMedia(new File([png], "first.png", { type: "image/png" }));
    const display = await createDisplay("Conteúdo");
    await saveDraft(display.id, {
      orientation: "landscape",
      items: [{ id: "111111111111", mediaId: firstMedia.id, order: 0, durationSeconds: 10, fitMode: "contain", transition: "none", transitionDurationMs: 500 }],
      widgets: [],
    });
    const first = await publishDisplay(display.id);
    assert.equal(first.outbox.payload.mediaChanged, true);
    const mediaRevision = first.display.publication.mediaRevision;

    await saveDraft(display.id, {
      orientation: "portrait",
      items: [{ id: "111111111111", mediaId: firstMedia.id, order: 0, durationSeconds: 20, fitMode: "cover", transition: "fade", transitionDurationMs: 1000 }],
      widgets: [{ id: "clock", type: "clock", region: "overlay", config: {} }],
      notice: { message: "Texto novo" },
    });
    const metadataOnly = await publishDisplay(display.id);
    assert.equal(metadataOnly.outbox.payload.mediaChanged, false);
    assert.equal(metadataOnly.display.publication.mediaRevision, mediaRevision);
  } finally {
    await rm(storage, { recursive: true, force: true });
    delete process.env.PAINEL_STORAGE_DIR;
  }
});
