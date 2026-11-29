/** Serializes work and retains the newest value submitted while work is active. */
export class CoalescingRunner<T> {
  private pending: T | undefined;
  private draining: Promise<void> | null = null;
  private readonly execute: (value: T) => Promise<void>;

  constructor(execute: (value: T) => Promise<void>) {
    this.execute = execute;
  }

  run(value: T): Promise<void> {
    this.pending = value;
    if (!this.draining) {
      const operation = this.drain();
      this.draining = operation;
      void operation.finally(() => {
        if (this.draining === operation) this.draining = null;
        if (this.pending !== undefined) void this.run(this.pending);
      });
    }
    return this.draining!;
  }

  private async drain() {
    while (this.pending !== undefined) {
      const value = this.pending;
      this.pending = undefined;
      await this.execute(value);
    }
  }
}
