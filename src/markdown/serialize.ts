// SPDX-License-Identifier: MPL-2.0
import MarkdownIt, { type Token } from 'markdown-it';
import { writeHref } from './href';
import { sameMark, type PlainMarkName, type PulpDoc, type PulpMark, type PulpNode } from './model';
import { normalizeDoc } from './normalize';

/** Finds where blocks start and end, as Pulp's reader does; the text inside them doesn't matter here. */
const md = new MarkdownIt({ html: true });
md.core.ruler.disable('inline');
const { isPunctChar, isMdAsciiPunct, isWhiteSpace } = md.utils;

/**
 * One piece of a rendered line of inline text.
 * - `lit`: a literal character, which rule §5(e) may rewrite as `&#N;`.
 * - `fixed`: text that is never changed (escapes, entities, `[`, `~`, `^`...).
 * - `delim`: a `*`/`_`-family or `~~` delimiter, checked against the flanking rules.
 *   An opener links to its closer (`partner`) so both can switch from `*` to `_`.
 */
type Family = 'star' | 'under' | 'tilde';
type Delim = { kind: 'delim'; text: string; family: Family; opens: boolean; partner?: Delim; swapped?: boolean };
type Piece = { kind: 'lit'; ch: string; ent: boolean } | { kind: 'fixed'; text: string } | Delim;

const OPEN: Record<PlainMarkName, string> = {
  bold: '**', italic: '*', strike: '~~', underline: '[', smallCaps: '[', subscript: '~', superscript: '^',
};
const CLOSE: Record<PlainMarkName, string> = {
  bold: '**', italic: '*', strike: '~~', underline: ']{.underline}', smallCaps: ']{.smallcaps}',
  subscript: '~', superscript: '^',
};
const FAMILY: Partial<Record<PlainMarkName, Family>> = { bold: 'star', italic: 'star', strike: 'tilde' };

/** §5(a): always backslash-escaped. */
const ALWAYS_ESCAPED = new Set('\\`*_[]{}<>~^$@|&#');
/** §5(b): backslash-escaped at the start of a line. */
const LINE_START_ESCAPED = new Set('-+=:');

const entity = (ch: string): string => `&#${ch.codePointAt(0)};`;

function delimPiece(mark: PulpMark, opens: boolean): Piece {
  if (mark.type === 'link') return { kind: 'fixed', text: opens ? '[' : `](${writeHref(mark.attrs.href)})` };
  const text = opens ? OPEN[mark.type] : CLOSE[mark.type];
  const family = FAMILY[mark.type];
  return family ? { kind: 'delim', text, family, opens } : { kind: 'fixed', text };
}

function pieceText(p: Piece): string {
  if (p.kind === 'lit') return p.ent ? entity(p.ch) : p.ch;
  return p.text;
}

/** One line of a paragraph or heading: its pieces, and whether a hard break `\` ends it. */
interface Line {
  pieces: Piece[];
  hardBreak: boolean;
}

const linkOf = (n: PulpNode | undefined): PulpMark | undefined => n?.marks?.find((m) => m.type === 'link');

/**
 * §4: each child's marks, outermost first. That is MARK_ORDER, except that a mark on only part of a
 * link goes inside it: no fixed order can write both `**a [b](u) c**` and `[a **b** c](u)`.
 */
function nesting(children: PulpNode[]): PulpMark[][] {
  const out = children.map((n) => n.marks ?? []);
  for (let start = 0, end; start < children.length; start = end) {
    end = start + 1;
    const link = linkOf(children[start]);
    if (!link) continue;
    while (sameMark(linkOf(children[end]), link)) end++;
    const run = out.slice(start, end);
    const outside = (m: PulpMark): boolean =>
      m.type !== 'link' && m.type !== 'subscript' && m.type !== 'superscript' && run.every((marks) => marks.some((x) => x.type === m.type));
    run.forEach((marks, i) => {
      out[start + i] = [...marks.filter(outside), link, ...marks.filter((m) => m.type !== 'link' && !outside(m))];
    });
  }
  return out;
}

