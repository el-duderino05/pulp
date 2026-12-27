// SPDX-License-Identifier: MPL-2.0
import MarkdownIt, { type MarkdownIt as Parser, type Token } from 'markdown-it';
import sub from 'markdown-it-sub';
import sup from 'markdown-it-sup';
import { pulpSpans } from './spans';
import { checkDoc } from './schema';
import { normalizeDoc } from './normalize';
import { nextRun, writeBlock } from './serialize';
import { cleanHref } from './href';
import type { PlainMarkName, PulpDoc, PulpMark, PulpMarkName, PulpNode } from './model';

const TASK_MARKER = /^\[([ x])\] (?=.)/;

/**
 * Marks the items of a bullet list as task items (`meta.checked`) when every one of them starts
 * with `[ ] ` or `[x] `, and takes the marker off their text. It runs before inline parsing, so
 * a link reference named `x` in the same file cannot turn `[x]` into a link.
 */
const taskLists = (parser: Parser): void => {
  parser.core.ruler.before('inline', 'pulp_task_lists', ({ tokens }) => {
    const lists: { item: Token; first?: Token }[][] = [];
    tokens.forEach((tok, i) => {
      if (tok.type === 'bullet_list_open' || tok.type === 'ordered_list_open') {
        lists.push([]);
      } else if (tok.type === 'list_item_open') {
        lists[lists.length - 1].push({ item: tok, first: tokens[i + 1].type === 'paragraph_open' ? tokens[i + 2] : undefined });
      } else if (tok.type === 'bullet_list_close' || tok.type === 'ordered_list_close') {
        const items = lists.pop()!;
        if (tok.type === 'ordered_list_close' || !items.every(({ first }) => first && TASK_MARKER.test(first.content))) return;
        for (const { item, first } of items) {
          item.meta = { checked: first!.content[1] === 'x' };
          first!.content = first!.content.replace(TASK_MARKER, '');
        }
      }
    });
  });
};

const md = new MarkdownIt({ html: true, linkify: false, typographer: false })
  .use(sub)
  .use(sup)
  .use(pulpSpans)
  .use(taskLists);

// markdown-it would rewrite `Olá` as `Ol%C3%A1`, and the paragraph would no longer match its source.
md.normalizeLink = (url) => url;

// markdown-it refuses a link holding anything in brackets, so also `[[a]{.underline} b](u)`, which CommonMark
// and Pandoc read. Accept them all: `convertInline` refuses a link inside a link.
const { parseLinkLabel } = md.helpers;
md.helpers = { ...md.helpers, parseLinkLabel: (state, start) => parseLinkLabel(state, start) };

/** Thrown while converting a block that holds something Pulp cannot edit. */
class Unsupported extends Error {}

/** Line endings to `\n`, then Unicode NFC. */
export function prepareSource(markdown: string): string {
  return markdown.replace(/\r\n?/g, '\n').normalize('NFC');
}

/** A top-level block: its tokens and its source lines `[map[0], map[1])`. */
export interface TopBlock {
  tokens: Token[];
  map: [number, number];
}

/** Splits the token stream into top-level blocks (level-0 tokens with a `map`). */
export function topLevelBlocks(tokens: Token[]): TopBlock[] {
  const blocks: TopBlock[] = [];
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok.level !== 0 || !tok.map || tok.nesting < 0) {
      i++;
      continue;
    }
    let end = i + 1;
    if (tok.nesting > 0) {
      let depth = 1;
      while (end < tokens.length && depth > 0) {
        depth += tokens[end].nesting;
        end++;
      }
    }
    blocks.push({ tokens: tokens.slice(i, end), map: [tok.map[0], tok.map[1]] });
    i = end;
  }
  return blocks;
}

/** A line is blank iff it holds only spaces and tabs. */
const isBlank = (line: string): boolean => /^[ \t]*$/.test(line);

/** The block's source lines, with trailing blank lines removed. */
export function sourceSlice(lines: readonly string[], map: [number, number]): string {
  const slice = lines.slice(map[0], map[1]);
  while (slice.length > 0 && isBlank(slice[slice.length - 1])) slice.pop();
  return slice.join('\n');
}

const MARK_TOKENS = new Map<string, PlainMarkName>([
  ['strong', 'bold'],
  ['em', 'italic'],
  ['s', 'strike'],
  ['sub', 'subscript'],
  ['sup', 'superscript'],
]);

