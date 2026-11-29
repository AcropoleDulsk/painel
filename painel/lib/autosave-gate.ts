/** Serializes autosave cycles and suppresses already-published snapshots. */
export class AutosaveGate {
  private active = false;
  private publishedFingerprint: string | null = null;

  shouldSkip(fingerprint: string) {
    return fingerprint === this.publishedFingerprint;
  }

  tryStart() {
    if (this.active) return false;
    this.active = true;
    return true;
  }

  complete(fingerprint: string) {
    this.publishedFingerprint = fingerprint;
  }

  finish() {
    this.active = false;
  }
}