/** Walks the inline children with a stack of open marks. */
function inlinePieces(children: PulpNode[]): Line[] {
  const lines: Line[] = [{ pieces: [], hardBreak: false }];
  const stack: PulpMark[] = [];
  const openers: Piece[] = [];
  let cur = lines[0].pieces;
  const closeWhile = (cond: () => boolean): void => {
    while (stack.length > 0 && cond()) {
      const closer = delimPiece(stack.pop()!, false);
      const opener = openers.pop()!;
      if (opener.kind === 'delim' && closer.kind === 'delim') opener.partner = closer;
      cur.push(closer);
    }
  };
  const nested = nesting(children);
  children.forEach((child, i) => {
    if (child.type === 'hardBreak') {
      closeWhile(() => true);
      lines[lines.length - 1].hardBreak = true;
      lines.push({ pieces: [], hardBreak: false });
      cur = lines[lines.length - 1].pieces;
      return;
    }
    const marks = nested[i];
    // Close until the open marks are the outermost of the ones needed, then open the rest.
    closeWhile(() => !stack.every((m, depth) => sameMark(m, marks[depth])));
    for (const m of marks.slice(stack.length)) {
      // §5(f): `![` would start an image.
      if (m.type === 'link' && isLit(cur[cur.length - 1], (ch) => ch === '!')) cur[cur.length - 1] = { kind: 'fixed', text: '\\!' };
      const opener = delimPiece(m, true);
      stack.push(m);
      openers.push(opener);
      cur.push(opener);
    }
    const subSup = marks.some((m) => m.type === 'subscript' || m.type === 'superscript');
    for (const ch of child.text ?? '') {
      if (subSup) {
        // §5(d): every ASCII punctuation character is escaped, nothing else.
        cur.push({ kind: 'fixed', text: isMdAsciiPunct(ch.codePointAt(0)!) ? `\\${ch}` : ch });
      } else if (ALWAYS_ESCAPED.has(ch)) {
        cur.push({ kind: 'fixed', text: `\\${ch}` });
      } else {
        cur.push({ kind: 'lit', ch, ent: false });
      }
    }
  });
  closeWhile(() => true);
  return lines;
}

const isLit = (p: Piece | undefined, test: (ch: string) => boolean): p is Piece & { kind: 'lit' } =>
  p !== undefined && p.kind === 'lit' && !p.ent && test(p.ch);

const isBlank = (ch: string): boolean => ch === ' ' || ch === '\t';
const isDigit = (ch: string): boolean => ch >= '0' && ch <= '9';
const isLetter = (ch: string): boolean => /^[A-Za-z]$/.test(ch);
const isRoman = (ch: string): boolean => /^[ivxlcdmIVXLCDM]$/.test(ch);

/** How many literal pieces from `at` make a Pandoc list label: a single ASCII letter or a roman-numeral run. */
function letterLabel(pieces: Piece[], at: number): number {
  let n = 0;
  while (isLit(pieces[at + n], isLetter)) n++;
  if (n === 1) return 1;
  for (let k = 0; k < n; k++) if (!isLit(pieces[at + k], isRoman)) return 0;
  return n;
}

/** Whether the piece after a list label is a space, a tab or the end of the line. */
const endsLabel = (p: Piece | undefined): boolean => p === undefined || isLit(p, isBlank);

