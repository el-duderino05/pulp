// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadJsEngine } from './js-engine';

const dir = new URL('./fixtures/', import.meta.url);
const engine = loadJsEngine(
  readFileSync(new URL('tiny.aff', dir), 'utf8'),
  readFileSync(new URL('tiny.dic', dir), 'utf8'),
);

describe('js engine on the tiny fixture', () => {
  it('accepts a base word and its suffixed form', () => {
    expect(engine.correct('cat')).toBe(true);
    expect(engine.correct('cats')).toBe(true);
  });
  it('rejects a made-up word', () => {
    expect(engine.correct('zzxqv')).toBe(false);
  });
  it('accepts accented words', () => {
    expect(engine.correct('café')).toBe(true);
  });
  it('suggests the right word for a one-letter typo', () => {
    expect(engine.suggest('cst')).toContain('cat');
  });
});
