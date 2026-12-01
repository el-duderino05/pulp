// SPDX-License-Identifier: MPL-2.0
// ODT (OpenDocument text) importer for the Milestone 1a import test. Test bench, not wired into the app.
// Hostile-input limits live in ./limits.ts.
import { Inflate } from 'fflate';
import type { PulpNode } from '../../src/markdown';
import { addRun, addText, bit, finishRuns, plainOf, QUOTE_NAME } from './common';
import { DEFAULT_LIMITS, ImportError, type ImportResult, type Limits, type ReportItem } from './types';

/** Parts of the package this importer reads. */
const PARTS = new Set(['content.xml', 'styles.xml', 'META-INF/manifest.xml']);
/** Elements the block walk steps over: their text is not body text. */
const IGNORED = new Set(['text:tracked-changes', 'office:forms', 'office:annotation', 'text:note', 'draw:enhanced-geometry']);
const SHAPES = new Set(['draw:custom-shape', 'draw:g', 'draw:rect', 'draw:ellipse', 'draw:line', 'draw:polygon', 'draw:path', 'draw:caption']);

const tooLarge = (limit: keyof Limits) => new ImportError('tooLarge', `over the ${limit} limit`, limit);

/** Fixed bytes fed to the inflater at a time, so output is counted (and refused) as it grows. */
const CHUNK = 1024;

/**
 * Unpacks the zip without trusting any size it declares: every entry is inflated through a counter
 * that stops at the limits in ./limits. Only PARTS are kept; the rest are counted, then dropped.
 */
function unpack(bytes: Uint8Array, limits: Limits): Record<string, Uint8Array> {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new ImportError('notAZip');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => (o + 2 <= bytes.length ? v.getUint16(o, true) : bad('truncated zip'));
  const u32 = (o: number) => (o + 4 <= bytes.length ? v.getUint32(o, true) : bad('truncated zip'));

  // End of central directory: the last 22+ bytes (a comment of up to 64 KB may follow it).
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) bad('no central directory');
  const count = u16(eocd + 10);
  const cdOffset = u32(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) bad('zip64 is not supported');
  if (count > limits.maxEntries) throw tooLarge('maxEntries');

  const files: Record<string, Uint8Array> = {};
  let total = 0;
  let at = cdOffset;
  for (let n = 0; n < count; n++) {
    if (u32(at) !== 0x02014b50) bad('bad central directory');
    const flags = u16(at + 8);
    const method = u16(at + 10);
    const size = u32(at + 20); // compressed size: only used to find the data, and checked against the file
    const nameLen = u16(at + 28);
    const local = u32(at + 42);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + u16(at + 30) + u16(at + 32);
    if (flags & 1) throw new ImportError('encrypted');
    if (u32(local) !== 0x04034b50) bad('bad local header');
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    if (size === 0xffffffff || start + size > bytes.length) bad('entry runs past the end of the file');
    const data = bytes.subarray(start, start + size);

    const keep = PARTS.has(name);
    const out: Uint8Array[] = [];
    let produced = 0;
    let consumed = 0;
    const take = (chunk: Uint8Array) => {
      produced += chunk.length;
      total += chunk.length;
      if (total > limits.maxUncompressedBytes) throw tooLarge('maxUncompressedBytes');
      if (produced > limits.ratioCheckAfterBytes && produced > limits.maxCompressionRatio * Math.max(consumed, 1)) throw tooLarge('maxCompressionRatio');
      if (keep) out.push(chunk);
    };
    if (method === 0) {
      consumed = data.length;
      take(data);
    } else if (method === 8) {
      const inflater = new Inflate((chunk) => take(chunk));
      try {
        for (let i = 0; i < data.length; i += CHUNK) {
          consumed = Math.min(i + CHUNK, data.length);
          inflater.push(data.subarray(i, consumed), consumed === data.length);
        }
      } catch (e) {
        if (e instanceof ImportError) throw e;
        bad(`entry ${name} is not valid deflate data`);
      }
    } else bad(`entry ${name} uses an unsupported compression method`);
    if (keep) {
      const whole = new Uint8Array(produced);
      let o = 0;
      for (const c of out) {
        whole.set(c, o);
        o += c.length;
      }
      files[name] = whole;
    }
  }
  return files;
}

function bad(why: string): never {
  throw new ImportError('malformed', why);
}

/** ODF never needs a DOCTYPE, so one (and so any ENTITY) is refused before the parser sees it. */
function xmlText(bytes: Uint8Array, part: string): string {
  const s = new TextDecoder('utf-8').decode(bytes);
  if (/<!DOCTYPE/i.test(s)) throw new ImportError('malformed', `${part} declares a DOCTYPE`);
  return s;
}