/** §5(b) and §5(c): escapes at the start of a line and spaces or tabs at its edges. */
function applyLineEdges(pieces: Piece[]): void {
  const first = pieces[0];
  const escape = (i: number): void => {
    pieces[i] = { kind: 'fixed', text: `\\${pieceText(pieces[i])}` };
  };
  if (isLit(first, (ch) => LINE_START_ESCAPED.has(ch))) {
    escape(0);
  } else {
    let n = 0;
    while (isLit(pieces[n], isDigit)) n++;
    const isClose = (ch: string): boolean => ch === '.' || ch === ')';
    if (n >= 1 && n <= 9 && isLit(pieces[n], isClose)) {
      escape(n);
    } else if (n === 0) {
      // R16: Pandoc's fancy_lists read `a)`, `iv.` and `(1)` / `(a)` / `(iv)` as list markers.
      const letters = letterLabel(pieces, 0);
      if (letters > 0 && isLit(pieces[letters], isClose) && endsLabel(pieces[letters + 1])) {
        escape(letters);
      } else if (isLit(first, (ch) => ch === '(')) {
        let digits = 0;
        while (isLit(pieces[1 + digits], isDigit)) digits++;
        const label = digits >= 1 && digits <= 9 ? digits : digits === 0 ? letterLabel(pieces, 1) : 0;
        if (label > 0 && isLit(pieces[1 + label], (ch) => ch === ')') && endsLabel(pieces[2 + label])) escape(0);
      }
    }
  }
  for (const i of [0, pieces.length - 1]) {
    const p = pieces[i];
    if (isLit(p, isBlank)) pieces[i] = { kind: 'fixed', text: entity(p.ch) };
  }
}

/** The code point the parser sees next to a run; `null` means start or end of line (whitespace). */
function edgeChar(p: Piece | undefined, side: 'first' | 'last'): number | null {
  if (!p) return null;
  const chars = Array.from(pieceText(p));
  return chars[side === 'first' ? 0 : chars.length - 1].codePointAt(0)!;
}

const ws = (c: number | null): boolean => c === null || isWhiteSpace(c);
const punct = (c: number | null): boolean =>
  c !== null && (isMdAsciiPunct(c) || isPunctChar(String.fromCodePoint(c)));

/** Maximal runs of adjacent delimiters of one family: [start, end, delimiters]. */
function delimRuns(ps: Piece[]): [number, number, Delim[]][] {
  const runs: [number, number, Delim[]][] = [];
  let i = 0;
  while (i < ps.length) {
    const first = ps[i];
    if (first.kind !== 'delim') {
      i++;
      continue;
    }
    const run: Delim[] = [first];
    let end = i;
    for (let nx = ps[end + 1]; nx?.kind === 'delim' && nx.family === first.family; nx = ps[end + 1]) {
      run.push(nx);
      end++;
    }
    runs.push([i, end, run]);
    i = end + 1;
  }
  return runs;
}

/** A `*` run that both closes and opens marks writes the opening part, and its closers, with `_`. */
function applyUnderscores(ps: Piece[]): void {
  for (const [, , run] of delimRuns(ps)) {
    if (run[0].family !== 'star' || !run.some((d) => d.opens) || !run.some((d) => !d.opens)) continue;
    for (const d of run) if (d.opens) swapFamily(d);
  }
}

/** Switches an emphasis opener and its closer between `*` and `_`. */
function swapFamily(d: Delim): void {
  for (const x of [d, d.partner!]) {
    x.swapped = true;
    x.family = x.family === 'star' ? 'under' : 'star';
    x.text = x.family === 'star' ? x.text.replace(/_/g, '*') : x.text.replace(/\*/g, '_');
  }
}

