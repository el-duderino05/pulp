// SPDX-License-Identifier: MPL-2.0
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { cleanHref, itemIdOf, writeHref } from './href';

const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

describe('link addresses', () => {
  test('itemIdOf reads the whole ID of an item link only', () => {
    expect(itemIdOf(`pulp:${ID}`)).toBe(ID);
    for (const other of [`pulp:${ID}0`, `pulp:${ID.toLowerCase()}`, `pulp:8${ID.slice(1)}`, `PULP:${ID}`, `https://e.org/${ID}`]) {
      expect(itemIdOf(other)).toBeNull();
    }
  });

  test('cleanHref keeps items, web pages and mail, and refuses the rest', () => {
    expect(cleanHref(`pulp:${ID}`)).toBe(`pulp:${ID}`);
    expect(cleanHref('mailto:a@e.org')).toBe('mailto:a@e.org');
    for (const bad of ['pulp:123', 'pulp:', 'file:///x', 'javascript:alert(1)', 'data:text/html,x', '/wiki/x', 'ftp://a', 'tel:1', 'https://', ''])
      expect(cleanHref(bad)).toBeNull();
    expect(cleanHref(' https://e.org/a b<c>\\ ')).toBe('https://e.org/a%20b%3Cc%3E%5C');
    expect(cleanHref('https://pt.wikipedia.org/wiki/Olá')).toBe('https://pt.wikipedia.org/wiki/Olá');
  });

  test('cleaning twice changes nothing, so a saved address is always accepted', () => {
    // `%3C` followed by an accent composes to `%3Ć` only after the `<` is encoded.
    const hard = fc.constantFrom('<', '"', '\\', '\u0301', '\u0327', '\u0338', '\uD800', '\u0000', '\u0085', '\u2028', '\uFEFF', ' ', '%', 'e', 'á', '😀');
    fc.assert(fc.property(fc.array(hard, { minLength: 1 }), (cs) => {
      const once = cleanHref(`https://e.org/${cs.join('')}`)!;
      expect(cleanHref(once)).toBe(once);
      expect(once.normalize('NFC')).toBe(once);
      expect(once).not.toMatch(/[\s\p{Cc}\p{Cs}<>"\\]/u);
    }));
  });

  test('writeHref escapes only what would be read differently', () => {
    expect(writeHref('https://e.org/x_(y)')).toBe('https://e.org/x_(y)');
    expect(writeHref('https://e.org/x)y')).toBe('https://e.org/x\\)y');
    expect(writeHref('https://e.org/x)(y')).toBe('https://e.org/x\\)\\(y');
    expect(writeHref('https://e.org/?a=1&b=2')).toBe('https://e.org/?a=1&b=2');
    expect(writeHref('https://e.org/?a=1&copy=2')).toBe('https://e.org/?a=1&copy=2');
    expect(writeHref('https://e.org/?a&copy;')).toBe('https://e.org/?a\\&copy;');
    expect(writeHref('https://e.org/?a&#38;&#x26;')).toBe('https://e.org/?a\\&#38;\\&#x26;');
    // CommonMark readers give up on brackets nested deeper than 32.
    expect(writeHref(`https://e.org/${'('.repeat(33)}${')'.repeat(33)}`)).toBe(`https://e.org/${'\\('.repeat(33)}${'\\)'.repeat(33)}`);
  });
});
