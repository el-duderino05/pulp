// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { br, doc, h, li, ol, p, quote, t, ul } from '../../src/markdown/test-builders';
import { importRtf } from './rtf';
import { scoreAgainst, toBody } from './score';
import { DEFAULT_LIMITS, ImportError, type ReportItem } from './types';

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

// What follows takes the RTF as written in the specification: `r` is String.raw, so backslashes stay as typed.
const r = String.raw;
const run = (body: string, head = '') => importRtf(bytes(r`{\rtf1\ansi\ansicpg1252\deff0${head}
${body}}`));

describe('importRtf 1a elements', () => {
  it('reads headings from \\outlinelevel', () => {
    expect(run(r`\pard\outlinelevel0 One\par\pard\outlinelevel2 Three\par`).doc).toEqual(doc(h(1, t('One')), h(3, t('Three'))));
  });

  it('reads headings from the style name in \\stylesheet, English or Portuguese, and from a style outline level', () => {
    const head = r`{\stylesheet{\s0 Normal;}{\s1\sbasedon0\snext0 heading 1;}{\s2\sbasedon0 heading 2;}{\s3\sbasedon0 T\u237\'edtulo 3;}{\s4\outlinelevel3 Custom;}{\s5 Title;}}`;
    const body = r`\pard\s1 One\par\pard\s2 Two\par\pard\s3 Three\par\pard\s4 Four\par\pard\s5 Title\par\pard\s0 Plain\par`;
    expect(run(body, head).doc).toEqual(doc(h(1, t('One')), h(2, t('Two')), h(3, t('Three')), h(4, t('Four')), p(t('Title')), p(t('Plain'))));
  });

  it('does not turn the style names into text', () => {
    const head = r`{\stylesheet{\s0 Normal;}{\s1 heading 1;}}`;
    expect(run(r`\pard\s0 Body\par`, head).doc).toEqual(doc(p(t('Body'))));
  });

  it('reads each mark alone and in combination', () => {
    const body = r`{\b bold} {\i italic} {\ul underline} {\strike strike} {\sub sub} {\super sup} {\b\i bolditalic} {\strike\ul\b all}\par`;
    expect(run(body).doc).toEqual(
      doc(
        p(
          t('bold', 'bold'), t(' '), t('italic', 'italic'), t(' '), t('underline', 'underline'), t(' '), t('strike', 'strike'), t(' '),
          t('sub', 'subscript'), t(' '), t('sup', 'superscript'), t(' '), t('bolditalic', 'bold', 'italic'), t(' '), t('all', 'bold', 'underline', 'strike'),
        ),
      ),
    );
  });

  it('switches marks off with \\b0, \\plain and \\nosupersub, and does not take \\ulc0 for underline', () => {
    expect(run(r`\b bold\b0  plain\par`).doc).toEqual(doc(p(t('bold', 'bold'), t(' plain'))));
    expect(run(r`{\i x\plain y}\par`).doc).toEqual(doc(p(t('x', 'italic'), t('y'))));
    expect(run(r`{\super up\nosupersub down}\par`).doc).toEqual(doc(p(t('up', 'superscript'), t('down'))));
    expect(run(r`{\ulc0 x}{\ul\ulnone y}\par`).doc).toEqual(doc(p(t('xy'))));
  });

  it('reads small caps', () => {
    expect(run(r`{\scaps x}\par`).doc).toEqual(doc(p(t('x', 'smallCaps'))));
  });

  it('reads a line break inside a paragraph, and a heading turns it into a space', () => {
    expect(run(r`First line\line second line\par`).doc).toEqual(doc(p(t('First line'), br(), t('second line'))));
    expect(run(r`\pard\outlinelevel0 a\line b\par`).doc).toEqual(doc(h(1, t('a b'))));
  });

  const lists =
    r`{\*\listtable{\list\listtemplateid1{\listlevel\levelnfc23\leveljc0\levelstartat1{\leveltext \'01\u61623 ?;}{\levelnumbers;}}{\listlevel\levelnfc23\levelstartat1{\leveltext \'01\u61623 ?;}{\levelnumbers;}}\listid1}` +
    r`{\list\listtemplateid2{\listlevel\levelnfc0\levelstartat3{\leveltext \'02\'00.;}{\levelnumbers\'01;}}\listid2}` +
    r`{\list\listtemplateid3{\listlevel\levelnfc255\levelstartat1{\leveltext \'00;}{\levelnumbers;}}\listid3}}` +
    r`{\*\listoverridetable{\listoverride\listid1\listoverridecount0\ls1}{\listoverride\listid2\listoverridecount0\ls2}{\listoverride\listid3\listoverridecount0\ls3}}`;
  const item = (ls: number, lvl: number, text: string) => r`\pard\plain{\listtext\pard\plain \u61623\'3f\tab}\ilvl${String(lvl)}\ls${String(ls)} ${text}\par`;

  it('reads a bullet list nested two deep from \\ls and \\ilvl', () => {
    const body = item(1, 0, 'Bullet one') + item(1, 1, 'Bullet nested') + item(1, 0, 'Bullet two');
    expect(run(body, lists).doc).toEqual(doc(ul(li(p(t('Bullet one')), ul(li(p(t('Bullet nested'))))), li(p(t('Bullet two'))))));
  });

  it('reads a numbered list starting at 3 from the list table', () => {
    const body = item(2, 0, 'Third') + item(2, 0, 'Fourth');
    expect(run(body, lists).doc).toEqual(doc(ol(3, li(p(t('Third'))), li(p(t('Fourth'))))));
  });

  it('keeps the paragraph properties when \\pard appears inside the list text group', () => {
    expect(run(r`\pard\ls1\ilvl0{\listtext\pard\plain x\tab}Item\par`, lists).doc).toEqual(doc(ul(li(p(t('Item'))))));
  });

  it('keeps list text out of the body and treats a list level with no numbering as plain text', () => {
    expect(run(r`\pard\ls3\ilvl0 Plain\par`, lists).doc).toEqual(doc(p(t('Plain'))));
  });

  it('starts a new list when the list changes', () => {
    const body = item(1, 0, 'a') + item(2, 0, 'b');
    expect(run(body, lists).doc).toEqual(doc(ul(li(p(t('a')))), ol(3, li(p(t('b'))))));
  });

  const depthOf = (n: { content?: unknown[] }): number => 1 + Math.max(0, ...((n.content ?? []) as { content?: unknown[] }[]).map(depthOf));
  it('clamps \\ilvl to 0..8, so a rising \\ilvl cannot build a deep document', () => {
    let body = '';
    for (let i = 0; i < 300; i++) body += item(1, i, 'x');
    const res = run(body, lists);
    expect(depthOf(res.doc)).toBeLessThanOrEqual(2 * 9 + 3);
    expect(() => toBody(res)).not.toThrow();
  });

  it('survives a huge run of rising \\ilvl', () => {
    let body = '';
    for (let i = 0; i < 20000; i++) body += item(1, i, 'x');
    expect(() => toBody(run(body, lists))).not.toThrow();
  });

  it('refuses a list nested deeper than maxRtfGroupDepth as malformed', () => {
    let body = '';
    for (let i = 0; i < 9; i++) body += item(1, i, 'x');
    const input = bytes(r`{\rtf1\ansi${lists}
${body}}`);
    expect(codeOf(() => importRtf(input, { ...DEFAULT_LIMITS, maxRtfGroupDepth: 8 }))).toBe('malformed');
  });

  it('reads bullets from \\pntext', () => {
    const body = r`\pard{\pntext\pard\plain\f3 \'b7\tab}{\*\pn\pnlvlblt\pnf3\pnindent360{\pntxtb\'b7}}one\par\pard{\pntext\pard\plain\f3 \'b7\tab}{\*\pn\pnlvlblt\pnf3{\pntxtb\'b7}}two\par`;
    expect(run(body).doc).toEqual(doc(ul(li(p(t('one'))), li(p(t('two'))))));
  });

  it('reads a numbered list from \\pntext, with its start from \\pnstart', () => {
    const body = r`\pard{\pntext\pard\plain 3.\tab}{\*\pn\pnlvlbody\pndec\pnstart3{\pntxta .}}Third\par\pard{\pntext\pard\plain 4.\tab}{\*\pn\pnlvlbody\pndec\pnstart3{\pntxta .}}Fourth\par`;
    expect(run(body).doc).toEqual(doc(ol(3, li(p(t('Third'))), li(p(t('Fourth'))))));
  });

  it('takes the start of a \\pntext list from its first number when there is no \\pnstart', () => {
    expect(run(r`\pard{\pntext 7.\tab}Seven\par`).doc).toEqual(doc(ol(7, li(p(t('Seven'))))));
  });

  const sheet = r`{\stylesheet{\s0 Normal;}{\s32\sbasedon0\snext0 Quote;}{\s33 Cita\u231\'e7\u227\'e3o;}{\s34\sbasedon32 My quote;}{\s35\sbasedon0 Quotations;}}`;
  it.each([32, 33, 34, 35])('reads paragraph style %i as a quote', (n) => {
    expect(run(r`\pard\s${String(n)} A quoted line.\par`, sheet).doc).toEqual(doc(quote(p(t('A quoted line.')))));
  });

  it('joins consecutive quote paragraphs into one quote', () => {
    expect(run(r`\pard\s32 a\par\pard\s32 b\par\pard\s0 c\par`, sheet).doc).toEqual(doc(quote(p(t('a')), p(t('b'))), p(t('c'))));
  });

  it('reads smart quotes, dashes and accents, with or without \\u', () => {
    const body = r`Ol\'e1, \'e7a va \emdash  \'93aspas\'94, \lquote simples\rquote , \ldblquote x\rdblquote  \endash  \u8220\'93y\u8221\'94\par`;
    expect(run(body).doc).toEqual(doc(p(t('Olá, ça va — “aspas”, ‘simples’, “x” – “y”'))));
  });

  it('decodes Greek and Arabic from the code page of the font they are set in', () => {
    const head = r`{\fonttbl{\f0\fnil\fcharset0 Arial;}{\f1\fnil\fcharset161 Arial;}{\f2\fswiss\fcharset178 Arial;}}`;
    expect(run(r`{\f1 \'c3\'e5\'e9\'dc} {\f2 \'e3\'d1\'cd\'c8\'c7}\par`, head).doc).toEqual(doc(p(t('Γειά مرحبا'))));
  });

  it('reads Chinese from \\u', () => {
    expect(run(r`\u20320?\u22909?\par`).doc).toEqual(doc(p(t('你好'))));
  });

  it('normalises every text run to NFC', () => {
    expect(run(r`Cafe\u769? {\b nai\u776?ve}\par`).doc).toEqual(doc(p(t('Café '), t('naïve', 'bold'))));
  });

  it('gives an empty document one empty paragraph', () => {
    expect(run('').doc).toEqual(doc(p()));
  });
});