/** §5(e): rewrites a literal neighbour as `&#N;` where a run would not open or close. */
function applyFlanking(line: Line): void {
  const ps = line.pieces;
  let changed = true;
  while (changed) {
    changed = false;
    const runs = delimRuns(ps);
    const runLength = new Map<Delim, number>();
    for (const [, , run] of runs) {
      const len = run.reduce((n, d) => n + d.text.length, 0);
      for (const d of run) runLength.set(d, len);
    }
    const open: Delim[] = [];
    for (const [i, end, run] of runs) {
      const prev = edgeChar(ps[i - 1], 'last');
      const next = end + 1 < ps.length ? edgeChar(ps[end + 1], 'first') : line.hardBreak ? 0x5c : null;
      const left = !ws(next) && (!punct(next) || ws(prev) || punct(prev));
      const right = !ws(prev) && (!punct(prev) || ws(next) || punct(next));
      // `_` has CommonMark's stricter intraword rules (§6.2).
      const under = run[0].family === 'under';
      const canOpen = left && (!under || !right || punct(prev));
      const canClose = right && (!under || !left || punct(next));
      const rewrite = (j: number): void => {
        const p = ps[j];
        if (p !== undefined && p.kind === 'lit' && !p.ent) {
          p.ent = true;
          changed = true;
        }
      };
      for (const d of run) {
        if (d.opens) continue;
        const at = open.findIndex((o) => o.partner === d);
        // Every closer's opener comes earlier on the same line (inlinePieces closes all at a break).
        if (at < 0) throw new Error('internal: a closing delimiter has no open partner');
        open.splice(at, 1);
      }
      // CommonMark §6.2: an opening run that can also close would close the other emphasis mark
      // still open with the same character, unless the rule of 3 stops it. Switch its character.
      const family = run[0].family;
      const outer = family === 'tilde' ? undefined : open.find((o) => o.family === family);
      if (outer && canClose && run.every((d) => d.opens && !d.swapped)) {
        const lo = runLength.get(outer)!;
        const lr = runLength.get(run[0])!;
        const ruleOf3 = (lo + lr) % 3 === 0 && !(lo % 3 === 0 && lr % 3 === 0);
        const other: Family = family === 'star' ? 'under' : 'star';
        const touches = [ps[i - 1], ps[end + 1]].some((p) => p?.kind === 'delim' && p.family === other);
        if (!ruleOf3 && !touches) {
          for (const d of run) swapFamily(d);
          changed = true;
          break;
        }
      }
      open.push(...run.filter((d) => d.opens));
      // A run that fails on whitespace inside it rewrites that whitespace; otherwise the character outside.
      if (run.some((d) => !d.opens) && !canClose) rewrite(ws(prev) ? i - 1 : end + 1);
      if (run.some((d) => d.opens) && !canOpen) rewrite(ws(next) ? end + 1 : i - 1);
    }
  }
}

/** The lines of a paragraph or heading's text; all but the last end with `\`. */
function inlineLines(node: PulpNode): string[] {
  return inlinePieces(node.content ?? []).map((line) => {
    applyLineEdges(line.pieces);
    applyUnderscores(line.pieces);
    applyFlanking(line);
    return line.pieces.map(pieceText).join('') + (line.hardBreak ? '\\' : '');
  });
}

function paragraphLines(node: PulpNode): string[] {
  return (node.content ?? []).length === 0 ? ['&nbsp;'] : inlineLines(node);
}

function isLoose(list: PulpNode): boolean {
  return (list.content ?? []).some((item) => {
    const blocks = item.content ?? [];
    return (
      blocks.filter((b) => b.type === 'paragraph').length >= 2 ||
      blocks.some((b) => b.type === 'orderedList' && b.attrs?.start !== 1)
    );
  });
}

function listLines(list: PulpNode, alternate: boolean): string[] {
  const loose = isLoose(list);
  const ordered = list.type === 'orderedList';
  const start = ordered ? (list.attrs?.start as number) : 0;
  const out: string[] = [];
  (list.content ?? []).forEach((item, idx) => {
    if (idx > 0 && loose) out.push('');
    const marker = ordered ? `${start + idx}${alternate ? ')' : '.'} ` : alternate ? '* ' : '- ';
    const indent = ' '.repeat(marker.length);
    const box = item.type === 'taskItem' ? (item.attrs?.checked ? '[x] ' : '[ ] ') : '';
    blockSequenceLines(item.content ?? [], loose ? '\n\n' : '\n').forEach((line, j) => {
      out.push(j === 0 ? marker + box + line : line === '' ? '' : indent + line);
    });
  });
  return out;
}

function blockLines(node: PulpNode, alternate: boolean): string[] {
  switch (node.type) {
    case 'paragraph':
      return paragraphLines(node);
    case 'heading': {
      const hashes = '#'.repeat(node.attrs?.level as number);
      const text = inlineLines(node).join('');
      return [text === '' ? hashes : `${hashes} ${text}`];
    }
    case 'blockquote': {
      const out: string[] = [];
      (node.content ?? []).forEach((para, idx) => {
        if (idx > 0) out.push('>');
        for (const line of paragraphLines(para)) out.push(`> ${line}`);
      });
      return out;
    }
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return listLines(node, alternate);
    case 'rawBlock':
      return [String(node.attrs?.markdown ?? '')];
    default:
      throw new Error(`cannot serialize node type: ${node.type}`);
  }
}

