// SPDX-License-Identifier: MPL-2.0
import { expect, it, vi } from 'vitest';
import { SnapshotClock } from './snapshotClock';

function clock() {
  let now = 0;
  const onDue = vi.fn();
  const c = new SnapshotClock({ onDue, now: () => now });
  return { c, onDue, advance: (ms: number) => { now += ms; } };
}

it('clock fires after 10 min of active editing', () => {
  const { c, onDue, advance } = clock();
  for (let i = 0; i < 20; i++) {
    advance(30_000);
    c.edited();
  }
  expect(onDue).toHaveBeenCalledTimes(1);
  expect(c.editedSinceSnapshot).toBe(true);
});

it('long pauses count at most 60 s', () => {
  const { c, onDue, advance } = clock();
  for (let i = 0; i < 9; i++) {
    advance(3_600_000);
    c.edited();
  }
  expect(onDue).not.toHaveBeenCalled();
});

it('snapshotTaken clears editedSinceSnapshot and restarts the active time', () => {
  const { c, onDue, advance } = clock();
  expect(c.editedSinceSnapshot).toBe(false);
  for (let i = 0; i < 19; i++) {
    advance(30_000);
    c.edited();
  }
  expect(c.editedSinceSnapshot).toBe(true);
  c.snapshotTaken();
  expect(c.editedSinceSnapshot).toBe(false);
  advance(30_000);
  c.edited(); // would have been the 20th edit
  expect(onDue).not.toHaveBeenCalled();
});