/**
 * Refuses hostile nesting before the parser sees it: the DOM parser stalls on very deep input.
 * shortcut: counts tags in the raw text, so a `<` inside a comment or CDATA can miscount;
 * the exact check runs again on the parsed tree below.
 */
function checkRawDepth(text: string, limit: number): void {
  let depth = 0;
  for (let i = text.indexOf('<'); i >= 0; i = text.indexOf('<', i + 1)) {
    const next = text.charCodeAt(i + 1);
    if (next === 0x2f) depth--; // </
    else if (next !== 0x21 && next !== 0x3f) {
      // an opening tag, unless it closes itself (<a/>); <! and <? never nest
      const end = text.indexOf('>', i);
      if (end < 0) return; // the parser reports the broken tag
      if (text.charCodeAt(end - 1) !== 0x2f && ++depth > limit) throw new ImportError('malformed', 'XML nested too deeply', 'maxXmlDepth');
      i = end;
    }
  }
}

function parseXml(text: string, part: string, limits: Limits): Document {
  checkRawDepth(text, limits.maxXmlDepth);
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.getElementsByTagName('parsererror').length > 0 || !xml.documentElement) throw new ImportError('malformed', `${part} is not well-formed`);
  // Iterative, so a hostile depth cannot overflow the stack here.
  // shortcut: counted after the parser has built the tree, which the total-size limit keeps bounded.
  const stack: [Element, number][] = [[xml.documentElement, 1]];
  let elements = 0;
  for (let top = stack.pop(); top; top = stack.pop()) {
    if (top[1] > limits.maxXmlDepth) throw new ImportError('malformed', 'XML nested too deeply', 'maxXmlDepth');
    if (++elements > limits.maxXmlElements) throw tooLarge('maxXmlElements');
    for (const c of Array.from(top[0].children)) stack.push([c, top[1] + 1]);
  }
  return xml;
}

type Props = Map<string, string>;
interface Ctx {
  inList?: boolean;
  inCell?: boolean;
  list?: { style: string | undefined; depth: number };
}
interface State {
  styles: Map<string, Element>;
  listStyles: Map<string, Element>;
  regions: Map<string, { kind: 'insertion' | 'deletion'; el: Element }>;
  expanded: Set<string>;
  open: string[]; // deletion regions being expanded, innermost last
  limits: Limits;
  report: ReportItem[];
  quotes: WeakSet<PulpNode>;
  after: PulpNode[]; // blocks that go right after the paragraph being built (text boxes)
  objs: boolean; // the paragraph being built held an image, note, comment or the like
  skipped: { item: ReportItem; text: string }[]; // inserted text being left out, innermost last
}

const key = (family: string, name: string) => `${family}\u0000${name}`;
const norm = (s: string) => s.replace(/_20_/g, ' ').trim();

/** The style and its ancestors, nearest first. */
function chain(st: State, family: string, name: string | null): Element[] {
  const out: Element[] = [];
  for (let n = name; n && out.length < 30; ) {
    const el = st.styles.get(key(family, n));
    if (!el || out.includes(el)) break;
    out.push(el);
    n = el.getAttribute('style:parent-style-name');
  }
  return out;
}

/** Text properties the style sets, with a child overriding its parent. */
function styleProps(st: State, name: string | null, into: Props): Props {
  const out = new Map(into);
  for (const el of chain(st, 'text', name).reverse()) {
    for (const tp of Array.from(el.children)) {
      if (tp.tagName !== 'style:text-properties') continue;
      for (const a of Array.from(tp.attributes)) out.set(a.name, a.value);
    }
  }
  return out;
}

function markBits(props: Props): number {
  let b = 0;
  const w = props.get('fo:font-weight');
  if (w === 'bold' || (w && /^\d+$/.test(w) && Number(w) >= 600)) b |= bit('bold');
  const fs = props.get('fo:font-style');
  if (fs === 'italic' || fs === 'oblique') b |= bit('italic');
  const u = props.get('style:text-underline-style');
  if (u && u !== 'none') b |= bit('underline');
  const ls = props.get('style:text-line-through-style');
  const lt = props.get('style:text-line-through-type');
  if (ls ? ls !== 'none' : lt && lt !== 'none') b |= bit('strike');
  if (props.get('fo:font-variant') === 'small-caps') b |= bit('smallCaps');
  const pos = (props.get('style:text-position') ?? '').split(/\s+/)[0];
  if (pos === 'sub' || parseFloat(pos) < 0) b |= bit('subscript');
  else if (pos === 'super' || parseFloat(pos) > 0) b |= bit('superscript');
  return b;
}

