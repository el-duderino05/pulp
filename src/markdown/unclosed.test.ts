// SPDX-License-Identifier: MPL-2.0
// Blocks from other apps that were opened and never closed (Pulp Markdown §8).
import { describe, expect, test } from 'vitest';
import fc from 'fast-check';
import { arbMarkdown } from './arbitrary';
import type { PulpNode } from './model';
import { parseBody } from './parse';
import { serializeBody } from './serialize';
import { doc, h, li, p, raw, t, ul } from './test-builders';

/** Each kind of block that runs to the end of the file, and the line that closes it. */
const UNCLOSED: [open: string, close: string][] = [
  ['```\nfoo', '```'],
  ['```js\nfoo\n\nbar', '```'],
  ['`````\n```\nfoo', '`````'],
  ['~~~\nfoo', '~~~'],
  ['~~~~ x\n~~~\n```', '~~~~'],
  ['  ```\n  foo', '```'],
  ['```', '```'],
  ['<!-- foo\n\nbar', '-->'],
  ['<!--', '-->'],
  ['<?php\nfoo', '?>'],
  ['<![CDATA[\nfoo', ']]>'],
  ['<!DOCTYPE\nfoo', '>'],
  ['<script>\nfoo', '</script>'],
  ['<pre class="x">\nfoo', '</pre>'],
  ['<style>\nfoo', '</style>'],
  ['<TEXTAREA>\nfoo', '</TEXTAREA>'],
  ['[a]: /x\n```\nfoo', '```'],
];
const typed = p(t('Typed.'));
const opened = (md: string): PulpNode[] => parseBody(md).content!;
const last = (md: string): PulpNode => opened(md).slice(-1)[0];

describe.each(UNCLOSED)('%j, never closed', (open, close) => {
  test('nothing after it: kept byte for byte, also when text above it changes', () => {
    expect(serializeBody(parseBody(`${open}\n`))).toBe(`${open}\n`);
    expect(serializeBody(doc(p(t('New.')), ...opened(open)))).toBe(`New.\n\n${open}\n`);
  });

  test('text after it: closed, and the text is still text when reopened', () => {
    const md = serializeBody(doc(...opened(open), typed));
    expect(md).toBe(`${open}\n${close}\n\nTyped.\n`);
    expect(last(md)).toEqual(typed);
    expect(serializeBody(parseBody(md))).toBe(md);
  });

  test('empty lines after it are not text: nothing is added', () => {
    expect(serializeBody(doc(...opened(open), p(), p()))).toBe(`${open}\n`);
    expect(serializeBody(doc(...opened(open), p(), typed))).toBe(`${open}\n${close}\n\n&nbsp;\n\nTyped.\n`);
  });
});

test.each([
  '```\nfoo\n```', '~~~\nfoo\n~~~~', '<!-- foo -->', '<pre>\nfoo</pre>', '<div>\nfoo', 'a <!-- b', '    ```', '---',
  '- ```\n  foo', '- a\n\n  ~~~\n  foo', '1. <!--\n   foo', '> ```\n> foo', '> <!--\n> foo', '> - ```\n>   foo',
])('%j ends by itself: nothing is added, and text after it stays text', (block) => {
  const md = serializeBody(doc(...opened(block), typed));
  expect(md).toBe(`${block}\n\nTyped.\n`);
  expect(last(md)).toEqual(typed);
});

test('two never-closed blocks are each closed when something follows them', () => {
  expect(serializeBody(doc(raw('```\na'), raw('```\nb'), typed))).toBe('```\na\n```\n\n```\nb\n```\n\nTyped.\n');
  // The last one has nothing after it.
  expect(serializeBody(doc(raw('```\na'), raw('<!--\nb')))).toBe('```\na\n```\n\n<!--\nb\n');
});

test('an indented block that a list above it takes in is not given a mark that would open a new one', () => {
  for (const open of ['  ```\n  foo', '  ```\nfoo', '  <!--\n  foo', '  <!--\nfoo']) {
    const md = serializeBody(doc(ul(li(p(t('a')))), raw(open), typed));
    expect(md).toBe(`- a\n\n${open}\n\nTyped.\n`);
    expect(last(md)).toEqual(typed);
  }
});

describe('properties', () => {
  const RUNS = { numRuns: 1000 };
  const SLOW = { timeout: 120_000 };
  test('text or a section added after any file is still there when reopened', SLOW, () => {
    fc.assert(fc.property(arbMarkdown, fc.constantFrom(typed, h(2, t('New'))), (s, added) => {
      expect(last(serializeBody(doc(...opened(s), added)))).toEqual(added);
    }), RUNS);
  });

  test('headings between protected blocks in any order are all there when reopened', SLOW, () => {
    const blocks = [...UNCLOSED.map(([open]) => open), '```\nx\n```', '<!-- x -->', '- a\n\n  ```\n  b', '  ```\nfoo', '* a', '  foo\nbar', '> ```\n> x', '[a]: /x'];
    const part = fc.oneof(fc.constantFrom(...blocks).map(raw), fc.constant(ul(li(p(t('a'))))), fc.constant(undefined));
    fc.assert(fc.property(fc.array(part, { maxLength: 8 }), (parts) => {
      const names = parts.flatMap((x, i) => (x ? [] : [`h${i}`]));
      const back = opened(serializeBody(doc(...parts.map((x, i) => x ?? h(2, t(`h${i}`))), h(2, t('end')))));
      expect(back.filter((b) => b.type === 'heading').map((b) => b.content![0].text)).toEqual([...names, 'end']);
    }), RUNS);
  });
});
