// SPDX-License-Identifier: MPL-2.0
// Hostile ODT and RTF files, built here in code (no binary fixtures). Each runs in a child process
// with a deadline, so an importer that loops forever is killed and fails its test instead of hanging CI.
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { Limits } from './limits';

const DEADLINE_MS = 20_000;
const TEST_TIMEOUT_MS = DEADLINE_MS + 10_000;

interface Outcome {
  ok: boolean;
  blocks?: number;
  name?: string;
  code?: string;
  limit?: string;
  message?: string;
}

function runHostile(kind: 'odt' | 'rtf', bytes: Uint8Array, limits: Partial<Limits> = {}): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(new URL('./hostile/worker.mjs', import.meta.url)), [], {
      execArgv: ['--no-warnings'],
      serialization: 'advanced',
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`importer did not finish within ${DEADLINE_MS} ms`));
    }, DEADLINE_MS);
    child.once('message', (m) => {
      clearTimeout(timer);
      resolve(m as Outcome);
    });
    child.once('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`importer process exited with code ${code} before answering`));
    });
    child.send({ kind, bytes, limits });
  });
}

const NS = [
  'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"',
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"',
  'xmlns:dc="http://purl.org/dc/elements/1.1/"',
].join(' ');
const content = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${NS}><office:body><office:text>${body}</office:text></office:body></office:document-content>`;
const odt = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
const rtf = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

/** Rewrites every size field the zip declares (local headers and central directory) to `size`. */
function lieAboutSizes(zip: Uint8Array, size: number): Uint8Array {
  const out = zip.slice();
  const v = new DataView(out.buffer);
  for (let i = 0; i + 4 <= out.length; i++) {
    const sig = v.getUint32(i, true);
    if (sig === 0x04034b50) v.setUint32(i + 22, size, true);
    else if (sig === 0x02014b50) v.setUint32(i + 24, size, true);
  }
  return out;
}

const del = (id: string, inner: string) =>
  `<text:changed-region text:id="${id}"><text:deletion><office:change-info><dc:creator>x</dc:creator></office:change-info><text:p>${inner}</text:p></text:deletion></text:changed-region>`;
const ref = (id: string) => `<text:change text:change-id="${id}"/>`;
/** n deletion regions, each one holding a reference to the next. */
const chain = (n: number) =>
  `<text:tracked-changes>${Array.from({ length: n }, (_, i) => del(`r${i}`, i === n - 1 ? 'end' : ref(`r${i + 1}`))).join('')}</text:tracked-changes><text:p>${ref('r0')}</text:p>`;

describe('hostile ODT: zip', { timeout: TEST_TIMEOUT_MS }, () => {
  it('refuses a zip bomb by its real ratio, past 1 MB of output', async () => {
    const bomb = odt({ 'content.xml': content(`<text:p>x</text:p>${' '.repeat(3_000_000)}`) });
    expect(await runHostile('odt', bomb)).toMatchObject({ ok: false, code: 'tooLarge', limit: 'maxCompressionRatio' });
  });

  it('does not trust sizes the zip declares: a bomb that claims to be 10 bytes is still refused', async () => {
    const bomb = lieAboutSizes(odt({ 'content.xml': content(`<text:p>x</text:p>${' '.repeat(3_000_000)}`) }), 10);
    expect(await runHostile('odt', bomb)).toMatchObject({ ok: false, code: 'tooLarge', limit: 'maxCompressionRatio' });
  });

  it('counts what really comes out against the total limit, whatever the zip declares', async () => {
    const zip = lieAboutSizes(odt({ 'content.xml': content('<text:p>x</text:p>'), 'other.bin': 'abc'.repeat(2000) }), 1);
    expect(await runHostile('odt', zip, { maxUncompressedBytes: 2000 })).toMatchObject({ ok: false, code: 'tooLarge', limit: 'maxUncompressedBytes' });
  });

  it('refuses too many entries and names the limit', async () => {
    const files: Record<string, string> = { 'content.xml': content('') };
    for (let i = 0; i < 20; i++) files[`f${i}`] = 'x';
    expect(await runHostile('odt', odt(files), { maxEntries: 10 })).toMatchObject({ ok: false, code: 'tooLarge', limit: 'maxEntries' });
  });

  it('refuses an entry whose data runs past the end of the file', async () => {
    const zip = odt({ 'content.xml': content('<text:p>x</text:p>') });
    const cut = zip.slice(0, 40); // local header and a few data bytes, no central directory
    expect(await runHostile('odt', cut)).toMatchObject({ ok: false, code: 'malformed' });
  });

  it('still reads an ordinary small document', async () => {
    expect(await runHostile('odt', odt({ 'content.xml': content('<text:p>one</text:p><text:p>two</text:p>') }))).toEqual({ ok: true, blocks: 2 });
  });
});

describe('hostile ODT: XML', { timeout: TEST_TIMEOUT_MS }, () => {
  it('refuses XML nested deeper than 256', async () => {
    const deep = '<text:span>'.repeat(300) + 'x' + '</text:span>'.repeat(300);
    expect(await runHostile('odt', odt({ 'content.xml': content(`<text:p>${deep}</text:p>`) }))).toMatchObject({ ok: false, code: 'malformed', limit: 'maxXmlDepth' });
  });

  it('refuses XML nested 100,000 deep with a typed error, not a crash', async () => {
    // Short tags keep the part under 1 MB, so the ratio limit cannot refuse it first.
    const deep = '<a>'.repeat(100_000) + 'x' + '</a>'.repeat(100_000);
    expect(await runHostile('odt', odt({ 'content.xml': content(`<text:p>${deep}</text:p>`) }))).toMatchObject({ ok: false, code: 'malformed', limit: 'maxXmlDepth' });
  });

  it('accepts XML nested 200 deep', async () => {
    const deep = '<text:span>'.repeat(200) + 'x' + '</text:span>'.repeat(200);
    expect(await runHostile('odt', odt({ 'content.xml': content(`<text:p>${deep}</text:p>`) }))).toMatchObject({ ok: true });
  });

  it('refuses a part with more elements than the limit and names it', async () => {
    const many = '<text:p>x</text:p>'.repeat(200);
    expect(await runHostile('odt', odt({ 'content.xml': content(many) }), { maxXmlElements: 100 })).toMatchObject({ ok: false, code: 'tooLarge', limit: 'maxXmlElements' });
  });
});

describe('hostile ODT: tracked changes', { timeout: TEST_TIMEOUT_MS }, () => {
  it('refuses a deletion that refers to itself', async () => {
    const xml = `<text:tracked-changes>${del('a', `x${ref('a')}`)}</text:tracked-changes><text:p>${ref('a')}</text:p>`;
    expect(await runHostile('odt', odt({ 'content.xml': content(xml) }))).toMatchObject({ ok: false, code: 'malformedTrackedChanges' });
  });

  it('refuses two deletions that refer to each other', async () => {
    const xml = `<text:tracked-changes>${del('a', ref('b'))}${del('b', ref('a'))}</text:tracked-changes><text:p>${ref('a')}</text:p>`;
    expect(await runHostile('odt', odt({ 'content.xml': content(xml) }))).toMatchObject({ ok: false, code: 'malformedTrackedChanges' });
  });

  it('refuses deletions nested 65 deep and names the limit', async () => {
    expect(await runHostile('odt', odt({ 'content.xml': content(chain(65)) }))).toMatchObject({ ok: false, code: 'malformedTrackedChanges', limit: 'maxTrackedChangeDepth' });
  });

  it('accepts deletions nested exactly 64 deep', async () => {
    expect(await runHostile('odt', odt({ 'content.xml': content(chain(64)) }))).toEqual({ ok: true, blocks: 1 });
  });

  it('refuses a 20,000-deep chain with a typed error, not a stack overflow', async () => {
    expect(await runHostile('odt', odt({ 'content.xml': content(chain(20_000)) }))).toMatchObject({ ok: false, code: 'malformedTrackedChanges' });
  });

  it('accepts deletions nested 10 deep', async () => {
    expect(await runHostile('odt', odt({ 'content.xml': content(chain(10)) }))).toEqual({ ok: true, blocks: 1 });
  });
});

describe('hostile RTF', { timeout: TEST_TIMEOUT_MS }, () => {
  it('refuses groups nested deeper than 256', async () => {
    expect(await runHostile('rtf', rtf(`{\\rtf1 ${'{'.repeat(300)}x${'}'.repeat(300)}}`))).toMatchObject({ ok: false, code: 'malformed', limit: 'maxRtfGroupDepth' });
  });

  it('accepts groups nested 200 deep', async () => {
    expect(await runHostile('rtf', rtf(`{\\rtf1 ${'{'.repeat(200)}x${'}'.repeat(200)}}`))).toMatchObject({ ok: true });
  });

  it('gets through a million empty groups quickly', async () => {
    expect(await runHostile('rtf', rtf(`{\\rtf1 ${'{}'.repeat(1_000_000)}x\\par}`))).toMatchObject({ ok: true });
  });

  it('skips \\bin data, even when it holds braces', async () => {
    expect(await runHostile('rtf', rtf('{\\rtf1 {\\*\\pict\\bin4 {{{{}after\\par}'))).toEqual({ ok: true, blocks: 1 });
  });

  it('refuses a \\bin length over the total-size limit', async () => {
    expect(await runHostile('rtf', rtf('{\\rtf1 {\\*\\pict\\bin999999999 x}}'))).toMatchObject({ ok: false, code: 'tooLarge', limit: 'maxUncompressedBytes' });
  });

  it('refuses a \\bin length with hundreds of digits', async () => {
    expect(await runHostile('rtf', rtf(`{\\rtf1 {\\*\\pict\\bin${'9'.repeat(400)} x}}`))).toMatchObject({ ok: false, code: 'tooLarge', limit: 'maxUncompressedBytes' });
  });

  it('refuses a \\bin length past the end of the file', async () => {
    expect(await runHostile('rtf', rtf('{\\rtf1 {\\*\\pict\\bin50 abc}}'))).toMatchObject({ ok: false, code: 'malformed' });
  });

  it('refuses a negative \\bin length', async () => {
    expect(await runHostile('rtf', rtf('{\\rtf1 {\\*\\pict\\bin-5 abc}}'))).toMatchObject({ ok: false, code: 'malformed' });
  });

  it('refuses an RTF file larger than the total-size limit', async () => {
    expect(await runHostile('rtf', rtf(`{\\rtf1 ${'x'.repeat(5000)}}`), { maxUncompressedBytes: 1000 })).toMatchObject({ ok: false, code: 'tooLarge', limit: 'maxUncompressedBytes' });
  });

  it('gets through a huge \\uc skip count and a very long control word', async () => {
    expect(await runHostile('rtf', rtf(`{\\rtf1\\uc999999999 \\u65 ab {\\${'a'.repeat(2_000_000)} x}\\par}`))).toMatchObject({ ok: true });
  });

  it('refuses unbalanced braces from a cut-off file', async () => {
    expect(await runHostile('rtf', rtf(`{\\rtf1 ${'{'.repeat(100)}`))).toMatchObject({ ok: false, code: 'malformed' });
  });
});