const plain = (el: Element): string => {
  let s = '';
  for (const n of Array.from(el.childNodes)) {
    if (n.nodeType === 3) s += (n.nodeValue ?? '').replace(/[ \t\r\n]+/g, ' ');
    else if (n.nodeType === 1) {
      const e = n as Element;
      if (e.tagName === 'text:s') s += ' '.repeat(Number(e.getAttribute('text:c') ?? 1) || 1);
      else s += plain(e);
    }
  }
  return s;
};
const paragraphsText = (el: Element) =>
  Array.from(el.getElementsByTagName('text:p')).map((p) => plain(p).trim()).filter(Boolean).join(' ');

function isQuote(st: State, styleName: string | null): boolean {
  return chain(st, 'paragraph', styleName).some((s) => [s.getAttribute('style:name'), s.getAttribute('style:display-name')].some((n) => n && QUOTE_NAME.test(norm(n))));
}

function addReport(st: State, item: ReportItem): ReportItem {
  st.report.push(item);
  st.objs = true;
  return item;
}

/** Runs of one paragraph's inline content. */
function inline(el: Element, props: Props, runs: PulpNode[], st: State): void {
  const bits = markBits(props);
  for (const n of Array.from(el.childNodes)) {
    if (n.nodeType === 3) {
      const s = (n.nodeValue ?? '').replace(/[ \t\r\n]+/g, ' ');
      if (st.skipped.length > 0) {
        st.skipped[st.skipped.length - 1].text += s;
        st.objs = true;
      } else addText(runs, s, bits);
      continue;
    }
    if (n.nodeType !== 1) continue;
    const e = n as Element;
    const skipping = st.skipped.length > 0;
    switch (e.tagName) {
      case 'text:span':
        inline(e, styleProps(st, e.getAttribute('text:style-name'), props), runs, st);
        break;
      case 'text:s':
        if (skipping) st.skipped[st.skipped.length - 1].text += ' ';
        else addText(runs, ' '.repeat(Number(e.getAttribute('text:c') ?? 1) || 1), bits);
        break;
      case 'text:tab':
        if (!skipping) addText(runs, '\t', bits);
        break;
      case 'text:line-break':
        if (!skipping) runs.push({ type: 'hardBreak' });
        break;
      case 'text:note':
        addReport(st, { kind: 'footnote', detail: plain(e.getElementsByTagName('text:note-body')[0] ?? e).trim(), treatment: 'lost' });
        break;
      case 'office:annotation':
        addReport(st, { kind: 'comment', detail: paragraphsText(e), treatment: 'lost' });
        break;
      case 'text:change':
      case 'text:change-start':
      case 'text:change-end':
        change(e, props, runs, st);
        break;
      case 'draw:frame':
        frame(e, st);
        break;
      case 'draw:image':
        addReport(st, { kind: 'image', detail: 'image', treatment: 'lost' });
        break;
      default:
        if (SHAPES.has(e.tagName)) shape(e, st);
        else if (!IGNORED.has(e.tagName)) inline(e, props, runs, st);
    }
  }
}

function change(e: Element, props: Props, runs: PulpNode[], st: State): void {
  const id = e.getAttribute('text:change-id') ?? e.getAttribute('text:change-ref') ?? '';
  const region = st.regions.get(id);
  if (!region) return;
  if (region.kind === 'insertion') {
    if (e.tagName === 'text:change-start') st.skipped.push({ item: addReport(st, { kind: 'trackedChange', detail: '', treatment: 'lost' }), text: '' });
    else if (e.tagName === 'text:change-end') finishInsertion(st);
  } else if (e.tagName !== 'text:change-end') {
    // A deletion inside one being expanded is a loop; a region used twice fans out without end;
    // too deep a chain would run out of stack. All three refuse the file: it is not repaired.
    if (st.open.includes(id)) throw new ImportError('malformedTrackedChanges', 'tracked change refers to itself');
    if (st.expanded.has(id)) throw new ImportError('malformedTrackedChanges', 'tracked change used more than once');
    if (st.open.length >= st.limits.maxTrackedChangeDepth) throw new ImportError('malformedTrackedChanges', 'tracked changes nested too deeply', 'maxTrackedChangeDepth');
    st.expanded.add(id);
    st.open.push(id);
    // D5: deleted text is the original text, so it goes back where it was.
    const deleted: PulpNode[] = [];
    Array.from(region.el.getElementsByTagName('text:p')).forEach((p, i) => {
      if (i > 0) addText(deleted, ' ', 0);
      inline(p, props, deleted, st);
    });
    st.open.pop();
    for (const d of deleted) addRun(runs, d);
    addReport(st, { kind: 'trackedChange', detail: `deletion: ${plainOf(deleted).trim()} (original text kept)`, treatment: 'degraded' });
  }
}

