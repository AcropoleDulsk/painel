export type CachedMediaIdentity = {
  id: string;
  localUri: string;
  media: { sha256: string; size: number; mimeType: string };
};

export type ExpectedMediaIdentity = {
  id: string;
  localUri: string;
  media: { sha256: string; size: number; mimeType: string };
};

/** A previous publication is admitted here only after its files were validated. */
export function canReuseValidatedMedia(
  previous: CachedMediaIdentity | undefined,
  expected: ExpectedMediaIdentity,
) {
  return !!previous &&
    previous.id === expected.id &&
    previous.localUri === expected.localUri &&
    previous.media.sha256 === expected.media.sha256 &&
    previous.media.size === expected.media.size &&
    previous.media.mimeType === expected.media.mimeType;
}
