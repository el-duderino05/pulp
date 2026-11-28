// SPDX-License-Identifier: MPL-2.0
export type SaveState = 'saved' | 'unsaved' | 'saving' | 'failed';

interface Options {
  save: (body: string) => Promise<void>; // bound to one project + document id at construction
  serialize: () => string; // throws UnsupportedContentError when it can't
  onState: (s: SaveState, error?: unknown) => void;
  delayMs?: number;
  retryMs?: number;
}

/** Debounced autosave for one open document. Pure TS, no React. */
export class Autosaver {
  private edits = 0; // bumped on every edit
  private saved = 0; // the edit count the last successful save covered
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inFlight: Promise<boolean> | undefined;
  private disposed = false;
  private readonly delayMs: number;
  private readonly retryMs: number;

  constructor(private readonly o: Options) {
    this.delayMs = o.delayMs ?? 2000;
    this.retryMs = o.retryMs ?? 5000;
  }

  get dirty(): boolean {
    return this.edits !== this.saved;
  }

  edited(): void {
    if (this.disposed) return;
    this.edits++;
    this.schedule(this.delayMs);
    this.o.onState('unsaved');
  }

  /** Saves now if dirty. True only when the document is clean afterwards. */
  async flush(): Promise<boolean> {
    this.clearTimer();
    for (;;) {
      while (this.inFlight) await this.inFlight;
      if (this.disposed || !this.dirty) return !this.dirty;
      if (!(await this.attempt())) return false;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
  }

  private clearTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(ms: number): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.inFlight && this.dirty) void this.attempt(); // an in-flight save reschedules itself
    }, ms);
  }

  private attempt(): Promise<boolean> {
    const p = this.run().finally(() => (this.inFlight = undefined));
    this.inFlight = p;
    return p;
  }

  private async run(): Promise<boolean> {
    const n = this.edits;
    try {
      const body = this.o.serialize();
      this.o.onState('saving');
      await this.o.save(body);
    } catch (e) {
      if (!this.disposed) {
        this.o.onState('failed', e);
        if (!this.timer) this.schedule(this.retryMs); // an edit's debounce stays
      }
      return false;
    }
    this.saved = n;
    if (this.disposed) return true;
    if (this.edits === n) {
      this.clearTimer();
      this.o.onState('saved');
    } else {
      this.o.onState('unsaved');
      if (!this.timer) this.schedule(this.delayMs);
    }
    return true;
  }
}