function finishInsertion(st: State): void {
  const top = st.skipped.pop();
  if (top) top.item.detail = `insertion: ${top.text.trim()} (left out)`;
}

function frame(e: Element, st: State): void {
  const box = e.getElementsByTagName('draw:text-box')[0];
  if (box) shape(box, st);
  else if (e.getElementsByTagName('draw:image').length > 0) {
    addReport(st, { kind: 'image', detail: e.getAttribute('text:anchor-type') === 'as-char' ? 'inline image' : 'image', treatment: 'lost' });
  } else {
    const kind = /draw:object/.test(Array.from(e.children).map((c) => c.tagName).join(' ')) ? 'embedded object' : 'drawing';
    addReport(st, { kind: 'other', detail: kind, treatment: 'lost' });
  }
}

/** A text box becomes plain paragraphs after the paragraph that holds it. */
function shape(content: Element, st: State): void {
  const savedObjs = st.objs;
  const inner: PulpNode[] = [];
  blocks(content, inner, st, {});
  st.objs = savedObjs;
  const text = inner.map((b) => plainOf([b])).join(' ').trim();
  if (inner.length === 0) addReport(st, { kind: 'other', detail: 'drawing', treatment: 'lost' });
  else {
    addReport(st, { kind: 'textBox', detail: `${text}: kept as a plain paragraph`, treatment: 'degraded' });
    st.after.push(...inner);
  }
}

function paragraph(el: Element, out: PulpNode[], st: State, o: Ctx): void {
  const heading = el.tagName === 'text:h';
  const saved = { after: st.after, objs: st.objs };
  st.after = [];
  st.objs = false;
  const runs: PulpNode[] = [];
  inline(el, new Map(), runs, st);
  const content = finishRuns(runs, heading);
  const styleName = el.getAttribute('text:style-name');
  if (content.length === 0) {
    if (!st.objs && !o.inCell && !heading) out.push({ type: 'paragraph' });
  } else if (heading && !o.inList) {
    const level = Math.min(6, Math.max(1, parseInt(el.getAttribute('text:outline-level') ?? '1', 10) || 1));
    out.push({ type: 'heading', attrs: { level }, content });
  } else if (!heading && !o.inList && isQuote(st, styleName)) {
    const para: PulpNode = { type: 'paragraph', content };
    const last = out[out.length - 1];
    if (last && st.quotes.has(last)) last.content?.push(para);
    else {
      const q: PulpNode = { type: 'blockquote', content: [para] };
      st.quotes.add(q);
      out.push(q);
    }
  } else out.push({ type: 'paragraph', content });
  out.push(...st.after);
  st.after = saved.after;
  st.objs = saved.objs;
}

/** The list-style name a paragraph style (or one of its ancestors) points to. */
function listStyleOf(st: State, el: Element): string | undefined {
  const p = el.getElementsByTagName('text:p')[0] ?? el.getElementsByTagName('text:h')[0];
  for (const s of chain(st, 'paragraph', p?.getAttribute('text:style-name') ?? null)) {
    const n = s.getAttribute('style:list-style-name');
    if (n) return n;
  }
  return undefined;
}

function list(el: Element, out: PulpNode[], st: State, o: Ctx): void {
  const depth = (o.list?.depth ?? 0) + 1;
  const style = el.getAttribute('text:style-name') ?? o.list?.style ?? listStyleOf(st, el);
  const level = Array.from(st.listStyles.get(style ?? '')?.children ?? []).find((c) => c.getAttribute('text:level') === String(depth));
  const ordered = level?.tagName === 'text:list-level-style-number';
  const items: PulpNode[] = [];
  for (const item of Array.from(el.children)) {
    if (item.tagName !== 'text:list-item' && item.tagName !== 'text:list-header') continue;
    const content: PulpNode[] = [];
    blocks(item, content, st, { inList: true, list: { style, depth } });
    if (content.length === 0 || content[0].type !== 'paragraph') content.unshift({ type: 'paragraph' });
    items.push({ type: 'listItem', content });
  }
  if (items.length === 0) return;
  if (!ordered) out.push({ type: 'bulletList', content: items });
  else {
    const first = Array.from(el.children).find((c) => c.hasAttribute('text:start-value'));
    const start = parseInt(first?.getAttribute('text:start-value') ?? level?.getAttribute('text:start-value') ?? '1', 10);
    out.push({ type: 'orderedList', attrs: { start: Number.isFinite(start) && start >= 0 ? start : 1 }, content: items });
  }
}

