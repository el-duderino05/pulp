// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { buildCorpus, words } from './text';

describe('words', () => {
  it('keeps an apostrophe inside one word (Intl.Segmenter, Node 26)', () => {
    expect(words('Olá, mundo — l’homme!', 'pt-PT')).toEqual(['Olá', 'mundo', 'l’homme']);
    expect(words("l'homme", 'fr-FR')).toEqual(["l'homme"]);
  });

  it('returns NFC text', () => {
    expect(words('caf' + 'e\u0301', 'fr-FR')).toEqual(['café']);
  });
});

describe('buildCorpus', () => {
  const text = 'The cat sat. A dog ran home! Birds sing in spring. Nobody knows why.';

  it('returns exactly target words, deterministically', () => {
    const a = buildCorpus(text, 'en-US', 1000);
    expect(a.length).toBe(1000);
    expect(buildCorpus(text, 'en-US', 1000)).toEqual(a);
  });
});
