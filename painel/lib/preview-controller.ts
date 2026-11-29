export type PreviewMediaKind = "image" | "gif" | "video";
export type PreviewEntry = {
  id: string;
  kind: PreviewMediaKind;
  durationMs?: number;
};
export type PreviewState = {
  currentIndex: number;
  playing: boolean;
  remainingMs: number | null;
  transitionKey: number;
};
type Scheduler = {
  now: () => number;
  set: (callback: () => void, delay: number) => unknown;
  clear: (timer: unknown) => void;
};
type Listener = (state: PreviewState) => void;

const browserScheduler: Scheduler = {
  now: () => performance.now(),
  set: (callback, delay) => window.setTimeout(callback, delay),
  clear: (timer) => window.clearTimeout(timer as number),
};

export class PreviewController {
  private entries: PreviewEntry[];
  private scheduler: Scheduler;
  private listener: Listener;
  private timer: unknown = null;
  private startedAt = 0;
  private state: PreviewState;

  constructor(
    entries: PreviewEntry[],
    listener: Listener,
    scheduler: Scheduler = browserScheduler,
  ) {
    this.entries = entries;
    this.listener = listener;
    this.scheduler = scheduler;
    this.state = {
      currentIndex: 0,
      playing: false,
      remainingMs: this.durationAt(0),
      transitionKey: 0,
    };
  }

  snapshot() {
    return this.state;
  }
  update(entries: PreviewEntry[]) {
    const currentId = this.entries[this.state.currentIndex]?.id;
    this.clearTimer();
    this.entries = entries;
    const found = currentId
      ? entries.findIndex((entry) => entry.id === currentId)
      : -1;
    const currentIndex = entries.length
      ? found >= 0
        ? found
        : Math.min(this.state.currentIndex, entries.length - 1)
      : 0;
    this.state = {
      ...this.state,
      currentIndex,
      remainingMs: this.durationAt(currentIndex),
    };
    if (!entries.length) this.state.playing = false;
    this.emit();
    this.schedule();
  }
  play() {
    if (!this.entries.length || this.state.playing) return;
    this.state = { ...this.state, playing: true };
    this.emit();
    this.schedule();
  }
  pause() {
    if (!this.state.playing) return;
    const entry = this.entries[this.state.currentIndex];
    const remainingMs =
      entry?.kind === "video"
        ? null
        : Math.max(
            0,
            (this.state.remainingMs ??
              this.durationAt(this.state.currentIndex) ??
              0) -
              (this.scheduler.now() - this.startedAt),
          );
    this.clearTimer();
    this.state = { ...this.state, playing: false, remainingMs };
    this.emit();
  }
  toggle() {
    if (this.state.playing) this.pause();
    else this.play();
  }
  next() {
    this.go(this.state.currentIndex + 1, this.state.playing);
  }
  previous() {
    this.go(this.state.currentIndex - 1, this.state.playing);
  }
  restart() {
    this.go(0, true);
  }
  setOperational(index: number, playing: boolean) {
    this.go(index, playing);
  }
  mediaEnded() {
    if (this.state.playing) this.go(this.state.currentIndex + 1, true);
  }
  dispose() {
    this.clearTimer();
  }

  private go(index: number, playing: boolean) {
    this.clearTimer();
    const count = this.entries.length;
    const currentIndex = count ? (index + count) % count : 0;
    this.state = {
      currentIndex,
      playing: count ? playing : false,
      remainingMs: this.durationAt(currentIndex),
      transitionKey: this.state.transitionKey + 1,
    };
    this.emit();
    this.schedule();
  }
  private durationAt(index: number) {
    const entry = this.entries[index];
    return entry && entry.kind !== "video"
      ? (entry.durationMs ?? 10_000)
      : null;
  }
  private schedule() {
    const entry = this.entries[this.state.currentIndex];
    if (!this.state.playing || !entry || entry.kind === "video") return;
    const delay =
      this.state.remainingMs ?? this.durationAt(this.state.currentIndex) ?? 0;
    this.startedAt = this.scheduler.now();
    this.timer = this.scheduler.set(() => {
      this.timer = null;
      this.go(this.state.currentIndex + 1, true);
    }, delay);
  }
  private clearTimer() {
    if (this.timer !== null) this.scheduler.clear(this.timer);
    this.timer = null;
  }
  private emit() {
    this.listener(this.state);
  }
}