const SPAN_CLASSES = new Map<string, PlainMarkName>([
  ['underline', 'underline'],
  ['smallcaps', 'smallCaps'],
]);

/** The mark of an opening token. Mapped by token type, never by markup (`*` and `_` alike). */
function markOf(tok: Token, base: string): PulpMark {
  if (base === 'link') {
    const href = String(tok.attrGet('href') ?? '');
    if (tok.attrGet('title') !== null || cleanHref(href) !== href) throw new Unsupported('link');
    return { type: 'link', attrs: { href } };
  }
  const type = base === 'span' ? SPAN_CLASSES.get(String(tok.attrGet('class') ?? '')) : MARK_TOKENS.get(base);
  if (!type) throw new Unsupported(tok.type);
  return { type };
}

/** Converts an `inline` token's children. Marks are a set; `normalizeDoc` fixes their order. */
function convertInline(children: readonly Token[]): PulpNode[] {
  const open = new Map<PulpMarkName, { mark: PulpMark; count: number }>();
  const stack: { base: string; type: PulpMarkName }[] = [];
  const out: PulpNode[] = [];
  for (const tok of children) {
    switch (tok.type) {
      case 'text':
      case 'text_special': {
        if (tok.content === '') break;
        const node: PulpNode = { type: 'text', text: tok.content };
        const marks = [...open.values()].map((o) => o.mark);
        if (marks.length > 0) node.marks = marks;
        out.push(node);
        break;
      }
      case 'hardbreak':
        out.push({ type: 'hardBreak' });
        break;
      default:
        if (tok.nesting === 1) {
          const base = tok.type.replace(/_open$/, '');
          const mark = markOf(tok, base);
          const count = (open.get(mark.type)?.count ?? 0) + 1;
          if (mark.type === 'link' && count > 1) throw new Unsupported('link inside a link');
          stack.push({ base, type: mark.type });
          open.set(mark.type, { mark, count });
        } else if (tok.nesting === -1) {
          // A close token carries no class: it closes the latest open token of its type.
          const base = tok.type.replace(/_close$/, '');
          let at = stack.length - 1;
          while (at >= 0 && stack[at].base !== base) at--;
          if (at < 0) throw new Unsupported(tok.type);
          const { type } = stack.splice(at, 1)[0];
          const now = open.get(type)!;
          if (now.count > 1) open.set(type, { ...now, count: now.count - 1 });
          else open.delete(type);
        } else {
          // softbreak, code_inline, html_inline, image and anything else.
          throw new Unsupported(tok.type);
        }
    }
  }
  return out;
}

/** A cursor over one block's tokens. */
class Cursor {
  i = 0;
  constructor(private readonly tokens: readonly Token[]) {}
  peek(): Token | undefined {
    return this.tokens[this.i];
  }
  next(): Token {
    const tok = this.tokens[this.i++];
    if (!tok) throw new Unsupported('unexpected end of block');
    return tok;
  }
  expect(type: string): Token {
    const tok = this.next();
    if (tok.type !== type) throw new Unsupported(`expected ${type}, got ${tok.type}`);
    return tok;
  }
}

function withContent(node: PulpNode, content: PulpNode[]): PulpNode {
  if (content.length > 0) node.content = content;
  return node;
}

function inlineContent(cur: Cursor): { children: PulpNode[]; source: string } {
  const tok = cur.expect('inline');
  return { children: convertInline(tok.children ?? []), source: tok.content };
}

/** Converts blocks up to and including the close token `closeType`. */
function convertBlocksUntil(cur: Cursor, closeType: string): PulpNode[] {
  const out: PulpNode[] = [];
  for (;;) {
    const tok = cur.peek();
    if (!tok) throw new Unsupported(`missing ${closeType}`);
    if (tok.type === closeType) {
      cur.next();
      return out;
    }
    out.push(convertBlock(cur));
  }
}

