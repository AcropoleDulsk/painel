import {
  closeSync,
  fsyncSync,
  openSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";

export type DurableFileOperations = {
  open: typeof openSync;
  write: typeof writeFileSync;
  flush: typeof fsyncSync;
  close: typeof closeSync;
  rename: typeof renameSync;
  unlink: typeof unlinkSync;
};

const nativeOperations: DurableFileOperations = {
  open: openSync,
  write: writeFileSync,
  flush: fsyncSync,
  close: closeSync,
  rename: renameSync,
  unlink: unlinkSync,
};

type DurableReplaceOptions = {
  platform?: NodeJS.Platform;
  operations?: DurableFileOperations;
  temporarySuffix?: string;
};

export function durableReplace(
  target: string,
  contents: string | NodeJS.ArrayBufferView,
  options: DurableReplaceOptions = {},
) {
  const operations = options.operations ?? nativeOperations;
  const platform = options.platform ?? process.platform;
  const suffix = options.temporarySuffix ?? `${process.pid}.${randomBytes(6).toString("hex")}`;
  const temporary = `${target}.${suffix}.tmp`;
  let descriptor: number | undefined;
  let renamed = false;

  try {
    // poka-yoke: Windows FlushFileBuffers requires a GENERIC_WRITE handle; never
    // reopen the completed temporary as read-only before fsync. [control]
    descriptor = operations.open(temporary, "wx", 0o600);
    operations.write(descriptor, contents);
    operations.flush(descriptor);
    operations.close(descriptor);
    descriptor = undefined;

    operations.rename(temporary, target);
    renamed = true;

    // Persist the directory entry on POSIX. Node/Win32 does not expose a
    // directory handle compatible with fsync/FlushFileBuffers.
    if (platform !== "win32") {
      const directoryDescriptor = operations.open(path.dirname(target), "r");
      try {
        operations.flush(directoryDescriptor);
      } finally {
        operations.close(directoryDescriptor);
      }
    }
  } catch (error) {
    if (descriptor !== undefined) {
      try { operations.close(descriptor); } catch { /* preserve the originating I/O error */ }
    }
    if (!renamed) {
      try { operations.unlink(temporary); }
      catch (cleanupError) {
        if ((cleanupError as NodeJS.ErrnoException).code !== "ENOENT")
          console.error("DURABLE_TEMP_CLEANUP_FAILED", { temporary, cleanupError });
      }
    }
    throw error;
  }
}
