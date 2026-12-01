// @vitest-environment jsdom
// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { br, doc, h, li, ol, p, quote, t, ul } from '../../src/markdown/test-builders';
import { importOdt } from './odt';
import { scoreAgainst, toBody } from './score';
import { DEFAULT_LIMITS, ImportError, type ReportItem } from './types';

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

  it('rejects XML nested deeper than maxXmlDepth as malformed', () => {
    const deep = '<text:span>'.repeat(50) + 'x' + '</text:span>'.repeat(50);
    const bytes = odt({ 'content.xml': content(`<text:p>${deep}</text:p>`) });
    expect(codeOf(() => importOdt(bytes, { ...DEFAULT_LIMITS, maxXmlDepth: 20 }))).toBe('malformed');
  });

  it('rejects content.xml that is not well-formed as malformed', () => {
    expect(codeOf(() => importOdt(odt({ 'content.xml': '<office:document-content>' })))).toBe('malformed');
  });

  it('reads a paragraph and a heading', () => {
    const r = importOdt(odt({ 'content.xml': content('<text:p>one</text:p><text:h text:outline-level="1">two</text:h>') }));
    expect(r.doc).toEqual(doc(p(t('one')), h(1, t('two'))));
  });
});

describe('importOdt refuses DOCTYPE', () => {
  const doctype = '<!DOCTYPE office:document-content [<!ENTITY x "boom">]>';
  const withDoctype = (body: string) => content(body).replace('<office:document-content', `${doctype}<office:document-content`);

  it('rejects content.xml that declares a DOCTYPE or an ENTITY', () => {
    expect(codeOf(() => importOdt(odt({ 'content.xml': withDoctype('<text:p>&x;</text:p>') })))).toBe('malformed');
  });

  it('rejects styles.xml that declares a DOCTYPE', () => {
    const bytes = odt({ 'content.xml': content('<text:p>x</text:p>'), 'styles.xml': `${doctype}<office:document-styles/>` });
    expect(codeOf(() => importOdt(bytes))).toBe('malformed');
  });

  it('rejects a manifest that declares a DOCTYPE', () => {
    const bytes = odt({ 'content.xml': content('<text:p>x</text:p>'), 'META-INF/manifest.xml': `${doctype}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>` });
    expect(codeOf(() => importOdt(bytes))).toBe('malformed');
  });
});

const NS = [
  'office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"',
  'text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"',
  'style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"',
  'fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"',
  'table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"',
  'draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"',
  'xlink="http://www.w3.org/1999/xlink"',
  'svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"',
  'dc="http://purl.org/dc/elements/1.1/"',
]
  .map((n) => `xmlns:${n}`)
  .join(' ');
const full = (body: string, auto = '') =>
  `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${NS}><office:automatic-styles>${auto}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`;
