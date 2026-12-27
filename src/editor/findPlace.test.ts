// SPDX-License-Identifier: MPL-2.0
import { getSchema } from '@tiptap/core';
import { Node } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { parseBody, serializeBody } from '../markdown';
import { pulpExtensions } from './extensions';
import { findPlace } from './findPlace';

const schema = getSchema(pulpExtensions());
const read = (markdown: string) => Node.fromJSON(schema, parseBody(markdown));
/** The selected words and which top-level block they are in, or the protected block selected. */
const found = (doc: Node, block: string, nth = 0, start = 0, end = block.length) => {
  const sel = findPlace(doc, { block, nth, start, end });
  if (!sel) return null;
  if (sel instanceof NodeSelection) return { raw: sel.node.attrs.markdown as string, at: sel.$from.index(0) };
  return { text: doc.textBetween(sel.from, sel.to, '|', () => '\n'), at: sel.$from.index(0) };
};

describe('findPlace', () => {
  it('selects the range in the nth block with that text, headings and lists included', () => {
    const doc = read('# Same\n\nOther\n\nSame\n\n- Same\n- Last\n');
    expect(found(doc, 'Same', 0, 1, 3)).toEqual({ text: 'am', at: 0 });
    expect(found(doc, 'Same', 1, 0, 4)).toEqual({ text: 'Same', at: 2 });
    expect(found(doc, 'Same', 2, 0, 4)).toEqual({ text: 'Same', at: 3 });
  });

  it('counts UTF-16 units, and a hard break as one', () => {
    const doc = read('Sea 🌊 one\\\ntwo three\n');
    const text = 'Sea 🌊 one\ntwo three';
    const at = (word: string) => found(doc, text, 0, text.indexOf(word), text.indexOf(word) + word.length);
    expect(at('one')).toEqual({ text: 'one', at: 0 });
    expect(at('one\ntwo')).toEqual({ text: 'one\ntwo', at: 0 });
    expect(at('three')).toEqual({ text: 'three', at: 0 });
  });

  it('works across bold and links', () => {
    const doc = read('Then **Tom**ás [met **her**](https://a.example) there\n');
    expect(found(doc, 'Then Tomás met her there', 0, 5, 18)).toEqual({ text: 'Tomás met her', at: 0 });
  });

  it('compares composed letters on both sides, and finds the right letters in decomposed text', () => {
    const typed = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('Olá Tomás foi'.normalize('NFD'))])]);
    const sel = findPlace(typed, { block: 'Olá Tomás foi', nth: 0, start: 4, end: 9 })!;
    expect(typed.textBetween(sel.from, sel.to)).toBe('Tomás'.normalize('NFD'));
    expect(found(read('Olá Tomás foi\n'), 'Olá Tomás foi'.normalize('NFD'), 0, 4, 9)).toEqual({ text: 'Tomás', at: 0 });
  });

  it('puts the cursor there when start and end are the same', () => {
    const sel = findPlace(read('One\n\nTwo\n'), { block: 'Two', nth: 0, start: 1, end: 1 })!;
    expect(sel.empty).toBe(true);
    expect(sel.from).toBe(7);
  });

  it('a line break still being typed at the end is not in the saved text', () => {
    const typed = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('Half'), schema.node('hardBreak')])]);
    expect(findPlace(typed, { block: 'Half', nth: 0, start: 0, end: 4 })).toMatchObject({ from: 1, to: 5 });
  });

  it('counts equal blocks inside protected ones, as the index does', () => {
    const doc = read('| Same | b |\n| --- | --- |\n| Same | d |\n\nSame\n\n```\nSame\n```\n');
    expect(found(doc, 'Same', 0)).toMatchObject({ at: 0, raw: expect.stringContaining('| Same') });
    expect(found(doc, 'Same', 1)).toMatchObject({ at: 0 });
    expect(found(doc, 'Same', 2)).toEqual({ text: 'Same', at: 1 });
    expect(found(doc, 'Same\n', 0)).toMatchObject({ at: 2, raw: '```\nSame\n```' });
    // Lines joined by a soft break, a code span and an image's words are text of the index too.
    const other = read('First\n\nA line\nwith `code` and ![a *map*](x.png)\n');
    expect(found(other, 'A line with code and a map', 0)).toMatchObject({ at: 1, raw: expect.stringContaining('A line') });
  });

  it('tells two identical HTML blocks apart, whose text in the index ends with a line break', () => {
    const html = '<div>\nSame\n</div>';
    const doc = read(`${html}\n\nMiddle\n\n${html}\n`);
    expect(found(doc, `${html}\n`, 0)).toEqual({ raw: html, at: 0 });
    expect(found(doc, `${html}\n`, 1)).toEqual({ raw: html, at: 2 });
  });

  it('finds a heading by its saved text, where a line break is a space', () => {
    const typed = schema.node('doc', null, [schema.node('heading', { level: 1 }, [schema.text('Half\nMoon\n')])]);
    const saved = read(serializeBody(typed.toJSON())).firstChild!.textContent;
    expect(saved).toBe('Half Moon ');
    expect(findPlace(typed, { block: saved, nth: 0, start: 5, end: 9 })).toMatchObject({ from: 6, to: 10 });
  });

  it('without such a block, selects the first protected one that holds every word of it', () => {
    const doc = read('Tides and moon\n\n```\nmoonlight tides\n```\n\n```\nthe moon, the tides\n```\n');
    expect(found(doc, 'tides moon')).toMatchObject({ at: 2 });
    expect(found(doc, '…')).toBeNull();
  });

  it('gives null for a paragraph that was edited since', () => {
    expect(found(read('Rui left early.\n\n```\nRui\n```\n'), 'Rui left.')).toBeNull();
  });

  it('falls back to the last equal block when there are fewer now', () => {
    expect(found(read('Same\n\nx\n\nSame\n'), 'Same', 7)).toEqual({ text: 'Same', at: 2 });
  });

  it('a range past the end stays in the block', () => {
    expect(found(read('Same\n\nNext\n'), 'Same', 0, 2, 40)).toEqual({ text: 'me', at: 0 });
  });
});
