// SPDX-License-Identifier: MPL-2.0
// RTF importer for the Milestone 1a import test. Test bench, not wired into the app.
// Hostile-input limits live in ./limits.ts.
import type { PulpNode } from '../../src/markdown';
import { addText, bit, finishRuns, QUOTE_NAME } from './common';
import { DEFAULT_LIMITS, ImportError, type ImportResult, type Limits, type ReportItem } from './types';

/** Groups whose content is not body text. A `\*` group is skipped too. */
const DESTINATIONS = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr',
  'footerf', 'footnote', 'annotation', 'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'themedata', 'datastore',
  'latentstyles', 'xmlnstbl', 'colorschememapping', 'private', 'shpinst', 'shprslt', 'object', 'fldinst', 'bkmkstart', 'bkmkend',
  'nonshppict', 'listtext', 'pntext', 'pn', 'upr',
]);

/** A group word that stands for one character. */
const SYMBOLS: Record<string, string> = {
  emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”',
  bullet: '•', emspace: ' ', enspace: ' ',
};

const LABELS: Record<number, string> = { 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 10000: 'macintosh', 65001: 'utf-8' };
/** \fcharset values and the code page their bytes are in. 0 and 1 (ANSI, default) follow \ansicpg. */
const CHARSET_CP: Record<number, number> = {
  77: 10000, 128: 932, 129: 949, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250,
};
const HEADING_NAME = /^(heading|t[ií]tulo)\s*([1-9])$/i;
const UNDERLINE = /^ul(d|db|th|w|wave|dash|dashd|dashdd|hwave|ldash|thd|thdash|thdashd|thdashdd|thldash|thwave|hair)?$/;

const decoders = new Map<number, TextDecoder>();
function decoder(cp: number): TextDecoder {
  let d = decoders.get(cp);
  if (!d) {
    try {
      d = new TextDecoder(LABELS[cp] ?? `windows-${cp}`);
    } catch {
      d = new TextDecoder('windows-1252');
    }
    decoders.set(cp, d);
  }
  return d;
}

interface Sink {
  text: string;
  close?: (text: string) => void;
}
interface StyleRec {
  name: string;
  basedOn?: number;
  outline?: number;
  marks: number; // character formatting the style itself defines
}
interface Level {
  nfc: number;
  start: number;
}
interface ListRec {
  id: number;
  levels: Level[];
}
interface Rev {
  kind: 'insertion' | 'deletion';
  item: ReportItem;
  text: string;
}
interface Group {
  uc: number;
  skip: boolean;
  marks: number;
  font?: number;
  sink?: Sink;
  sinkDepth: number;
  rev?: Rev;
  sheet?: boolean; // in \stylesheet
  styleRec?: StyleRec;
  fonttbl?: boolean;
  fontId?: number;
  lt?: boolean; // in \listtable
  list?: ListRec;
  level?: Level;
  lot?: boolean; // in \listoverridetable
  ov?: { id?: number; ls?: number };
  pn?: boolean; // in the old-style \pn list description
  dup?: boolean; // in a second copy of something already read (\nonshppict, \shprslt)
  inShape?: boolean;
  shape?: ReportItem;
}
interface ListInfo {
  kind: 'bullet' | 'ordered';
  level: number;
  start: number;
  key: number;
}
interface OpenList {
  level: number;
  key: number;
  kind: ListInfo['kind'];
  node: PulpNode;
  last?: PulpNode;
}

