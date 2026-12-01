// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { runGate, type Gate, type SpellEngine } from './gate';

const gate: Gate = { accept: ['hello'], reject: ['teh'], suggest: { teh: 'the' } };

const fake = (known: string[], sugg: Record<string, string[]> = {}): SpellEngine => ({
  correct: (w) => known.includes(w),
  suggest: (w) => sugg[w] ?? [],
});

describe('runGate', () => {
  it('fails when an accepted word is rejected', () => {
    const r = runGate(fake([], { teh: ['the'] }), gate);
    expect(r.passed).toBe(false);
    expect(r.failures).toContain('accept: "hello" was rejected');
  });

  it('fails when a rejected word is accepted', () => {
    const r = runGate({ correct: () => true, suggest: () => ['the'] }, gate);
    expect(r.passed).toBe(false);
    expect(r.failures).toContain('reject: "teh" was accepted');
  });

  it('passes when the engine matches the gate', () => {
    const r = runGate(fake(['hello'], { teh: ['the'] }), gate);
    expect(r).toEqual({ passed: true, failures: [] });
  });

  it('fails when the expected correction is not in the top 5', () => {
    const r = runGate(fake(['hello'], { teh: ['a', 'b', 'c', 'd', 'e', 'the'] }), gate);
    expect(r.passed).toBe(false);
    expect(r.failures.some((f) => f.startsWith('suggest:'))).toBe(true);
  });
});