/** A checklist uses the same markers as a bullet list, so the two alternate as one kind. */
const listKind = (n: PulpNode): string => (n.type === 'taskList' ? 'bulletList' : n.type);

/**
 * The list-alternation counter: `run` for the block before `b`, plus one if `b` is of the same
 * kind, otherwise 0. A block's canonical text depends only on the blocks before it.
 */
export function nextRun(prev: PulpNode | undefined, run: number, b: PulpNode): number {
  return prev !== undefined && listKind(prev) === listKind(b) ? run + 1 : 0;
}

/**
 * The canonical text of one normalised top-level block whose counter is `run` (0 for the
 * first block of a run): the second, fourth... list of a run alternates its marker.
 */
export function writeBlock(node: PulpNode, run: number): string {
  return blockLines(node, run % 2 === 1).join('\n');
}

/** Renders sibling blocks; every even-numbered adjacent list of the same kind alternates its marker. */
function blockSequenceStrings(blocks: PulpNode[]): string[] {
  let run = 0;
  return blocks.map((b, i) => {
    run = nextRun(blocks[i - 1], run, b);
    return writeBlock(b, run);
  });
}

function blockSequenceLines(blocks: PulpNode[], separator: string): string[] {
  return blockSequenceStrings(blocks).join(separator).split('\n');
}

const isEmptyParagraph = (n: PulpNode): boolean => n.type === 'paragraph' && (n.content ?? []).length === 0;

/** The line that closes a code fence or HTML block: only these can run on past a blank line. */
function closingLine({ type, markup, content }: Token): string {
  if (type === 'fence') return markup;
  const html = content.trimStart();
  const tag = /^<(script|pre|style|textarea)/i.exec(html);
  if (tag) return `</${tag[1]}>`;
  if (html.startsWith('<!--')) return '-->';
  if (html.startsWith('<?')) return '?>';
  return html.startsWith('<![CDATA[') ? ']]>' : '>';
}

/**
 * §8: closes each block from another app that was never closed and now has something after it, which it would
 * take in when the file is read back. Read whole, because a list above may already end such a block, and a mark
 * there would open a new one. When only empty paragraphs follow, they are left out and the block stays as it was.
 */
function closeUnclosed(blocks: PulpNode[], written: string[]): string[] {
  let from = 0; // blocks before this one are settled
  while (blocks.slice(from, -1).some((b) => b.type === 'rawBlock')) {
    const ends: number[] = []; // the line after each block
    written.forEach((s, i) => ends.push((i > 0 ? ends[i - 1] + 1 : 0) + s.split('\n').length));
    const blockAt = (line: number): number => ends.findIndex((end) => line < end);
    const open = md.parse(written.join('\n\n'), {}).find(
      (tok) => tok.level === 0 && (tok.type === 'fence' || tok.type === 'html_block')
        && blockAt(tok.map![0]) >= from && tok.map![1] > ends[blockAt(tok.map![0])],
    );
    if (!open) break;
    const at = blockAt(open.map![0]);
    if (blocks.slice(at + 1).every(isEmptyParagraph)) return written.slice(0, at + 1);
    written[at] += `\n${closingLine(open)}`;
    from = at + 1;
  }
  return written;
}

/** One canonical string per top-level block, without a trailing new line. Empty paragraphs `closeUnclosed` leaves out have none. */
export function serializeBlocks(doc: PulpDoc): string[] {
  const blocks = normalizeDoc(doc).content ?? [];
  if (blocks.length === 1 && isEmptyParagraph(blocks[0])) {
    return [];
  }
  return closeUnclosed(blocks, blockSequenceStrings(blocks));
}

/** The Markdown body: blocks separated by one blank line, ending with one new line. */
export function serializeBody(doc: PulpDoc): string {
  const blocks = serializeBlocks(doc);
  return blocks.length === 0 ? '' : `${blocks.join('\n\n')}\n`;
}
