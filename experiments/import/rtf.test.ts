// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { importRtf } from './rtf';
import { ImportError } from './types';

const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const texts = (s: string) => importRtf(bytes(s)).doc.content?.map((p) => p.content?.map((t) => t.text).join('') ?? '');
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ImportError) return e.code;
    throw e;
  }
  return undefined;
};

describe('importRtf safety limits', () => {
  it('rejects deeply nested groups as malformed, with no stack overflow', () => {
    expect(codeOf(() => importRtf(bytes('{'.repeat(5000))))).toBe('malformed');
    expect(codeOf(() => importRtf(bytes('{\\rtf1' + '{'.repeat(5000))))).toBe('malformed');
  });

  it('rejects input without the {\\rtf header as malformed', () => {
    expect(codeOf(() => importRtf(bytes('plain text')))).toBe('malformed');
    expect(codeOf(() => importRtf(new Uint8Array(0)))).toBe('malformed');
  });

  it('rejects unbalanced groups as malformed', () => {
    expect(codeOf(() => importRtf(bytes('{\\rtf1 hello')))).toBe('malformed');
    expect(codeOf(() => importRtf(bytes('{\\rtf1 hello}}')))).toBe('malformed');
  });
});

describe('importRtf code pages and Unicode', () => {
  it('reads ansicpg1252 hex escapes', () => {
    expect(texts("{\\rtf1\\ansi\\ansicpg1252 caf\\'e9}")).toEqual(['café']);
  });

  it('reads ansicpg1250 hex escapes', () => {
    expect(texts("{\\rtf1\\ansi\\ansicpg1250 \\'9a}")).toEqual(['š']);
  });

  it('reads \\u with the ? fallback skipped', () => {
    expect(texts('{\\rtf1\\ansi\\uc1\\u233?}')).toEqual(['é']);
  });

  it('maps negative \\u values to U+F0B7', () => {
    expect(texts('{\\rtf1\\ansi\\u-3913?}')).toEqual(['']);
  });

  it('skips as many fallback characters as \\ucN says', () => {
    expect(texts("{\\rtf1\\ansi\\uc2\\u233\\'e9\\'e9x}")).toEqual(['éx']);
  });

  it('shell: \\par splits paragraphs and header groups are ignored', () => {
    expect(texts('{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}first\\par second\\par}')).toEqual(['first', 'second']);
  });
});
