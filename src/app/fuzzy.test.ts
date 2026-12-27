// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { fuzzyMatch } from './fuzzy';

/** The matched pieces of `text`, as the list shows them. */
const marked = (query: string, text: string) => fuzzyMatch(query, text)?.marks.map(([from, to]) => text.slice(from, to));
const score = (query: string, text: string) => fuzzyMatch(query, text)!.score;

describe('fuzzyMatch', () => {
  it('ignores accents and case, however the accent is stored', () => {
    expect(marked('ines', 'Inês Santana')).toEqual(['Inês']);
    expect(marked('INÊS', 'ines')).toEqual(['ines']);
    const apart = 'Inês Santana'.normalize('NFD');
    expect(marked('ines', apart)).toEqual(['Inês'.normalize('NFD')]);
    expect(marked('ine', apart)).toEqual(['Inê'.normalize('NFD')]);
  });

  it('matches letters in order but apart', () => {
    expect(marked('anfer', 'Ana Ferreira')).toEqual(['An', 'Fer']);
    expect(fuzzyMatch('feran', 'Ana Ferreira')).toBeNull();
  });

  it('start of the text beats start of a word, then the inside of a word, then scattered letters', () => {
    const scores = ['Ana Ferreira', '5 · Ana alone', 'Banana', 'A new day'].map((text) => score('ana', text));
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(new Set(scores).size).toBe(4);
  });

  it('prefers the start of a later word to the inside of an earlier one', () => {
    expect(fuzzyMatch('an', 'Joana Andrade')!.marks).toEqual([[6, 8]]);
  });

  it('says null when letters are missing', () => {
    expect(fuzzyMatch('xyz', 'Ana Ferreira')).toBeNull();
    expect(fuzzyMatch('ana', '')).toBeNull();
  });

  it('an empty query matches everything equally', () => {
    expect(fuzzyMatch('  ', 'Ana')).toEqual({ score: 0, marks: [] });
    expect(fuzzyMatch('', '')).toEqual({ score: 0, marks: [] });
  });

  it('marks count in the original text, also after an emoji', () => {
    expect(fuzzyMatch('cais', '🌊 Cais')!.marks).toEqual([[3, 7]]);
  });
});
