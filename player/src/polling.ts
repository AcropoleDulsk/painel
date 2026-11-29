export type PollOutcome = "success" | "content-unavailable" | "network-error";

export type PollScheduler = {
  set(callback: () => void, delayMs: number): unknown;
  clear(timer: unknown): void;
};

const defaultScheduler: PollScheduler = {
  set: (callback, delayMs) => setTimeout(callback, delayMs),
  clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

export type PollLoopOptions = {
  intervalMs: number;
  maxBackoffMs: number;
  task: (signal: AbortSignal) => Promise<PollOutcome>;
  scheduler?: PollScheduler;
};

/** A single-owner, non-overlapping async poll loop. */
export class PollLoop {
  private readonly options: PollLoopOptions;
  private generation = 0;
  private timer: unknown;
  private controller: AbortController | null = null;
  private running = false;
  private failures = 0;
  private readonly scheduler: PollScheduler;

  constructor(options: PollLoopOptions) {
    this.options = options;
    this.scheduler = options.scheduler ?? defaultScheduler;
  }

  start(immediate = true) {
    this.stop();
    this.failures = 0;
    const generation = this.generation;
    this.schedule(generation, immediate ? 0 : this.options.intervalMs);
  }

  stop() {
    this.generation += 1;
    if (this.timer !== undefined) this.scheduler.clear(this.timer);
    this.timer = undefined;
    this.controller?.abort();
    this.controller = null;
  }

  isRunning() {
    return this.running;
  }

  private schedule(generation: number, delayMs: number) {
    if (generation !== this.generation) return;
    this.timer = this.scheduler.set(() => void this.run(generation), delayMs);
  }

  private async run(generation: number) {
    if (generation !== this.generation) return;
    if (this.running) {
      this.schedule(generation, 10);
      return;
    }
    this.timer = undefined;
    this.running = true;
    const controller = new AbortController();
    this.controller = controller;
    let outcome: PollOutcome = "network-error";
    try {
      outcome = await this.options.task(controller.signal);
    } catch {
      outcome = "network-error";
    } finally {
      if (this.controller === controller) this.controller = null;
      this.running = false;
    }
    if (generation !== this.generation) return;
    this.failures = outcome === "network-error" ? this.failures + 1 : 0;
    const delay =
      outcome === "network-error"
        ? Math.min(
            this.options.maxBackoffMs,
            this.options.intervalMs * 2 ** Math.min(this.failures - 1, 8),
          )
        : this.options.intervalMs;
    this.schedule(generation, delay);
  }
}