/** A table is not carried: its cell text comes through as plain paragraphs, and the report says so. */
function table(el: Element, out: PulpNode[], st: State, o: Ctx): void {
  const own = (e: Element) => {
    for (let p = e.parentElement; p; p = p.parentElement) if (p.tagName === 'table:table') return p === el;
    return false;
  };
  const rows = Array.from(el.getElementsByTagName('table:table-row')).filter(own);
  let cols = 0;
  for (const c of Array.from(el.getElementsByTagName('table:table-column')).filter(own)) {
    cols += Math.min(1000, parseInt(c.getAttribute('table:number-columns-repeated') ?? '1', 10) || 1);
  }
  if (cols === 0 && rows[0]) cols = Array.from(rows[0].children).filter((c) => c.tagName === 'table:table-cell').length;
  addReport(st, { kind: 'table', detail: `${rows.length}x${cols} table: cell text kept as plain paragraphs`, treatment: 'degraded' });
  st.objs = false;
  blocks(el, out, st, { ...o, inCell: true });
}

function blocks(parent: Element, out: PulpNode[], st: State, o: Ctx): void {
  for (const el of Array.from(parent.children)) {
    switch (el.tagName) {
      case 'text:p':
      case 'text:h':
        paragraph(el, out, st, o);
        break;
      case 'text:list':
        list(el, out, st, o);
        break;
      case 'table:table':
        table(el, out, st, o);
        break;
      default:
        if (el.tagName === 'draw:frame' || el.tagName === 'draw:image' || SHAPES.has(el.tagName)) {
          // Anchored to the page or a section, not to a paragraph: same handling, and any text box paragraphs go here.
          const saved = st.after;
          st.after = [];
          if (el.tagName === 'draw:frame') frame(el, st);
          else if (el.tagName === 'draw:image') addReport(st, { kind: 'image', detail: 'image', treatment: 'lost' });
          else shape(el, st);
          out.push(...st.after);
          st.after = saved;
          st.objs = false;
        } else if (!IGNORED.has(el.tagName) && !el.tagName.endsWith('-decls')) blocks(el, out, st, o);
    }
  }
}

export function importOdt(bytes: Uint8Array, limits: Limits = DEFAULT_LIMITS): ImportResult {
  const files = unpack(bytes, limits);
  const manifest = files['META-INF/manifest.xml'];
  if (manifest && xmlText(manifest, 'manifest.xml').includes('manifest:encryption-data')) throw new ImportError('encrypted');
  const content = files['content.xml'];
  if (!content) throw new ImportError('malformed', 'no content.xml');
  const xml = parseXml(xmlText(content, 'content.xml'), 'content.xml', limits);
  const text = xml.getElementsByTagName('office:text')[0];
  if (!text) throw new ImportError('malformed', 'no office:text');

  const st: State = { styles: new Map(), listStyles: new Map(), regions: new Map(), expanded: new Set(), open: [], limits, report: [], quotes: new WeakSet(), after: [], objs: false, skipped: [] };
  // styles.xml first, so an automatic style in content.xml wins over a named one with the same name.
  const docs = [files['styles.xml'] && parseXml(xmlText(files['styles.xml'], 'styles.xml'), 'styles.xml', limits), xml];
  for (const d of docs) {
    if (!d) continue;
    for (const s of Array.from(d.getElementsByTagName('style:style'))) {
      const name = s.getAttribute('style:name');
      if (name) st.styles.set(key(s.getAttribute('style:family') ?? '', name), s);
    }
    for (const s of Array.from(d.getElementsByTagName('text:list-style'))) {
      const name = s.getAttribute('style:name');
      if (name) st.listStyles.set(name, s);
    }
  }
  for (const r of Array.from(xml.getElementsByTagName('text:changed-region'))) {
    const id = r.getAttribute('text:id') ?? r.getAttribute('xml:id');
    const kind = r.getElementsByTagName('text:insertion').length > 0 ? 'insertion' : r.getElementsByTagName('text:deletion').length > 0 ? 'deletion' : undefined;
    if (id && kind) st.regions.set(id, { kind, el: r });
  }

  const out: PulpNode[] = [];
  blocks(text, out, st, {});
  while (st.skipped.length > 0) finishInsertion(st);
  return { doc: { type: 'doc', content: out.length > 0 ? out : [{ type: 'paragraph' }] }, report: st.report };
}