const stylesXml = (named: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><office:document-styles ${NS}><office:styles>${named}</office:styles></office:document-styles>`;
const run = (body: string, auto = '', named = '') =>
  importOdt(odt({ 'content.xml': full(body, auto), ...(named ? { 'styles.xml': stylesXml(named) } : {}) }));
const textStyle = (name: string, props: string, parent = '') =>
  `<style:style style:name="${name}" style:family="text"${parent ? ` style:parent-style-name="${parent}"` : ''}><style:text-properties ${props}/></style:style>`;

describe('importOdt 1a elements', () => {
  it('reads headings by their outline level', () => {
    const r = run('<text:h text:outline-level="1">One</text:h><text:h text:outline-level="3">Three</text:h>');
    expect(r.doc).toEqual(doc(h(1, t('One')), h(3, t('Three'))));
  });

  it('reads each mark alone and in combination, whatever the style is called', () => {
    const auto = [
      textStyle('B', 'fo:font-weight="bold"'),
      textStyle('I', 'fo:font-style="italic"'),
      textStyle('U', 'style:text-underline-style="solid"'),
      textStyle('S', 'style:text-line-through-style="solid"'),
      textStyle('Sub', 'style:text-position="sub 58%"'),
      textStyle('Sup', 'style:text-position="super 58%"'),
      textStyle('Bius', 'fo:font-weight="bold" style:text-underline-style="solid" style:text-line-through-style="solid"'),
    ].join('');
    const spans = ['B', 'I', 'U', 'S', 'Sub', 'Sup', 'Bius'].map((s) => `<text:span text:style-name="${s}">${s}</text:span>`).join(' ');
    const r = run(`<text:p>${spans}</text:p>`, auto);
    expect(r.doc).toEqual(
      doc(
        p(
          t('B', 'bold'), t(' '), t('I', 'italic'), t(' '), t('U', 'underline'), t(' '), t('S', 'strike'), t(' '),
          t('Sub', 'subscript'), t(' '), t('Sup', 'superscript'), t(' '), t('Bius', 'bold', 'underline', 'strike'),
        ),
      ),
    );
  });

  it('reads small caps', () => {
    const r = run('<text:p><text:span text:style-name="C">x</text:span></text:p>', textStyle('C', 'fo:font-variant="small-caps"'));
    expect(r.doc).toEqual(doc(p(t('x', 'smallCaps'))));
  });

  it('inherits a mark from the parent style of an automatic style', () => {
    const named = textStyle('Strong', 'fo:font-weight="bold"');
    const auto = textStyle('T1', 'fo:font-size="12pt"', 'Strong');
    const r = run('<text:p><text:span text:style-name="T1">loud</text:span> quiet</text:p>', auto, named);
    expect(r.doc).toEqual(doc(p(t('loud', 'bold'), t(' quiet'))));
  });

  it('lets a child style switch an inherited mark off', () => {
    const named = textStyle('Strong', 'fo:font-weight="bold"');
    const auto = textStyle('T1', 'fo:font-weight="normal"', 'Strong');
    const r = run('<text:p><text:span text:style-name="T1">plain</text:span></text:p>', auto, named);
    expect(r.doc).toEqual(doc(p(t('plain'))));
  });

  it('adds the marks of nested spans', () => {
    const auto = textStyle('B', 'fo:font-weight="bold"') + textStyle('I', 'fo:font-style="italic"');
    const r = run('<text:p><text:span text:style-name="B">a<text:span text:style-name="I">b</text:span></text:span></text:p>', auto);
    expect(r.doc).toEqual(doc(p(t('a', 'bold'), t('b', 'bold', 'italic'))));
  });

  it('reads a line break inside a paragraph', () => {
    const r = run('<text:p>First line<text:line-break/>second line</text:p>');
    expect(r.doc).toEqual(doc(p(t('First line'), br(), t('second line'))));
  });

  it('turns a line break inside a heading into a space', () => {
    const r = run('<text:h text:outline-level="1">a<text:line-break/>b</text:h>');
    expect(r.doc).toEqual(doc(h(1, t('a b'))));
  });

  it('reads text:s as spaces', () => {
    expect(run('<text:p>a<text:s text:c="3"/>b</text:p>').doc).toEqual(doc(p(t('a   b'))));
  });

  const bullets = '<text:list-style style:name="L1"><text:list-level-style-bullet text:level="1"/><text:list-level-style-bullet text:level="2"/></text:list-style>';
  const numbers = (start: number) =>
    `<text:list-style style:name="N1"><text:list-level-style-number text:level="1" text:start-value="${start}"/></text:list-style>`;

  it('reads a bullet list nested two deep', () => {
    const body =
      '<text:list text:style-name="L1"><text:list-item><text:p>one</text:p><text:list><text:list-item><text:p>nested</text:p></text:list-item></text:list></text:list-item>' +
      '<text:list-item><text:p>two</text:p></text:list-item></text:list>';
    expect(run(body, bullets).doc).toEqual(doc(ul(li(p(t('one')), ul(li(p(t('nested'))))), li(p(t('two'))))));
  });

  it('reads a numbered list starting at 3', () => {
    const body = '<text:list text:style-name="N1"><text:list-item><text:p>Third</text:p></text:list-item><text:list-item><text:p>Fourth</text:p></text:list-item></text:list>';
    expect(run(body, numbers(3)).doc).toEqual(doc(ol(3, li(p(t('Third'))), li(p(t('Fourth'))))));
  });

  it('numbers from 1 when the list style gives no start', () => {
    const style = '<text:list-style style:name="N1"><text:list-level-style-number text:level="1"/></text:list-style>';
    const body = '<text:list text:style-name="N1"><text:list-item><text:p>x</text:p></text:list-item></text:list>';
    expect(run(body, style).doc).toEqual(doc(ol(1, li(p(t('x'))))));
  });

  it('finds the list style on the paragraph style when the list has none, and in styles.xml', () => {
    const named = '<text:list-style style:name="N1"><text:list-level-style-number text:level="1" text:start-value="5"/></text:list-style>';
    const auto = '<style:style style:name="P1" style:family="paragraph" style:list-style-name="N1"/>';
    const body = '<text:list><text:list-item><text:p text:style-name="P1">x</text:p></text:list-item></text:list>';
    expect(run(body, auto, named).doc).toEqual(doc(ol(5, li(p(t('x'))))));
  });

  it('lets a nested list without a style inherit its parent list style and use its own level', () => {
    const style =
      '<text:list-style style:name="M"><text:list-level-style-number text:level="1"/><text:list-level-style-bullet text:level="2"/></text:list-style>';
    const body =
      '<text:list text:style-name="M"><text:list-item><text:p>a</text:p><text:list><text:list-item><text:p>b</text:p></text:list-item></text:list></text:list-item></text:list>';
    expect(run(body, style).doc).toEqual(doc(ol(1, li(p(t('a')), ul(li(p(t('b'))))))));
  });

  it('reads a heading inside a list item as a paragraph', () => {
    const body = '<text:list text:style-name="L1"><text:list-item><text:h text:outline-level="2">x</text:h></text:list-item></text:list>';
    expect(run(body, bullets).doc).toEqual(doc(ul(li(p(t('x'))))));
  });

  const quoteStyle = (name: string) => `<style:style style:name="${name}" style:family="paragraph"/>`;
  it.each(['Quotations', 'Quote', 'Citação', 'CitaçãoIntensa'])('reads paragraph style %s as a quote', (name) => {
    const r = run(`<text:p text:style-name="${name}">A quoted line.</text:p>`, '', quoteStyle(name));
    expect(r.doc).toEqual(doc(quote(p(t('A quoted line.')))));
  });

  it('reads a quote through the parent of an automatic paragraph style', () => {
    const auto = '<style:style style:name="P1" style:family="paragraph" style:parent-style-name="Quotations"/>';
    const r = run('<text:p text:style-name="P1">Q</text:p>', auto, quoteStyle('Quotations'));
    expect(r.doc).toEqual(doc(quote(p(t('Q')))));
  });

  it('reads a quote through the display name', () => {
    const named = '<style:style style:name="X1" style:display-name="Quote" style:family="paragraph"/>';
    expect(run('<text:p text:style-name="X1">Q</text:p>', '', named).doc).toEqual(doc(quote(p(t('Q')))));
  });

  it('joins consecutive quote paragraphs into one quote', () => {
    const r = run('<text:p text:style-name="Quote">a</text:p><text:p text:style-name="Quote">b</text:p><text:p>c</text:p>', '', quoteStyle('Quote'));
    expect(r.doc).toEqual(doc(quote(p(t('a')), p(t('b'))), p(t('c'))));
  });

  it('keeps accents, smart quotes, an em dash, Greek, Chinese and Arabic', () => {
    const s = 'Olá, ça va — “aspas”, ‘simples’. Γειά 你好 مرحبا';
    expect(run(`<text:p>${s}</text:p>`).doc).toEqual(doc(p(t(s))));
  });

  it('normalises every text run to NFC', () => {
    const auto = textStyle('B', 'fo:font-weight="bold"');
    const r = run('<text:p>Café <text:span text:style-name="B">naïve</text:span></text:p>', auto);
    expect(r.doc).toEqual(doc(p(t('Café '), t('naïve', 'bold'))));
  });

  it('gives an empty document one empty paragraph', () => {
    expect(run('').doc).toEqual(doc(p()));
  });
});

describe('importOdt report', () => {
  it('reports a table and keeps its cell text as plain paragraphs', () => {
    const cell = (s: string) => `<table:table-cell><text:p>${s}</text:p></table:table-cell>`;
    const body = `<text:p>before</text:p><table:table><table:table-column table:number-columns-repeated="2"/><table:table-row>${cell('A1')}${cell('B1')}</table:table-row><table:table-row>${cell('A2')}${cell('B2')}</table:table-row></table:table><text:p>after</text:p>`;
    const r = run(body);
    expect(r.doc).toEqual(doc(p(t('before')), p(t('A1')), p(t('B1')), p(t('A2')), p(t('B2')), p(t('after'))));
    expect(r.report).toEqual([{ kind: 'table', detail: '2x2 table: cell text kept as plain paragraphs', treatment: 'degraded' }]);
  });

  it('drops empty table cells', () => {
    const body = '<table:table><table:table-row><table:table-cell><text:p>A</text:p></table:table-cell><table:table-cell><text:p/></table:table-cell></table:table-row></table:table>';
    expect(run(body).doc).toEqual(doc(p(t('A'))));
  });

  it('reports a footnote and leaves its marker and text out of the body', () => {
    const note = '<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p><text:s/>The footnote text.</text:p></text:note-body></text:note>';
    const r = run(`<text:p>Footnote here${note}</text:p>`);
    expect(r.doc).toEqual(doc(p(t('Footnote here'))));
    expect(r.report).toEqual([{ kind: 'footnote', detail: 'The footnote text.', treatment: 'lost' }]);
  });

  it('reports an inline image and drops the paragraph it leaves empty', () => {
    const body = '<text:p>a</text:p><text:p><draw:frame text:anchor-type="as-char"><draw:image xlink:href="media/image1.png"/></draw:frame></text:p><text:p>b</text:p>';
    const r = run(body);
    expect(r.doc).toEqual(doc(p(t('a')), p(t('b'))));
    expect(r.report).toEqual([{ kind: 'image', detail: 'inline image', treatment: 'lost' }]);
  });

  it('reports a comment and keeps the words it covers', () => {
    const note = '<office:annotation office:name="0"><dc:creator>Someone</dc:creator><dc:date>2026-11-29T23:26:00</dc:date><text:p>The comment text.</text:p></office:annotation>';
    const r = run(`<text:p>${note}Commented words<office:annotation-end office:name="0"/></text:p>`);
    expect(r.doc).toEqual(doc(p(t('Commented words'))));
    expect(r.report).toEqual([{ kind: 'comment', detail: 'The comment text.', treatment: 'lost' }]);
  });

  const regions =
    '<text:tracked-changes><text:changed-region text:id="d1"><text:deletion><office:change-info><dc:creator>x</dc:creator></office:change-info><text:p>Deleted words.</text:p></text:deletion></text:changed-region>' +
    '<text:changed-region text:id="i1"><text:insertion><office:change-info><dc:creator>x</dc:creator></office:change-info></text:insertion></text:changed-region></text:tracked-changes>';

  it('leaves out inserted text and reports it (D5)', () => {
    const r = run(`${regions}<text:p>Keep this. <text:change-start text:change-id="i1"/>Inserted words.<text:change-end text:change-id="i1"/></text:p>`);
    expect(r.doc).toEqual(doc(p(t('Keep this. '))));
    expect(r.report).toEqual([{ kind: 'trackedChange', detail: 'insertion: Inserted words. (left out)', treatment: 'lost' }]);
  });

  it('keeps deleted text in place and reports it (D5)', () => {
    const r = run(`${regions}<text:p>Keep this. <text:change text:change-id="d1"/>More.</text:p>`);
    expect(r.doc).toEqual(doc(p(t('Keep this. Deleted words.More.'))));
    expect(r.report).toEqual([{ kind: 'trackedChange', detail: 'deletion: Deleted words. (original text kept)', treatment: 'degraded' }]);
  });

  const del = (id: string, inner: string) => `<text:changed-region text:id="${id}"><text:deletion><office:change-info><dc:creator>x</dc:creator></office:change-info><text:p>${inner}</text:p></text:deletion></text:changed-region>`;
  const ref = (id: string) => `<text:change text:change-id="${id}"/>`;
  const body = (regs: string) => `<text:tracked-changes>${regs}</text:tracked-changes><text:p>${ref('a')}</text:p>`;

  it('refuses a change region that refers to itself', () => {
    expect(codeOf(() => run(body(del('a', `x${ref('a')}`))))).toBe('malformedTrackedChanges');
  });

  it('refuses two change regions that refer to each other', () => {
    expect(codeOf(() => run(body(del('a', ref('b')) + del('b', ref('a')))))).toBe('malformedTrackedChanges');
  });

  it('refuses a change region that fans out to the same regions over and over', () => {
    const regs = Array.from({ length: 40 }, (_, i) => del(i === 0 ? 'a' : `r${i}`, i === 39 ? 'end' : `${ref(`r${i + 1}`)}${ref(`r${i + 1}`)}`)).join('');
    expect(codeOf(() => run(body(regs)))).toBe('malformedTrackedChanges');
  });

  it('does not list the tracked-changes block as body text', () => {
    expect(run(`${regions}<text:p>x</text:p>`).doc).toEqual(doc(p(t('x'))));
  });

  const boxReport = [{ kind: 'textBox', detail: 'Text box content: kept as a plain paragraph', treatment: 'degraded' }];

  it('reads a LibreOffice text box (draw:custom-shape) as a paragraph after its host paragraph', () => {
    const shape = '<draw:custom-shape text:anchor-type="char"><text:p>Text box content</text:p><draw:enhanced-geometry draw:type="ooxml-rect"/></draw:custom-shape>';
    const r = run(`<text:p>${shape}After the text box.</text:p>`);
    expect(r.doc).toEqual(doc(p(t('After the text box.')), p(t('Text box content'))));
    expect(r.report).toEqual(boxReport);
  });

  it('reads a Word text box (draw:frame with draw:text-box) the same way', () => {
    const frame = '<draw:frame text:anchor-type="paragraph"><draw:text-box><text:p>Text box content</text:p></draw:text-box><svg:title/></draw:frame>';
    const r = run(`<text:p>${frame}After the text box.</text:p>`);
    expect(r.doc).toEqual(doc(p(t('After the text box.')), p(t('Text box content'))));
    expect(r.report).toEqual(boxReport);
  });

  it('reports a page-anchored image directly under office:text', () => {
    const r = run('<draw:frame text:anchor-type="page"><draw:image xlink:href="media/image1.png"/></draw:frame><text:p>b</text:p>');
    expect(r.doc).toEqual(doc(p(t('b'))));
    expect(r.report).toEqual([{ kind: 'image', detail: 'image', treatment: 'lost' }]);
  });

  it('reports a bare draw:image directly under office:text', () => {
    const r = run('<draw:image xlink:href="media/image1.png"/><text:p>b</text:p>');
    expect(r.report).toEqual([{ kind: 'image', detail: 'image', treatment: 'lost' }]);
  });

  it('reports a page-anchored Word text box as a text box, not body text', () => {
    const r = run('<draw:frame text:anchor-type="page"><draw:text-box><text:p>Text box content</text:p></draw:text-box></draw:frame><text:p>b</text:p>');
    expect(r.doc).toEqual(doc(p(t('Text box content')), p(t('b'))));
    expect(r.report).toEqual(boxReport);
  });

  it('reports a page-anchored LibreOffice text box (draw:custom-shape) as a text box', () => {
    const r = run('<draw:custom-shape text:anchor-type="page"><text:p>Text box content</text:p></draw:custom-shape><text:p>b</text:p>');
    expect(r.doc).toEqual(doc(p(t('Text box content')), p(t('b'))));
    expect(r.report).toEqual(boxReport);
  });

  it('reports a frame holding something else as lost', () => {
    const r = run('<text:p>x<draw:frame><draw:object xlink:href="Object 1"/></draw:frame></text:p>');
    expect(r.doc).toEqual(doc(p(t('x'))));
    expect(r.report).toEqual([{ kind: 'other', detail: 'embedded object', treatment: 'lost' }]);
  });
});

describe('importOdt on the sample library', () => {
  // jsdom replaces URL, so import.meta.url cannot be used here; vitest runs from the repo root.
  const SAMPLES = join(process.cwd(), 'experiments/import/samples');
  const sample = (name: string) => new Uint8Array(readFileSync(join(SAMPLES, name)));
  const expected = readFileSync(join(SAMPLES, 'expected.md'), 'utf8');
  const expectedReport = JSON.parse(readFileSync(join(SAMPLES, 'expected-report.json'), 'utf8')) as ReportItem[];
  const sorted = (items: ReportItem[]) => items.map((i) => JSON.stringify(i)).sort();

  it('lo.odt matches the answer key and reports every feature Pulp cannot hold', () => {
    const r = importOdt(sample('lo.odt'));
    expect(scoreAgainst(toBody(r), expected)).toEqual({ missing: [], extra: [] });
    expect(sorted(r.report)).toEqual(sorted(expectedReport));
  });

  it('word.odt matches except for the tracked changes Word did not write', () => {
    const r = importOdt(sample('word.odt'));
    expect(scoreAgainst(toBody(r), expected)).toEqual({ missing: ['Keep this. Deleted words.\n'], extra: ['Keep this. Inserted words.\n'] });
    expect(sorted(r.report)).toEqual(sorted(expectedReport.filter((i) => i.kind !== 'trackedChange')));
  });
});
