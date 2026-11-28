// SPDX-License-Identifier: MPL-2.0

// Counts active editing time, not wall time: a gap between two edits counts at most gapCapMs.
export class SnapshotClock {
  private active = 0;
  private last: number;
  private dirty = false;
  private readonly now: () => number;
  private readonly activeMs: number;
  private readonly gapCapMs: number;
  private readonly onDue: () => void;

  constructor(opts: { onDue: () => void; now?: () => number; activeMs?: number; gapCapMs?: number }) {
    this.onDue = opts.onDue;
    this.now = opts.now ?? Date.now;
    this.activeMs = opts.activeMs ?? 600_000;
    this.gapCapMs = opts.gapCapMs ?? 60_000;
    this.last = this.now();
  }

  edited(): void {
    const n = this.now();
    this.active += Math.min(n - this.last, this.gapCapMs);
    this.last = n;
    this.dirty = true;
    if (this.active >= this.activeMs) {
      this.active = 0;
      this.onDue();
    }
  }

  get editedSinceSnapshot(): boolean {
    return this.dirty;
  }

  // Any snapshot (timer, close or named) starts the next 10 minutes from zero.
  snapshotTaken(): void {
    this.dirty = false;
    this.active = 0;
  }
}
