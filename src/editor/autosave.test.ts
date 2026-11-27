// SPDX-License-Identifier: MPL-2.0
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnsupportedContentError } from '../markdown';
import { Autosaver, type SaveState } from './autosave';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function make(over: Partial<ConstructorParameters<typeof Autosaver>[0]> = {}) {
  const states: SaveState[] = [];
  const save = vi.fn(async (_b: string) => {});
  const serialize = vi.fn(() => 'text');
  const onState = vi.fn((s: SaveState) => void states.push(s));
  const a = new Autosaver({ save, serialize, onState, ...over });
  return { a, save, serialize, onState, states };
}

describe('Autosaver', () => {
  it('saves 2 s after the last edit, once', async () => {
    const { a, save } = make();
    a.edited();
    await vi.advanceTimersByTimeAsync(1000);
    a.edited();
    await vi.advanceTimersByTimeAsync(500);
    a.edited();
    await vi.advanceTimersByTimeAsync(1999);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(a.dirty).toBe(false);
  });

  it('serialize runs only when saving', async () => {
    const { a, serialize } = make();
    a.edited();
    a.edited();
    expect(serialize).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(serialize).toHaveBeenCalledTimes(1);
  });

  it('save targets the document it was edited in', async () => {
    const A = make({ serialize: () => 'text A' });
    const B = make({ serialize: () => 'text B' });
    A.a.edited();
    expect(await A.a.flush()).toBe(true);
    A.a.dispose();
    await vi.advanceTimersByTimeAsync(10000);
    expect(A.save).toHaveBeenCalledWith('text A');
    expect(B.save).not.toHaveBeenCalled();
  });

  it('edit during save stays not saved and is saved next', async () => {
    let text = 'one';
    const save = vi.fn((_b: string) => new Promise<void>((r) => setTimeout(r, 500)));
    const { a, states } = make({ save, serialize: () => text });
    a.edited();
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledWith('one');
    await vi.advanceTimersByTimeAsync(200);
    text = 'two';
    a.edited();
    await vi.advanceTimersByTimeAsync(300);
    expect(states[states.length - 1]).toBe('unsaved');
    expect(a.dirty).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(save).toHaveBeenLastCalledWith('two');
    expect(states[states.length - 1]).toBe('saved');
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('failure keeps dirty and retries', async () => {
    const err = { code: 'Locked' };
    const save = vi.fn().mockRejectedValueOnce(err).mockResolvedValue(undefined);
    const { a, onState, states } = make({ save });
    a.edited();
    await vi.advanceTimersByTimeAsync(2000);
    expect(onState).toHaveBeenCalledWith('failed', err);
    expect(a.dirty).toBe(true);
    await vi.advanceTimersByTimeAsync(4999);
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(2);
    expect(states[states.length - 1]).toBe('saved');
    expect(a.dirty).toBe(false);
  });

  it('an edit after a failure replaces the retry with the normal debounce', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(undefined);
    const { a } = make({ save });
    a.edited();
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(1000);
    a.edited();
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10000);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('serializer refusal is a failure and nothing is written', async () => {
    const err = new UnsupportedContentError('nope');
    const { a, save, onState } = make({
      serialize: () => {
        throw err;
      },
    });
    a.edited();
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
    expect(onState).toHaveBeenLastCalledWith('failed', err);
    expect(a.dirty).toBe(true);
  });

  it('flush saves immediately and resolves true; resolves false while failing', async () => {
    const { a, save } = make();
    a.edited();
    expect(await a.flush()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10000);
    expect(save).toHaveBeenCalledTimes(1);

    const bad = make({ save: vi.fn().mockRejectedValue(new Error('x')) });
    bad.a.edited();
    expect(await bad.a.flush()).toBe(false);
    expect(bad.a.dirty).toBe(true);
  });

  it('flush waits for an in-flight save, then saves newer text', async () => {
    let text = 'one';
    const save = vi.fn((_b: string) => new Promise<void>((r) => setTimeout(r, 500)));
    const { a } = make({ save, serialize: () => text });
    a.edited();
    await vi.advanceTimersByTimeAsync(2000);
    text = 'two';
    a.edited();
    const p = a.flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith('two');
    expect(a.dirty).toBe(false);
  });

  it('a timer armed during a save cannot fire after a clean flush', async () => {
    let text = 'one';
    const save = vi.fn((_b: string) => new Promise<void>((r) => setTimeout(r, 500)));
    const { a, states } = make({ save, serialize: () => text });
    a.edited();
    await vi.advanceTimersByTimeAsync(2000);
    text = 'two';
    a.edited();
    const p = a.flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toBe(true);
    await vi.advanceTimersByTimeAsync(30000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(states[states.length - 1]).toBe('saved');
  });

  it('serializer refusal goes straight to failed, without saving', async () => {
    const { a, states } = make({
      serialize: () => {
        throw new Error('no');
      },
    });
    a.edited();
    await vi.advanceTimersByTimeAsync(2000);
    expect(states).toEqual(['unsaved', 'failed']);
  });

  it('dispose never saves', async () => {
    const { a, save } = make();
    a.edited();
    a.dispose();
    await vi.advanceTimersByTimeAsync(20000);
    expect(save).not.toHaveBeenCalled();
  });

  it('dispose during a save stays silent afterwards', async () => {
    const save = vi.fn((_b: string) => new Promise<void>((r) => setTimeout(r, 500)));
    const { a, onState } = make({ save });
    a.edited();
    await vi.advanceTimersByTimeAsync(2000);
    const calls = onState.mock.calls.length;
    a.dispose();
    await vi.advanceTimersByTimeAsync(20000);
    expect(onState.mock.calls.length).toBe(calls);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
