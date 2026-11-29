/** Content-addressed, bounded single-flight executor used by downloads/hashes. */
export class MediaJobRegistry<T> {
  private readonly inFlight = new Map<string, Promise<T>>();
  private readonly waiting: Array<() => void> = [];
  private workers = 0;
  constructor(privateMaximum = 2) { this.maximum = privateMaximum; }
  private readonly maximum: number;

  run(key: string, task: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key);
    if (existing) return existing;
    const operation = (async () => {
      if (this.workers >= this.maximum) await new Promise<void>((resolve) => this.waiting.push(resolve));
      this.workers += 1;
      try { return await task(); }
      finally { this.workers -= 1; this.waiting.shift()?.(); }
    })();
    this.inFlight.set(key, operation);
    void operation.finally(() => { if (this.inFlight.get(key) === operation) this.inFlight.delete(key); }).catch(() => undefined);
    return operation;
  }
  debugSnapshot() { return { inFlight: this.inFlight.size, workers: this.workers, waiting: this.waiting.length }; }
}
