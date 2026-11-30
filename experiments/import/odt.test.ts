// @vitest-environment jsdom
// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { importOdt } from './odt';
import { DEFAULT_LIMITS, ImportError } from './types';

const content = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text>${body}</office:text></office:body></office:document-content>`;
const odt = (files: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ImportError) return e.code;
    throw e;
  }
  return undefined;
};

describe('importOdt safety limits', () => {
  it('rejects a zip that declares more than maxUncompressedBytes', () => {
    const bytes = odt({ 'content.xml': content('<text:p>x</text:p>'), 'big.bin': 'a'.repeat(5000) });
    expect(codeOf(() => importOdt(bytes, { ...DEFAULT_LIMITS, maxUncompressedBytes: 1000 }))).toBe('tooLarge');
  });

  it('rejects a zip with more than maxEntries entries', () => {
    const files: Record<string, string> = { 'content.xml': content('') };
    for (let i = 0; i < 5; i++) files[`f${i}.txt`] = 'x';
    expect(codeOf(() => importOdt(odt(files), { ...DEFAULT_LIMITS, maxEntries: 5 }))).toBe('tooLarge');
  });

  it('rejects empty bytes and plain text as notAZip', () => {
    expect(codeOf(() => importOdt(new Uint8Array(0)))).toBe('notAZip');
    expect(codeOf(() => importOdt(strToU8('just some text, not a zip')))).toBe('notAZip');
  });

  it('rejects a zip without content.xml as malformed', () => {
    expect(codeOf(() => importOdt(odt({ 'mimetype': 'application/vnd.oasis.opendocument.text' })))).toBe('malformed');
  });

  it('rejects an encrypted package', () => {
    const manifest = '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data/></manifest:file-entry></manifest:manifest>';
    const bytes = odt({ 'content.xml': content(''), 'META-INF/manifest.xml': manifest });
    expect(codeOf(() => importOdt(bytes))).toBe('encrypted');
  });

  it('rejects XML nested deeper than maxDepth as malformed', () => {
    const deep = '<text:span>'.repeat(50) + 'x' + '</text:span>'.repeat(50);
    const bytes = odt({ 'content.xml': content(`<text:p>${deep}</text:p>`) });
    expect(codeOf(() => importOdt(bytes, { ...DEFAULT_LIMITS, maxDepth: 20 }))).toBe('malformed');
  });

  it('rejects content.xml that is not well-formed as malformed', () => {
    expect(codeOf(() => importOdt(odt({ 'content.xml': '<office:document-content>' })))).toBe('malformed');
  });

  it('shell: plain paragraphs come through', () => {
    const r = importOdt(odt({ 'content.xml': content('<text:p>one</text:p><text:h text:outline-level="1">two</text:h>') }));
    expect(r.doc.content?.map((p) => p.content?.[0]?.text)).toEqual(['one', 'two']);
    expect(r.doc.content?.every((p) => p.type === 'paragraph')).toBe(true);
  });
});