describe('importRtf report', () => {
  const tbl = r`\trowd\cellx4252\cellx8504`;
  const tableReport = [{ kind: 'table', detail: '2x2 table: cell text kept as plain paragraphs', treatment: 'degraded' }];

  it('reports a table (cells ended by \\cell) and keeps its cell text as plain paragraphs', () => {
    const body = r`before\par ${tbl}\pard\intbl A1\cell B1\cell\row ${tbl}\pard\intbl A2\cell B2\cell\row\pard after\par`;
    const res = run(body);
    expect(res.doc).toEqual(doc(p(t('before')), p(t('A1')), p(t('B1')), p(t('A2')), p(t('B2')), p(t('after'))));
    expect(res.report).toEqual(tableReport);
  });

  it('reports a table once when each row is written the way Word writes it', () => {
    const body = r`${tbl}\pard\intbl{A1\cell B1\cell }\pard\intbl{${tbl}\row}\pard\intbl{A2\cell B2\cell }\pard\intbl{${tbl}\row}\pard after\par`;
    const res = run(body);
    expect(res.doc).toEqual(doc(p(t('A1')), p(t('B1')), p(t('A2')), p(t('B2')), p(t('after'))));
    expect(res.report).toEqual(tableReport);
  });

  it('drops empty table cells', () => {
    expect(run(r`${tbl}\pard\intbl A\cell\cell\row\pard after\par`).doc).toEqual(doc(p(t('A')), p(t('after'))));
  });

  const footnote = [{ kind: 'footnote', detail: 'The footnote text.', treatment: 'lost' }];
  it('reports a footnote (LibreOffice form) and leaves its text out of the body', () => {
    const res = run(r`Footnote here{{\super \chftn{\*\footnote \chftn\pard\plain \s69{ }{The footnote text.}}}}\par`);
    expect(res.doc).toEqual(doc(p(t('Footnote here'))));
    expect(res.report).toEqual(footnote);
  });

  it('reports a footnote (Word form)', () => {
    const res = run(r`Footnote here{\super \chftn {\footnote \pard\plain\s35 {\super \chftn }{ The footnote text.}}}\par next\par`);
    expect(res.doc).toEqual(doc(p(t('Footnote here')), p(t('next'))));
    expect(res.report).toEqual(footnote);
  });

  const image = [{ kind: 'image', detail: 'inline image', treatment: 'lost' }];
  it('reports an image once and drops the paragraph it leaves empty', () => {
    const res = run(r`a\par{{\pict\picw40\pngblip 89504e470d0a}}\par b\par`);
    expect(res.doc).toEqual(doc(p(t('a')), p(t('b'))));
    expect(res.report).toEqual(image);
  });

  it('reports a Word image once although Word writes it twice', () => {
    const res = run(r`{{\*\shppict{\pict\pngblip 89504e47}}{\nonshppict{\pict\wmetafile8 0102}}}\par`);
    expect(res.doc).toEqual(doc(p()));
    expect(res.report).toEqual(image);
  });

  it('reports a comment and keeps the words it covers', () => {
    const res = run(r`{\*\atrfstart 0}Commented words{\*\atrfend 0}{\*\atnid GC}{\*\atnauthor Gon\'e7alo}\chatn{\*\annotation{\*\atnref 0}{\*\atndate 1}\pard\plain\s39 {\chatn }{The comment text.}}\par`);
    expect(res.doc).toEqual(doc(p(t('Commented words'))));
    expect(res.report).toEqual([{ kind: 'comment', detail: 'The comment text.', treatment: 'lost' }]);
  });

  it('leaves out inserted text and reports it (D5)', () => {
    const res = run(r`Keep this. {\revised\revauth1\revdttm1 Inserted words.}\par`);
    expect(res.doc).toEqual(doc(p(t('Keep this. '))));
    expect(res.report).toEqual([{ kind: 'trackedChange', detail: 'insertion: Inserted words. (left out)', treatment: 'lost' }]);
  });

  it('keeps deleted text and reports it (D5)', () => {
    const res = run(r`Keep this. {\deleted\revauthdel1\revdttmdel1 Deleted words.}\par`);
    expect(res.doc).toEqual(doc(p(t('Keep this. Deleted words.'))));
    expect(res.report).toEqual([{ kind: 'trackedChange', detail: 'deletion: Deleted words. (original text kept)', treatment: 'degraded' }]);
  });

  it('drops a paragraph made only of inserted text', () => {
    expect(run(r`a\par{\revised x}\par b\par`).doc).toEqual(doc(p(t('a')), p(t('b'))));
  });

  const box = [{ kind: 'textBox', detail: 'Text box content: kept as a plain paragraph', treatment: 'degraded' }];
  it('reads a LibreOffice text box as a paragraph after its host paragraph', () => {
    const shape = r`{\field{\*\fldinst SHAPE }{\fldrslt{\shp{\*\shpinst\shpleft-261{\sp{\sn shapeType}{\sv 1}}{\sp{\sn wzName}{\sv Caixa}}{\shptxt\s73\sb0{\loch Text box content}\par \pard}}}}}`;
    const res = run(r`${shape}After the text box.\par`);
    expect(res.doc).toEqual(doc(p(t('After the text box.')), p(t('Text box content'))));
    expect(res.report).toEqual(box);
  });

  it('reads a Word text box the same way and ignores its \\shprslt copy', () => {
    const shape = r`{\shp{\*\shpinst\shpleft-261{\sp{\sn shapeType}{\sv 202}}{\shptxt \pard\plain Text box content\par }}{\shprslt{\*\do\dobxcolumn{\dptxbx{\dptxbxtext\pard\plain Text box content\par }}}}}`;
    const res = run(r`${shape}After the text box.\par`);
    expect(res.doc).toEqual(doc(p(t('After the text box.')), p(t('Text box content'))));
    expect(res.report).toEqual(box);
  });

  it('reports a shape without text as lost', () => {
    const res = run(r`x{\shp{\*\shpinst{\sp{\sn shapeType}{\sv 1}}}}\par`);
    expect(res.doc).toEqual(doc(p(t('x'))));
    expect(res.report).toEqual([{ kind: 'other', detail: 'drawing', treatment: 'lost' }]);
  });
});

describe('importRtf on the sample library', () => {
  const SAMPLES = join(process.cwd(), 'experiments/import/samples');
  const sample = (name: string) => new Uint8Array(readFileSync(join(SAMPLES, name)));
  const expected = readFileSync(join(SAMPLES, 'expected.md'), 'utf8');
  const expectedReport = JSON.parse(readFileSync(join(SAMPLES, 'expected-report.json'), 'utf8')) as ReportItem[];
  const sorted = (items: ReportItem[]) => items.map((i) => JSON.stringify(i)).sort();

  it.each(['lo.rtf', 'word.rtf'])('%s matches the answer key and reports every feature Pulp cannot hold', (name) => {
    const res = importRtf(sample(name));
    expect(scoreAgainst(toBody(res), expected)).toEqual({ missing: [], extra: [] });
    expect(sorted(res.report)).toEqual(sorted(expectedReport));
  });
});
