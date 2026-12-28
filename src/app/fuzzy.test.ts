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

  it('matches letters that stand apart when every run of them begins a word', () => {
    expect(marked('anfer', 'Ana Ferreira')).toEqual(['An', 'Fer']);
    expect(marked('an fer', 'Ana Ferreira')).toEqual(['An', 'Fer']);
    expect(fuzzyMatch('feran', 'Ana Ferreira')).toBeNull();
    expect(fuzzyMatch('rui', 'Harbour lights')).toBeNull();
    expect(fuzzyMatch('anrei', 'Ana Ferreira')).toBeNull();
  });

  it('finds such runs also when the first or the longest try leads nowhere', () => {
    expect(marked('anfe', 'Ana Nf Fe')).toEqual(['An', 'Fe']);
    expect(marked('anfe', 'An Anf E')).toEqual(['Anf', 'E']); // not the first word
    expect(marked('anfe', 'Anf Fe')).toEqual(['An', 'Fe']); // not the longest run
  });

  it('gives up quickly on a text of many like words', () => {
    expect(fuzzyMatch(`${'a'.repeat(60)}b`, 'aaa '.repeat(60))).toBeNull();
  });

  it('start of the text beats start of a word, then the inside of a word, then the starts of words', () => {
    const scores = ['Ana Ferreira', '5 · Ana alone', 'Banana', 'A new age'].map((text) => score('ana', text));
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

it('matches scattered words with letters outside the basic plane', () => {
  expect(fuzzyMatch('a𝐛', 'Ana 𝐛ell')).not.toBeNull();
});