function convertBlock(cur: Cursor): PulpNode {
  const tok = cur.next();
  switch (tok.type) {
    case 'paragraph_open': {
      const { children, source } = inlineContent(cur);
      cur.expect('paragraph_close');
      if (source === '&nbsp;') return { type: 'paragraph' };
      return withContent({ type: 'paragraph' }, children);
    }
    case 'heading_open': {
      if (!tok.markup.startsWith('#')) throw new Unsupported('setext heading');
      const level = Number(tok.tag.slice(1));
      const { children } = inlineContent(cur);
      cur.expect('heading_close');
      return withContent({ type: 'heading', attrs: { level } }, children);
    }
    case 'blockquote_open':
      return withContent({ type: 'blockquote' }, convertBlocksUntil(cur, 'blockquote_close'));
    case 'bullet_list_open': {
      const items = convertBlocksUntil(cur, 'bullet_list_close');
      return withContent({ type: items[0]?.type === 'taskItem' ? 'taskList' : 'bulletList' }, items);
    }
    case 'ordered_list_open': {
      const start = Number(tok.attrGet('start') ?? 1);
      return withContent({ type: 'orderedList', attrs: { start } }, convertBlocksUntil(cur, 'ordered_list_close'));
    }
    case 'list_item_open': {
      const item: PulpNode = tok.meta ? { type: 'taskItem', attrs: { checked: tok.meta.checked } } : { type: 'listItem' };
      return withContent(item, convertBlocksUntil(cur, 'list_item_close'));
    }
    default:
      throw new Unsupported(tok.type);
  }
}

/**
 * Converts one top-level block to an editor node. Returns `undefined` when the block
 * holds anything Pulp cannot edit or the result is not valid for the schema.
 */
export function convertTopBlock(block: TopBlock): PulpNode | undefined {
  try {
    const cur = new Cursor(block.tokens);
    const node = convertBlock(cur);
    if (cur.peek()) return undefined;
    checkDoc({ type: 'doc', content: [node] });
    return node;
  } catch (e) {
    if (e instanceof Unsupported || e instanceof RangeError || e instanceof TypeError) return undefined;
    throw e;
  }
}

const rawBlock = (markdown: string): PulpNode => ({ type: 'rawBlock', attrs: { markdown } });

/** One top-level piece of the body: where it starts, its source text and its node. */
interface Piece {
  /** Source lines `[start, end)`; the last one is non-blank. */
  start: number;
  end: number;
  slice: string;
  /** What the slice reads as on its own: an editable node, or raw. */
  parsed: PulpNode;
  /** The final node, set by `exactOrRaw`: `parsed`, or raw if `parsed` is not written back as the slice. */
  node: PulpNode;
  /** Whether the piece starts / ends with lines that no top-level token covers. */
  startsUncovered: boolean;
  endsUncovered: boolean;
}

/**
 * The body's top-level pieces in source order: each top-level token, plus each run of
 * consecutive non-blank lines that no top-level token covers (for example link reference
 * definitions), which is raw. A run with no blank line between it and a neighbouring piece
 * is merged with it into one raw piece, so no blank line is ever added inside text that
 * was contiguous in the file.
 */
function pieces(src: string, lines: readonly string[]): Piece[] {
  const found: Piece[] = [];
  const covered = new Array<boolean>(lines.length).fill(false);
  for (const block of readTopBlocks(src)) {
    for (let l = block.map[0]; l < block.map[1]; l++) covered[l] = true;
    const slice = sourceSlice(lines, block.map);
    if (slice === '') continue;
    found.push({
      start: block.map[0],
      end: block.map[0] + slice.split('\n').length,
      slice,
      parsed: convertTopBlock(block) ?? rawBlock(slice),
      node: rawBlock(slice),
      startsUncovered: false,
      endsUncovered: false,
    });
  }
  let l = 0;
  while (l < lines.length) {
    if (covered[l] || isBlank(lines[l])) {
      l++;
      continue;
    }
    const start = l;
    while (l < lines.length && !covered[l] && !isBlank(lines[l])) l++;
    const slice = lines.slice(start, l).join('\n');
    const node = rawBlock(slice);
    found.push({ start, end: l, slice, parsed: node, node, startsUncovered: true, endsUncovered: true });
  }
  found.sort((a, b) => a.start - b.start);
  const out: Piece[] = [];
  for (const piece of found) {
    const prev = out[out.length - 1];
    if (prev && prev.end === piece.start && (prev.endsUncovered || piece.startsUncovered)) {
      const slice = lines.slice(prev.start, piece.end).join('\n');
      const node = rawBlock(slice);
      out[out.length - 1] = { ...prev, end: piece.end, slice, parsed: node, node, endsUncovered: piece.endsUncovered };
    } else {
      out.push(piece);
    }
  }
  return out;
}

