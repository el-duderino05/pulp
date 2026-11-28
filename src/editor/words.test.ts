// SPDX-License-Identifier: MPL-2.0
import { expect, it } from 'vitest';
import { doc, h, p, raw, t } from '../markdown/test-builders';
import { countWords, wordsLabel } from './words';

it('counts words in text nodes, Portuguese accents and punctuation included', () => {
  expect(countWords(doc(p(t('Olá, mundo! Isto é o Pulp.'))))).toBe(6);
});

it('keeps contractions as one word', () => {
  expect(countWords(doc(p(t("don't stop"))))).toBe(2);
});

it('counts an empty document as 0', () => {
  expect(countWords(doc())).toBe(0);
  expect(countWords(doc(p()))).toBe(0);
});

it("doesn't count a raw block's text", () => {
  expect(countWords(doc(p(t('one two')), raw('three four five')))).toBe(2);
});

it('a word split by formatting is one word, and blocks count separately', () => {
  expect(countWords(doc(h(1, t('Title')), p(t('wor'), t('ld', 'bold'), t(' again'))))).toBe(3);
});

it('formats the count with thousands separators and a singular', () => {
  expect(wordsLabel(1284)).toBe('1,284 words');
  expect(wordsLabel(1)).toBe('1 word');
  expect(wordsLabel(0)).toBe('0 words');
});
