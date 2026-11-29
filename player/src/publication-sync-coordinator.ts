export type PublicationSyncRun = (signal: AbortSignal) => Promise<unknown>;
type Job = { association: string; revision: number; key: string; run: PublicationSyncRun; controller: AbortController };

/** Bounded, revision-aware preparation queue. A second slot lets the newest
 * revision supersede one native download that cannot be physically aborted. */
export class PublicationSyncCoordinator {
  private readonly active = new Map<string, Job>();
  private readonly pending = new Map<string, Job>();
  private readonly newest = new Map<string, number>();
  private drainScheduled = false;
  private readonly maximumConcurrent: number;
  constructor(maximumConcurrent = 2) { this.maximumConcurrent = maximumConcurrent; }

  signal(association: string, revision: number, run: PublicationSyncRun): boolean {
    const key = `${association}|${revision}`;
    if (this.active.has(key) || [...this.pending.values()].some((job) => job.key === key)) return false;
    if (revision < (this.newest.get(association) ?? -1)) return false;
    this.newest.set(association, revision);
    this.pending.get(association)?.controller.abort("superseded");
    this.pending.set(association, { association, revision, key, run, controller: new AbortController() });
    this.scheduleDrain();
    return true;
  }
  isLatest(association: string, revision: number) { return this.newest.get(association) === revision; }
  cancelAssociation(association: string) {
    this.pending.get(association)?.controller.abort("association-cancelled");
    this.pending.delete(association);
    for (const job of this.active.values()) if (job.association === association) job.controller.abort("association-cancelled");
  }
  debugSnapshot() { return { active: this.active.size, pending: this.pending.size }; }
  private scheduleDrain() {
    if (this.drainScheduled) return;
    this.drainScheduled = true;
    queueMicrotask(() => { this.drainScheduled = false; this.drain(); });
  }
  private drain() {
    while (this.active.size < this.maximumConcurrent && this.pending.size) {
      const job = [...this.pending.values()].sort((a, b) => b.revision - a.revision)[0];
      this.pending.delete(job.association);
      if (job.controller.signal.aborted) continue;
      this.active.set(job.key, job);
      let operation: Promise<unknown>;
      try { operation = Promise.resolve(job.run(job.controller.signal)); }
      catch (error) { operation = Promise.reject(error); }
      void operation.then(() => this.finish(job), () => this.finish(job));
    }
  }
  private finish(job: Job) { this.active.delete(job.key); this.scheduleDrain(); }
}
