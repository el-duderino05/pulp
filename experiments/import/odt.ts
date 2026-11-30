// SPDX-License-Identifier: MPL-2.0
import { unzipSync } from 'fflate';
import type { PulpNode } from '../../src/markdown';
import { DEFAULT_LIMITS, ImportError, type ImportResult, type Limits, type ReportItem } from './types';

const SKIPPED = new Set(['office:annotation', 'text:note', 'draw:frame', 'draw:custom-shape']);
const BLOCKS = new Set(['text:p', 'text:h']);

function unpack(bytes: Uint8Array, limits: Limits): Record<string, Uint8Array> {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new ImportError('notAZip');
  let entries = 0;
  let declared = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      // The filter sees every entry before anything is inflated, so a zip bomb is refused by its declared sizes.
      filter: (f) => {
        if (++entries > limits.maxEntries) throw new ImportError('tooLarge', 'too many entries');
        declared += f.originalSize;
        if (declared > limits.maxUncompressedBytes) throw new ImportError('tooLarge', 'declared size too large');
        return f.name === 'content.xml' || f.name === 'META-INF/manifest.xml';
      },
    });
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError('malformed', 'unreadable zip');
  }
  // shortcut: a lying header is caught only by fflate's own size checks, plus this total on what was inflated.
  const actual = Object.values(files).reduce((n, f) => n + f.length, 0);
  if (actual > limits.maxUncompressedBytes) throw new ImportError('tooLarge', 'inflated size too large');
  return files;
}

function parseXml(bytes: Uint8Array, maxDepth: number): Document {
  const xml = new DOMParser().parseFromString(new TextDecoder('utf-8').decode(bytes), 'application/xml');
  if (xml.getElementsByTagName('parsererror').length > 0 || !xml.documentElement) throw new ImportError('malformed', 'content.xml is not well-formed');
  // Iterative, so a hostile depth cannot overflow the stack here.
  const stack: [Element, number][] = [[xml.documentElement, 1]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    if (top[1] > maxDepth) throw new ImportError('malformed', 'XML nested too deeply');
    for (const c of Array.from(top[0].children)) stack.push([c, top[1] + 1]);
  }
  return xml;
}

function textOf(el: Element): string {
  let s = '';
  for (const n of Array.from(el.childNodes)) {
    if (n.nodeType === 3) s += n.nodeValue ?? '';
    else if (n.nodeType === 1) {
      const e = n as Element;
      if (SKIPPED.has(e.tagName)) continue;
      if (e.tagName === 'text:s') s += ' '.repeat(Number(e.getAttribute('text:c') ?? 1) || 1);
      else s += textOf(e);
    }
  }
  return s;
}

export function importOdt(bytes: Uint8Array, limits: Limits = DEFAULT_LIMITS): ImportResult {
  const files = unpack(bytes, limits);
  const manifest = files['META-INF/manifest.xml'];
  if (manifest && new TextDecoder('utf-8').decode(manifest).includes('manifest:encryption-data')) throw new ImportError('encrypted');
  const content = files['content.xml'];
  if (!content) throw new ImportError('malformed', 'no content.xml');
  const xml = parseXml(content, limits.maxDepth);

  const blocks: PulpNode[] = [];
  const text = xml.getElementsByTagName('office:text')[0];
  if (!text) throw new ImportError('malformed', 'no office:text');
  // Shell: every top-level paragraph or heading as a plain paragraph (no inline marks, lists or tables yet).
  for (const el of Array.from(text.getElementsByTagName('*'))) {
    if (!BLOCKS.has(el.tagName)) continue;
    let inner = false;
    for (let p = el.parentElement; p && p !== text; p = p.parentElement) if (BLOCKS.has(p.tagName)) inner = true;
    if (inner) continue;
    const t = textOf(el);
    blocks.push(t ? { type: 'paragraph', content: [{ type: 'text', text: t }] } : { type: 'paragraph' });
  }
  const report: ReportItem[] = [];
  return { doc: { type: 'doc', content: blocks }, report };
}
