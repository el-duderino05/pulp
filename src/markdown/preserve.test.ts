// SPDX-License-Identifier: MPL-2.0
import { describe, expect, test } from 'vitest';
import { BODIES, FUSING_CASES, PROTECTED_CASES } from './cases';
import { parseBody } from './parse';
import { serializeBody } from './serialize';
import { doc, h, p, t, raw, ul, li, tasks, task } from './test-builders';

const kept = (md: string) => expect(serializeBody(parseBody(md))).toBe(md);

describe('content Pulp does not understand', () => {
  test.each(PROTECTED_CASES)('%s is kept as written', (_name, md) => {
    const d = parseBody(md);
    expect(d.content!.every((b) => b.type === 'rawBlock')).toBe(true);
    kept(md);
  });

  test('editable and protected blocks side by side', () => {
    const md = BODIES.codeBetween;
    expect(parseBody(md)).toEqual(doc(p(t('Intro.')), raw('```\ncode\n```'), p(t('Outro.'))));
    kept(md);
  });

  test('lines outside any block are kept: footnotes and references', () => {
    kept(BODIES.footnote);
    kept(BODIES.reference);
  });

  test('lines outside any block stay together with a block they touch', () => {
    kept(BODIES.footnoteOverTwoLines);
    expect(parseBody(BODIES.footnoteOverTwoLines).content!.length).toBe(1);
    expect(parseBody(BODIES.definitionThenText)).toEqual(doc(raw('[a]: https://example.org\nText.')));
    kept(BODIES.definitionThenText);
    expect(parseBody(BODIES.textThenDefinition)).toEqual(doc(raw('Text.\n[a]: https://example.org')));
    kept(BODIES.textThenDefinition);
  });

  test('a block after one that becomes raw is written as the first list of its run (R14)', () => {
    // `- _x_` is raw, so `* b` is the first list after it; Pulp would write `- b`, so it stays raw.
    expect(parseBody(BODIES.starAfterProtected)).toEqual(doc(raw('- _x_'), raw('* b')));
    kept(BODIES.starAfterProtected);
  });

  test('a writer\'s own list after a protected star list stays editable (R14)', () => {
    expect(parseBody(BODIES.listAfterStar)).toEqual(doc(raw('* a'), ul(li(p(t('b'))))));
    kept(BODIES.listAfterStar);
    expect(parseBody(BODIES.listAfterBowls)).toEqual(doc(raw('* bowls'), ul(li(p(t('new'))))));
    kept(BODIES.listAfterBowls);
    expect(parseBody(BODIES.listAfterJars)).toEqual(doc(raw('* bowls\n* jars'), ul(li(p(t('new'))))));
    kept(BODIES.listAfterJars);
  });

  test('only blank lines between blocks change', () => {
    expect(serializeBody(parseBody(BODIES.blankLines))).toBe('A\n\n| t |\n|---|\n\nB\n');
  });

  test.each(FUSING_CASES)('blocks that would run together are kept as one: %s', (_name, md) => {
    kept(md);
    const d = parseBody(md);
    expect(parseBody(serializeBody(d))).toEqual(d);
  });

  test('blocks that would run together: the merged block holds the blank lines', () => {
    expect(parseBody('-\n\n\n- a\n')).toEqual(doc(raw('-\n\n\n- a')));
    expect(parseBody('x\n\n-\n\n\n- a\n\nz\n')).toEqual(doc(p(t('x')), raw('-\n\n\n- a'), p(t('z'))));
  });

  test('blocks that would run together: CRLF random find reads back the same', () => {
    const s = BODIES.randomCrlf;
    const d = parseBody(s);
    expect(parseBody(serializeBody(d))).toEqual(d);
  });

  test('a chain of uncovered run, block and uncovered run is one raw block', () => {
    const md = BODIES.definitionsAroundCode;
    expect(parseBody(md)).toEqual(doc(raw('[a]: /x\n```\nc\n```\n[b]: /y'), p(t('P'))));
    kept(md);
  });

  test('an uncovered run at the end of the body merges with the block it touches', () => {
    expect(parseBody(BODIES.definitionAtTheEnd)).toEqual(
      doc(p(t('A')), raw('B\n[a]: https://example.org')),
    );
    kept('A\n\nB\n[a]: https://example.org\n');
  });

  test('a protected star list right after an editable bullet list keeps its text (§10, R13)', () => {
    // §10: the protected list is exactly how Pulp writes a second list, so it may read back
    // as editable or merge with the list before it. Only its text is promised.
    const md = serializeBody(doc(ul(li(p())), raw('* bowls\n* jars\n* a single lamp'), p()));
    expect(md).toBe(BODIES.starAfterList);
    expect(serializeBody(parseBody(md))).toBe(md);
  });

  test('a protected indented paragraph after an editable list is read back into the list (§10, R15)', () => {
    // §10: a protected block that starts with an indent may be read back as part of the
    // editable list before it. Only its text is promised, and it is kept exactly.
    const md = serializeBody(doc(raw('  First paragraph.'), ul(li(p(t('new')))), raw('  Second paragraph.')));
    expect(md).toBe(BODIES.indentAfterList);
    expect(parseBody(md)).toEqual(doc(raw('  First paragraph.'), ul(li(p(t('new')), p(t('Second paragraph.'))))));
    expect(serializeBody(parseBody(md))).toBe(md);
  });

  test('a line holding only U+00A0 is not blank', () => {
    expect(parseBody(BODIES.noBreakSpaceLine)).toEqual(doc(raw('A\n \nB')));
    kept(BODIES.noBreakSpaceLine);
  });

  test('a link reference called x does not take over a ticked box', () => {
    const md = BODIES.boxAndDefinition;
    expect(parseBody(md)).toEqual(doc(tasks(task(true, p(t('a')))), raw('[x]: https://example.org')));
    kept(md);
  });

  test('CRLF input is read as LF', () => {
    expect(serializeBody(parseBody(BODIES.crlf))).toBe('A\n\nB\n');
    expect(parseBody(BODIES.crlfWrapped)).toEqual(doc(raw('line one\nline two')));
  });

  test('two touching editable blocks get one blank line between them', () => {
    expect(parseBody(BODIES.touching)).toEqual(doc(h(1, t('H')), p(t('Text'))));
    expect(serializeBody(parseBody(BODIES.touching))).toBe('# H\n\nText\n');
  });
});