export function importRtf(bytes: Uint8Array, limits: Limits = DEFAULT_LIMITS): ImportResult {
  if (bytes.length > limits.maxUncompressedBytes) throw new ImportError('tooLarge', 'RTF file too large', 'maxUncompressedBytes');
  const head = String.fromCharCode(...bytes.subarray(0, 5));
  if (head !== '{\\rtf') throw new ImportError('malformed', 'missing {\\rtf header');

  const blocks: PulpNode[] = [];
  const report: ReportItem[] = [];
  const revs: Rev[] = [];
  const styles = new Map<number, StyleRec>();
  const fonts = new Map<number, number>(); // font number -> code page
  const lists = new Map<number, ListRec>(); // \listid -> list
  const lsToList = new Map<number, number>(); // \ls -> \listid
  const quotes = new WeakSet<PulpNode>();
  const listStack: OpenList[] = [];

  let ansi = 1252;
  let defFont: number | undefined;
  let runs: PulpNode[] = [];
  let after: PulpNode[] = []; // text box paragraphs, put after the paragraph that holds them
  let objs = false; // the paragraph being built held an image, note, comment or the like
  let para: { style?: number; outline?: number; ls: number; ilvl: number; intbl: boolean } = { ls: 0, ilvl: 0, intbl: false };
  let pnText: string | undefined; // text of the \listtext or \pntext group of this paragraph
  let pn: { bullet: boolean; start?: number } = { bullet: false };
  let preamble = false; // since the last \pard, no group has opened and no text has come
  let tbl: { item: ReportItem; rows: number; cols: number; tmp: number } | undefined;

  let pending: number[] = []; // bytes of one multi-byte character, flushed on the next token
  let skipChars = 0; // fallback characters still to drop after a \uN
  const stack: Group[] = [];
  let cur: Group = { uc: 1, skip: false, marks: 0, sinkDepth: -1 };

  const emit = (s: string) => {
    if (cur.sink) cur.sink.text += s;
    else if (cur.skip) return;
    else if (cur.rev && (cur.rev.text += s, cur.rev.kind === 'insertion')) objs = true;
    else {
      preamble = false;
      addText(runs, s, cur.marks);
    }
  };
  const flush = () => {
    if (pending.length === 0) return;
    const cp = fonts.get(cur.font ?? defFont ?? -1) ?? ansi;
    const bytesNow = Uint8Array.from(pending);
    pending = [];
    if (cur.sink || !cur.skip) emit(decoder(cp).decode(bytesNow));
  };
  const hex = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
  const inBody = () => !cur.skip && !cur.sink;
  const newSink = (close?: (text: string) => void) => {
    cur.sink = { text: '', close };
    cur.sinkDepth = stack.length;
  };

  // Formatting that the paragraph style itself defines, repeated before the first run, is style, not a mark (as with ODT).
  const setMark = (m: number, on: boolean) => {
    if (cur.styleRec) {
      if (on) cur.styleRec.marks |= m;
      return;
    }
    if (on && preamble && styleChain(para.style).some((r) => r.marks & m)) return;
    cur.marks = on ? cur.marks | m : cur.marks & ~m;
  };
  const styleChain = (id: number | undefined): StyleRec[] => {
    const out: StyleRec[] = [];
    for (let n = id; n !== undefined && out.length < 30; ) {
      const rec = styles.get(n);
      if (!rec || out.includes(rec)) break;
      out.push(rec);
      n = rec.basedOn;
    }
    return out;
  };
  const headingLevel = (): number | undefined => {
    if (para.outline !== undefined) return para.outline < 9 ? Math.min(6, para.outline + 1) : undefined;
    for (const rec of styleChain(para.style)) {
      if (rec.outline !== undefined) return rec.outline < 9 ? Math.min(6, rec.outline + 1) : undefined;
      const m = HEADING_NAME.exec(rec.name.trim());
      if (m) return Number(m[2]);
    }
    return undefined;
  };
  const listInfo = (): ListInfo | undefined => {
    if (para.ls > 0) {
      const lst = lists.get(lsToList.get(para.ls) ?? -1);
      const lv = lst?.levels[para.ilvl] ?? lst?.levels[0];
      if (lv && lv.nfc !== 255) return { kind: lv.nfc === 23 ? 'bullet' : 'ordered', level: para.ilvl, start: lv.start, key: para.ls };
    }
    if (pnText === undefined) return undefined;
    const text = pnText.trim();
    const bullet = pn.bullet || !/[\p{L}\p{N}]/u.test(text);
    const digits = /\d+/.exec(text);
    return { kind: bullet ? 'bullet' : 'ordered', level: para.ilvl, start: pn.start ?? (digits ? Number(digits[0]) : 1), key: para.ls };
  };
  const addListItem = (info: ListInfo, paragraph: PulpNode) => {
    while (listStack.length > 0 && listStack[listStack.length - 1].level > info.level) listStack.pop();
    let top = listStack[listStack.length - 1];
    if (top && top.level === info.level && (top.key !== info.key || top.kind !== info.kind)) {
      listStack.pop();
      top = listStack[listStack.length - 1];
    }
    if (!top || top.level < info.level) {
      const node: PulpNode =
        info.kind === 'bullet' ? { type: 'bulletList', content: [] } : { type: 'orderedList', attrs: { start: info.start }, content: [] };
      if (top?.last) top.last.content?.push(node);
      else blocks.push(node);
      top = { level: info.level, key: info.key, kind: info.kind, node };
      listStack.push(top);
      // Each list level is a list and a list item, so a document that deep is refused (as for groups and XML).
      if (listStack.length * 2 > limits.maxRtfGroupDepth) throw new ImportError('malformed', 'lists nested too deeply', 'maxRtfGroupDepth');
    }
    const item: PulpNode = { type: 'listItem', content: [paragraph] };
    top.node.content?.push(item);
    top.last = item;
  };
  const push = (node: PulpNode) => {
    listStack.length = 0;
    blocks.push(node);
  };

  const updateTable = () => {
    if (tbl) tbl.item.detail = `${tbl.rows}x${tbl.cols} table: cell text kept as plain paragraphs`;
  };
  const endParagraph = (cell: boolean) => {
    flush();
    const content = finishRuns(runs, false);
    const hadObjects = objs;
    runs = [];
    objs = false;
    const info = pnText !== undefined || para.ls > 0 ? listInfo() : undefined;
    pnText = undefined;
    pn = { bullet: false };
    preamble = true;
    if (content.length === 0) {
      if (!hadObjects && !cell) push({ type: 'paragraph' });
    } else if (cell) push({ type: 'paragraph', content });
    else if (info) addListItem(info, { type: 'paragraph', content });
    else {
      const level = headingLevel();
      if (level !== undefined) push({ type: 'heading', attrs: { level }, content: finishRuns(content, true) });
      else if (styleChain(para.style).some((s) => QUOTE_NAME.test(s.name.trim()))) {
        const last = blocks[blocks.length - 1];
        if (last && quotes.has(last) && listStack.length === 0) last.content?.push({ type: 'paragraph', content });
        else {
          const q: PulpNode = { type: 'blockquote', content: [{ type: 'paragraph', content }] };
          quotes.add(q);
          push(q);
        }
      } else push({ type: 'paragraph', content });
    }
    if (!cell && !para.intbl) tbl = undefined;
    for (const b of after) push(b);
    after = [];
  };

  // Iterative, so nesting depth never uses the call stack.
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i];
    if (c === 0x7b) {
      flush();
      preamble = false;
      if (stack.length >= limits.maxRtfGroupDepth) throw new ImportError('malformed', 'groups nested too deeply', 'maxRtfGroupDepth');
      stack.push(cur);
      cur = { ...cur };
    } else if (c === 0x7d) {
      flush();
      if (cur.sink && cur.sinkDepth === stack.length) cur.sink.close?.(cur.sink.text);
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
        const on = value !== 0;
        if (word === 'bin') {
          // inN: N raw bytes follow, which may hold braces or backslashes, so they are skipped unread.
          if (num === '' || num.startsWith('-')) throw new ImportError('malformed', '\bin without a length');
          if (num.length > 12 || value! > limits.maxUncompressedBytes) throw new ImportError('tooLarge', '\bin data too large', 'maxUncompressedBytes');
          if (i + value! >= bytes.length) throw new ImportError('malformed', '\bin data runs past the end of the file');
          i += value!;
          continue;
        }

        // Definitions come first: they are read even inside the groups that are otherwise skipped.
        if (stack.length === 1 && word === 'ansicpg' && value !== undefined) ansi = value;
        else if (stack.length === 1 && word === 'deff' && value !== undefined) defFont = value;
        else if (word === 'uc' && value !== undefined) cur.uc = Math.max(0, value);
        else if (word === 'fonttbl') cur.fonttbl = cur.skip = true;
        else if (cur.fonttbl && word === 'f' && value !== undefined) cur.fontId = value;
        else if (cur.fonttbl && cur.fontId !== undefined && word === 'fcharset' && value !== undefined && CHARSET_CP[value]) fonts.set(cur.fontId, CHARSET_CP[value]);
        else if (cur.fonttbl && cur.fontId !== undefined && word === 'cpg' && value !== undefined) fonts.set(cur.fontId, value);
        else if (word === 'stylesheet') cur.sheet = cur.skip = true;
        else if (cur.sheet && word === 's' && value !== undefined) {
          const rec: StyleRec = { name: '', marks: 0 };
          styles.set(value, rec);
          cur.styleRec = rec;
          newSink((text) => {
            rec.name = text.replace(/;\s*$/, '').trim();
          });
        } else if (cur.styleRec && word === 'sbasedon' && value !== undefined) cur.styleRec.basedOn = value;
        else if (cur.styleRec && word === 'outlinelevel' && value !== undefined) cur.styleRec.outline = value;
        else if (word === 'listtable') cur.lt = cur.skip = true;
        else if (cur.lt && word === 'list') {
          cur.list = { id: -1, levels: [] };
        } else if (cur.list && !cur.ov && word === 'listid' && value !== undefined) {
          cur.list.id = value;
          lists.set(value, cur.list);
        } else if (cur.list && word === 'listlevel') {
          cur.level = { nfc: 0, start: 1 };
          cur.list.levels.push(cur.level);
        } else if (cur.level && word === 'levelnfc' && value !== undefined) cur.level.nfc = value;
        else if (cur.level && word === 'levelstartat' && value !== undefined) cur.level.start = value;
        else if (word === 'listoverridetable') cur.lot = cur.skip = true;
        else if (cur.lot && word === 'listoverride') cur.ov = {};
        else if (cur.ov && (word === 'listid' || word === 'ls') && value !== undefined) {
          if (word === 'listid') cur.ov.id = value;
          else cur.ov.ls = value;
          if (cur.ov.id !== undefined && cur.ov.ls !== undefined) lsToList.set(cur.ov.ls, cur.ov.id);
        } else if (word === 'pn') cur.pn = cur.skip = true;
        else if (cur.pn && word === 'pnlvlblt') pn.bullet = true;
        else if (cur.pn && word === 'pnstart' && value !== undefined) pn.start = value;
        // Destinations whose content is read, not skipped.
        else if (word === 'footnote') {
          const item: ReportItem = { kind: 'footnote', detail: '', treatment: 'lost' };
          report.push(item);
          objs = true;
          cur.skip = true;
          newSink((text) => {
            item.detail = text.replace(/\s+/g, ' ').trim();
          });
        } else if (word === 'annotation') {
          const item: ReportItem = { kind: 'comment', detail: '', treatment: 'lost' };
          report.push(item);
          objs = true;
          cur.skip = true;
          newSink((text) => {
            item.detail = text.replace(/\s+/g, ' ').trim();
          });
        } else if (word === 'listtext' || word === 'pntext') {
          cur.skip = true;
          newSink((text) => {
            pnText = text;
          });
        } else if (word === 'pict') {
          if (!cur.dup && !cur.inShape) {
            report.push({ kind: 'image', detail: 'inline image', treatment: 'lost' });
            objs = true;
          }
          cur.skip = true;
        } else if (word === 'nonshppict' || word === 'shprslt') {
          cur.dup = true;
          cur.skip = true;
        } else if (word === 'shp' && !cur.dup) {
          cur.shape = { kind: 'other', detail: 'drawing', treatment: 'lost' };
          report.push(cur.shape);
          objs = true;
        } else if (word === 'shpinst') {
          cur.inShape = true;
          cur.skip = true;
        } else if (word === 'shptxt') {
          const item = cur.shape ?? { kind: 'other', detail: 'drawing', treatment: 'lost' };
          if (!cur.shape) report.push(item);
          cur.skip = false;
          newSink((text) => {
            const paragraphs = text.split('\n').map((s) => s.trim()).filter(Boolean);
            if (paragraphs.length === 0) return;
            item.kind = 'textBox';
            item.detail = `${paragraphs.join(' ')}: kept as a plain paragraph`;
            item.treatment = 'degraded';
            for (const s of paragraphs) after.push({ type: 'paragraph', content: [{ type: 'text', text: s.normalize('NFC') }] });
          });
        } else if (DESTINATIONS.has(word)) {
          cur.skip = true;
          if (cur.sinkDepth < stack.length) cur.sink = undefined;
        }
        // Tracked changes: D5 keeps deleted text and leaves out inserted text.
        else if ((word === 'deleted' || word === 'revised') && on) {
          const kind = word === 'deleted' ? 'deletion' : 'insertion';
          if (cur.rev?.kind !== kind) {
            const item: ReportItem = { kind: 'trackedChange', detail: '', treatment: kind === 'deletion' ? 'degraded' : 'lost' };
            report.push(item);
            cur.rev = { kind, item, text: '' };
            revs.push(cur.rev);
          }
        }
        // Character formatting.
        else if (word === 'plain') {
          cur.marks = 0;
          cur.font = undefined;
        } else if (word === 'f' && value !== undefined) cur.font = value;
        else if (word === 'u' && value !== undefined) {
          emit(String.fromCharCode(value < 0 ? value + 65536 : value));
          skipChars = cur.uc;
        } else if (word === 'b' || word === 'i' || word === 'scaps') {
          setMark(bit(word === 'b' ? 'bold' : word === 'i' ? 'italic' : 'smallCaps'), on);
        } else if (word === 'strike' || word === 'striked') setMark(bit('strike'), on);
        else if (UNDERLINE.test(word)) setMark(bit('underline'), on);
        else if (word === 'ulnone') setMark(bit('underline'), false);
        else if (word === 'sub' || word === 'super') {
          setMark(bit(word === 'sub' ? 'superscript' : 'subscript'), false);
          setMark(bit(word === 'sub' ? 'subscript' : 'superscript'), true);
        } else if (word === 'nosupersub') {
          setMark(bit('subscript'), false);
          setMark(bit('superscript'), false);
        }
        // Text.
        else if (SYMBOLS[word]) emit(SYMBOLS[word]);
        else if (word === 'tab') emit('\t');
        else if (word === 'line') {
          if (cur.sink) cur.sink.text += '\n';
          else if (inBody() && cur.rev?.kind !== 'insertion') runs.push({ type: 'hardBreak' });
        } else if (word === 'par') {
          if (cur.sink) cur.sink.text += '\n';
          else if (inBody()) endParagraph(false);
        } else if (word === 'cell') {
          if (inBody()) endParagraph(true);
        }
        // Paragraph and table properties, only where they belong to the body.
        else if (inBody()) {
          if (word === 'pard') {
            para = { ls: 0, ilvl: 0, intbl: false };
            preamble = true;
          }
          else if (word === 's' && value !== undefined) para.style = value;
          else if (word === 'outlinelevel' && value !== undefined) para.outline = value;
          else if (word === 'ls' && value !== undefined) para.ls = value;
          else if (word === 'ilvl' && value !== undefined) para.ilvl = Math.min(8, Math.max(0, value)); // RTF's own range
          else if (word === 'intbl') para.intbl = true;
          else if (word === 'trowd') {
            if (!tbl) {
              const item: ReportItem = { kind: 'table', detail: '', treatment: 'degraded' };
              report.push(item);
              tbl = { item, rows: 0, cols: 0, tmp: 0 };
            }
            tbl.tmp = 0;
          } else if (word === 'cellx' && tbl) {
            tbl.cols = Math.max(tbl.cols, ++tbl.tmp);
            updateTable();
          } else if (word === 'row' && tbl) {
            tbl.rows++;
            updateTable();
          }
        }
      } else if (n === 0x2a) {
        flush();
        cur.skip = true; // \* marks an optional destination; none is body text
        if (cur.sinkDepth < stack.length) cur.sink = undefined; // and what it holds is not part of an enclosing note
      } else if (n === 0x5c || n === 0x7b || n === 0x7d) {
        flush();
        if (skipChars > 0) skipChars--;
        else emit(String.fromCharCode(n));
      } else if (n === 0x7e) {
        flush();
        emit(' ');
      }
    } else if (c === 0x0d || c === 0x0a) {
      // line breaks in the source are not text
    } else if (c < 0x80) {
      flush();
      if (skipChars > 0) skipChars--;
      else emit(String.fromCharCode(c));
    } else if (skipChars > 0) skipChars--;
    else pending.push(c);
  }
  if (stack.length !== 0) throw new ImportError('malformed', 'unbalanced {');
  flush();
  if (runs.length > 0 || objs || after.length > 0) endParagraph(false);

  for (const r of revs) r.item.detail = `${r.kind}: ${r.text.trim()} (${r.kind === 'insertion' ? 'left out' : 'original text kept'})`;
  const empty = new Set(revs.filter((r) => !r.text.trim()).map((r) => r.item)); // a revision mark with no text in it
  return { doc: { type: 'doc', content: blocks.length > 0 ? blocks : [{ type: 'paragraph' }] }, report: report.filter((r) => !empty.has(r)) };
}
