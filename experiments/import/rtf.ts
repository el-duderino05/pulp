// SPDX-License-Identifier: MPL-2.0
import type { PulpNode } from '../../src/markdown';
import { DEFAULT_LIMITS, ImportError, type ImportResult, type Limits } from './types';

/** Groups whose content is not body text. A `\*` group is skipped too. */
const DESTINATIONS = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr',
  'footerf', 'footnote', 'annotation', 'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'themedata', 'datastore',
  'latentstyles', 'xmlnstbl', 'colorschememapping', 'private', 'shpinst', 'shprslt', 'object', 'fldinst', 'bkmkstart', 'bkmkend',
]);

const LABELS: Record<number, string> = { 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 10000: 'macintosh', 65001: 'utf-8' };

function decoder(cp: number): TextDecoder {
  try {
    return new TextDecoder(LABELS[cp] ?? `windows-${cp}`);
  } catch {
    return new TextDecoder('windows-1252');
  }
}

interface Group {
  uc: number;
  skip: boolean;
}

export function importRtf(bytes: Uint8Array, limits: Limits = DEFAULT_LIMITS): ImportResult {
  const head = String.fromCharCode(...bytes.subarray(0, 5));
  if (head !== '{\\rtf') throw new ImportError('malformed', 'missing {\\rtf header');

  const blocks: PulpNode[] = [];
  let line = '';
  let dec = decoder(1252);
  let pending: number[] = []; // bytes of one multi-byte character, flushed on the next token
  let skipChars = 0; // fallback characters still to drop after a \uN
  const stack: Group[] = [];
  let cur: Group = { uc: 1, skip: false };

  const flush = () => {
    if (pending.length > 0 && !cur.skip) line += dec.decode(Uint8Array.from(pending));
    pending = [];
  };
  const endParagraph = () => {
    flush();
    blocks.push(line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' });
    line = '';
  };
  const hex = (c: number) => ((c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102));

  // Iterative, so nesting depth never uses the call stack.
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i];
    if (c === 0x7b) {
      flush();
      if (stack.length >= limits.maxDepth) throw new ImportError('malformed', 'groups nested too deeply');
      stack.push(cur);
      cur = { ...cur };
    } else if (c === 0x7d) {
      flush();
      const prev = stack.pop();
      if (!prev) throw new ImportError('malformed', 'unbalanced }');
      cur = prev;
    } else if (c === 0x5c) {
      const n = bytes[++i];
      if (n === undefined) throw new ImportError('malformed', 'dangling backslash');
      if (n === 0x27) {
        // \'hh
        if (i + 2 >= bytes.length || !hex(bytes[i + 1]) || !hex(bytes[i + 2])) throw new ImportError('malformed', 'bad \\\' escape');
        const b = parseInt(String.fromCharCode(bytes[i + 1], bytes[i + 2]), 16);
        i += 2;
        if (skipChars > 0) skipChars--;
        else pending.push(b);
      } else if ((n >= 65 && n <= 90) || (n >= 97 && n <= 122)) {
        flush();
        let word = String.fromCharCode(n);
        while (i + 1 < bytes.length && ((bytes[i + 1] >= 65 && bytes[i + 1] <= 90) || (bytes[i + 1] >= 97 && bytes[i + 1] <= 122))) word += String.fromCharCode(bytes[++i]);
        let num = '';
        if (bytes[i + 1] === 0x2d) num += String.fromCharCode(bytes[++i]);
        while (i + 1 < bytes.length && bytes[i + 1] >= 48 && bytes[i + 1] <= 57) num += String.fromCharCode(bytes[++i]);
        if (bytes[i + 1] === 0x20) i++; // the one delimiter space belongs to the control word
        const value = num === '' || num === '-' ? undefined : parseInt(num, 10);
        if (stack.length === 1 && word === 'ansicpg' && value !== undefined) dec = decoder(value);
        else if (word === 'uc' && value !== undefined) cur.uc = Math.max(0, value);
        else if (word === 'u' && value !== undefined) {
          if (!cur.skip) line += String.fromCharCode(value < 0 ? value + 65536 : value);
          skipChars = cur.uc;
        } else if (word === 'par') endParagraph();
        else if (DESTINATIONS.has(word)) cur.skip = true;
      } else if (n === 0x2a) {
        flush();
        cur.skip = true; // \* marks an optional destination; none is body text
      } else if (n === 0x5c || n === 0x7b || n === 0x7d) {
        flush();
        if (skipChars > 0) skipChars--;
        else if (!cur.skip) line += String.fromCharCode(n);
      } else if (n === 0x7e) {
        flush();
        if (!cur.skip) line += ' ';
      }
    } else if (c === 0x0d || c === 0x0a) {
      // line breaks in the source are not text
    } else if (c < 0x80) {
      flush();
      if (skipChars > 0) skipChars--;
      else if (!cur.skip) line += String.fromCharCode(c);
    } else if (skipChars > 0) skipChars--;
    else pending.push(c);
  }
  if (stack.length !== 0) throw new ImportError('malformed', 'unbalanced {');
  flush();
  if (line) endParagraph();
  return { doc: { type: 'doc', content: blocks }, report: [] };
}