/**
 * Parses a Pulp Markdown body into a normalised editor document. A top-level block is
 * editable only if writing the document back reproduces its source text exactly; otherwise
 * it is a raw block holding that text, byte for byte.
 */
export function parseBody(markdown: string): PulpDoc {
  const src = prepareSource(markdown);
  const lines = src.split('\n');
  const items = pieces(src, lines);
  exactOrRaw(items);
  // Every piece is now written exactly as its slice, so whether two neighbours run together
  // depends only on their slices. Merging never changes another piece's slice, so one pass
  // (re-checking the pairs around each merge) finds every fusing pair.
  if (fuseNeighbours(items, lines)) exactOrRaw(items);
  // Raw blocks keep their source slice: normalizeDoc copies a raw block's text unchanged.
  return normalizeDoc({ type: 'doc', content: items.map((it) => it.node) });
}

/**
 * Decides each piece's node in one left-to-right pass (R14): a piece stays editable only if
 * it is written back exactly as its slice. A block's canonical text depends only on the
 * blocks before it (the list-alternation counter), so block i is decided with the final
 * decisions for blocks 0..i-1.
 */
function exactOrRaw(items: Piece[]): void {
  let prev: PulpNode | undefined;
  let run = 0;
  for (const it of items) {
    let node = it.parsed;
    if (node.type !== 'rawBlock') {
      const normal = normalizeDoc({ type: 'doc', content: [node] }).content![0];
      // A body that is one empty paragraph is written "", never as its slice `&nbsp;`.
      const aloneEmpty = items.length === 1 && normal.type === 'paragraph' && normal.content === undefined;
      if (aloneEmpty || writeBlock(normal, nextRun(prev, run, normal)) !== it.slice) node = rawBlock(it.slice);
    }
    it.node = node;
    run = nextRun(prev, run, node);
    prev = node;
  }
}

/** The top-level blocks of `src`, read with Pulp's parser. */
export function readTopBlocks(src: string): TopBlock[] {
  return topLevelBlocks(md.parse(src, {}));
}

/** An inline token's words as the index has them (reader.rs): a line break in the file is a space. */
function inlineText(tokens: readonly Token[]): string {
  return tokens.map((tok) => {
    if (tok.type === 'softbreak') return ' ';
    if (tok.type === 'hardbreak') return '\n';
    return tok.type === 'image' ? inlineText(tok.children ?? []) : tok.content;
  }).join('');
}

/** The text of each block in a raw block's Markdown, as the index has it: paragraphs, headings, table cells, code and HTML. */
export function rawBlockTexts(markdown: string): string[] {
  // With the line break that ends it in the file: HTML keeps it in its text.
  return md.parse(`${prepareSource(markdown)}\n`, {}).flatMap((tok) => {
    if (tok.type === 'inline') return [inlineText(tok.children ?? [])];
    return ['fence', 'code_block', 'html_block'].includes(tok.type) ? [tok.content] : [];
  });
}

/** Whether `a` and `b`, written with one blank line between, are read as one top-level block. */
export function runTogether(a: string, b: string): boolean {
  const bStart = a.split('\n').length + 1;
  return readTopBlocks(`${a}\n\n${b}`).some((blk) => blk.map[0] < bStart && blk.map[1] > bStart);
}

/**
 * Merges neighbouring pieces that would run together once the blank lines between them are
 * tidied into one raw piece holding the exact source lines, blank lines included.
 * Returns whether anything merged.
 */
function fuseNeighbours(items: Piece[], lines: readonly string[]): boolean {
  let merged = false;
  let i = 0;
  while (i + 1 < items.length) {
    const a = items[i];
    const b = items[i + 1];
    if (!runTogether(a.slice, b.slice)) {
      i++;
      continue;
    }
    const slice = lines.slice(a.start, b.end).join('\n');
    const node = rawBlock(slice);
    items.splice(i, 2, { ...a, end: b.end, slice, parsed: node, node, endsUncovered: b.endsUncovered });
    merged = true;
    // The merged piece may now run together with its left neighbour too.
    if (i > 0) i--;
  }
  return merged;
}
