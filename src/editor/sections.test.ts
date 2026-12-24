// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
import { Editor, type Content } from '@tiptap/core';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { afterEach, expect, it, vi } from 'vitest';
import { normalizeDoc, parseBody, serializeBody } from '../markdown';
import type { PulpDoc } from '../markdown/model';
import { pulpExtensions } from './extensions';
import { ProfileSections, pruneEmptySections, sectionRanges } from './sections';
import { countWords } from './words';

const editors: Editor[] = [];
function make(body: string | PulpDoc, onSectionMenu = vi.fn()) {
  const ed = new Editor({
    element: document.body.appendChild(document.createElement('div')),
    extensions: [...pulpExtensions(() => 'profile'), ProfileSections.configure({ onSectionMenu })],
    content: (typeof body === 'string' ? parseBody(body) : body) as Content,
  });
  editors.push(ed);
  return ed;
}
afterEach(() => { editors.splice(0).forEach((e) => e.destroy()); document.body.innerHTML = ''; vi.useRealTimers(); });

const saved = (ed: Editor) => serializeBody(pruneEmptySections(normalizeDoc(ed.getJSON() as PulpDoc)));
const titles = (ed: Editor) => sectionRanges(ed.state.doc).map((s) => s.title);
/** The position just inside the textblock that reads `text`. */
const at = (ed: Editor, text: string) => {
  let pos = -1;
  ed.state.doc.descendants((n, p) => { if (pos < 0 && n.isTextblock && n.textContent === text) pos = p + 1; });
  if (pos < 0) throw new Error(`no block ${text}`);
  return pos;
};
const caret = (ed: Editor, pos: number) => ed.commands.setTextSelection(pos);
const around = (ed: Editor) => { const { $from } = ed.state.selection; return `${$from.parent.textContent}@${$from.parentOffset}`; };
const press = (ed: Editor, key: string, mods: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods });
  ed.view.dom.dispatchEvent(e);
  return e;
};
const type = (ed: Editor, text: string) => ed.view.dispatch(ed.state.tr.insertText(text));

const PLACE = '## About\n\n## Description\n\n## History\n\n## Remarks\n';
const RICH = [
  'Lead.\n',
  '## A\n\n- one\n- two\n\n### Sub\n\n> ## quoted\n\n| a | b |\n| - | - |\n| 1 | 2 |\n',
  '## A\n\n# One\n\ny\n',
].join('\n');

it('ranges of the place default body', () => {
  expect(titles(make(PLACE))).toEqual(['About', 'Description', 'History', 'Remarks']);
});

it('only top-level level-2 headings make sections, and equal titles stay separate', () => {
  const ed = make(RICH);
  expect(titles(ed)).toEqual(['A', 'A']);
  const [a, b] = sectionRanges(ed.state.doc);
  expect(a.to).toBe(b.from);
  expect(b.to).toBe(ed.state.doc.content.size);
});

it('text before the first heading is not a section and is never moved', () => {
  const ed = make('Lead.\n\n## A\n\nx\n\n## B\n\ny\n');
  expect(ed.commands.moveSection(0, -1)).toBe(false);
  ed.commands.moveSection(1, -1);
  expect(saved(ed)).toBe('Lead.\n\n## B\n\ny\n\n## A\n\nx\n');
});

it('moveSection(1, -1) swaps the two', () => {
  const ed = make('## A\n\nx\n\n## B\n\ny\n');
  ed.commands.moveSection(1, -1);
  expect(serializeBody(normalizeDoc(ed.getJSON() as PulpDoc))).toBe('## B\n\ny\n\n## A\n\nx\n');
});

it('moving keeps every block unchanged, lists, tables and protected blocks included', () => {
  const ed = make(RICH);
  const blocks = () => (ed.getJSON().content ?? []).map((n) => JSON.stringify(n));
  const before = blocks();
  expect(before.some((b) => b.includes('rawBlock'))).toBe(true);
  const second = before.findIndex((b, i) => i > 1 && b.includes('"level":2'));
  ed.commands.moveSection(0, 1);
  expect(blocks()).toEqual([before[0], ...before.slice(second), ...before.slice(1, second)]);
});

it('the cursor stays at the same place in its text, whichever side of the move it is on', () => {
  for (const [where, index, by] of [['two', 0, 1], ['y', 0, 1], ['two', 1, -1], ['y', 1, -1], ['Lead.', 0, 1]] as const) {
    const ed = make(RICH);
    caret(ed, at(ed, where) + 1);
    ed.commands.moveSection(index, by);
    expect(around(ed)).toBe(`${where}@1`);
  }
});

it('a selected or gap-cursored protected block stays selected when its section moves', () => {
  const ed = make(RICH);
  let raw = -1;
  ed.state.doc.forEach((n, p) => { if (n.type.name === 'rawBlock' && raw < 0) raw = p; });
  ed.view.dispatch(ed.state.tr.setSelection(NodeSelection.create(ed.state.doc, raw)));
  const node = ed.state.doc.nodeAt(raw);
  ed.commands.moveSection(0, 1);
  expect((ed.state.selection as NodeSelection).node).toBe(node);
  const end = sectionRanges(ed.state.doc)[1].to;
  ed.view.dispatch(ed.state.tr.setSelection(new GapCursor(ed.state.doc.resolve(end))));
  ed.commands.moveSection(1, -1);
  expect(ed.state.selection).toBeInstanceOf(GapCursor);
  expect(ed.state.selection.from).toBe(sectionRanges(ed.state.doc)[0].to);
});

it('a selected heading belongs to its own section, for moving and for Alt-Arrows', () => {
  for (const act of [(ed: Editor) => ed.commands.moveSection(2, -1), (ed: Editor) => press(ed, 'ArrowUp', { altKey: true })]) {
    const ed = make('## A\n\nx\n\n## B\n\ny\n\n## C\n\nz\n');
    const heading = sectionRanges(ed.state.doc)[2].from;
    ed.view.dispatch(ed.state.tr.setSelection(NodeSelection.create(ed.state.doc, heading)));
    act(ed);
    expect(titles(ed)).toEqual(['A', 'C', 'B']);
    expect((ed.state.selection as NodeSelection).node.textContent).toBe('C');
  }
});

it('removeSection takes the heading and its blocks; undo brings them back', () => {
  const ed = make('## A\n\nx\n\n## B\n\ny\n\n## C\n\nz\n');
  const before = saved(ed);
  ed.commands.removeSection(1);
  expect(saved(ed)).toBe('## A\n\nx\n\n## C\n\nz\n');
  ed.commands.undo();
  expect(saved(ed)).toBe(before);
});

it('undoing a section action leaves typing done just before and just after it', () => {
  const ed = make('## A\n\nx\n\n## B\n\ny\n');
  caret(ed, at(ed, 'x') + 1);
  type(ed, 'before');
  ed.commands.removeSection(1);
  ed.commands.undo();
  expect(saved(ed)).toBe('## A\n\nxbefore\n\n## B\n\ny\n');
  ed.commands.removeSection(1);
  type(ed, 'after');
  ed.commands.undo();
  expect(saved(ed)).toBe('## A\n\nxbefore\n'); // only the typing went; the removal is its own step
});

it('removing the only section leaves an empty document that undo restores', () => {
  const ed = make('## A\n\nx\n');
  ed.commands.removeSection(0);
  expect(saved(ed)).toBe('');
  ed.commands.undo();
  expect(saved(ed)).toBe('## A\n\nx\n');
});

it('Alt-Arrows move the section holding the cursor, and do nothing at the ends or before the first', () => {
  const ed = make('Lead.\n\n## A\n\nx\n\n## B\n\ny\n');
  const start = saved(ed);
  for (const [where, key] of [['x', 'ArrowUp'], ['y', 'ArrowDown'], ['Lead.', 'ArrowDown']]) {
    caret(ed, at(ed, where));
    expect(press(ed, key, { altKey: true }).defaultPrevented).toBe(true);
    expect(saved(ed)).toBe(start);
  }
  caret(ed, at(ed, 'x'));
  press(ed, 'ArrowDown', { altKey: true });
  expect(titles(ed)).toEqual(['B', 'A']);
});

it('pruneEmptySections drops only an empty paragraph that is alone in its section', () => {
  const h = (text: string) => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] });
  const empty = { type: 'paragraph' };
  const x = { type: 'paragraph', content: [{ type: 'text', text: 'x' }] };
  expect(serializeBody(pruneEmptySections({ type: 'doc', content: [h('A'), empty, h('B')] }))).toBe('## A\n\n## B\n');
  expect(serializeBody(pruneEmptySections({ type: 'doc', content: [h('A'), x, h('B'), empty] }))).toBe('## A\n\nx\n\n## B\n');
  const kept: PulpDoc = { type: 'doc', content: [empty, h('A'), x, empty] };
  expect(pruneEmptySections(kept)).toEqual(kept);
});

it('fillSection then typing "Hi" saves it under its heading', () => {
  const ed = make(PLACE);
  expect(ed.commands.fillSection(0)).toBe(true);
  type(ed, 'Hi');
  expect(saved(ed)).toBe('## About\n\nHi\n\n## Description\n\n## History\n\n## Remarks\n');
  expect(ed.commands.fillSection(0)).toBe(false);
});

it('addSection appends a heading with its text selected, replacing a lone blank paragraph', () => {
  const ed = make('');
  ed.commands.addSection('New section');
  expect(saved(ed)).toBe('## New section\n');
  const { from, to } = ed.state.selection;
  expect(ed.state.doc.textBetween(from, to)).toBe('New section');
  expect(ed.state.selection).toBeInstanceOf(TextSelection);
});

it('the "…" and "Empty" buttons are not part of the text', () => {
  const ed = make(PLACE);
  expect(ed.view.dom.querySelectorAll('.section-menu')).toHaveLength(4);
  expect(ed.view.dom.querySelectorAll('.section-empty')).toHaveLength(4);
  expect(saved(ed)).toBe(PLACE);
  expect(countWords(ed.getJSON() as PulpDoc)).toBe(4);
  expect(ed.getText()).not.toMatch(/Empty|…/);
  ed.commands.selectAll();
  expect(ed.view.serializeForClipboard(ed.state.selection.content()).text).not.toMatch(/Empty|…/);
});

it('the buttons act on their own section, and Enter on one does not reach the text', () => {
  const onMenu = vi.fn();
  const ed = make('## A\n\n## A\n', onMenu);
  const buttons = () => [...ed.view.dom.querySelectorAll<HTMLButtonElement>('.section-menu')];
  expect(buttons()[1].getAttribute('aria-label')).toBe('Section actions: A');
  buttons()[1].click();
  expect(onMenu).toHaveBeenLastCalledWith(1, expect.anything());
  const before = ed.getJSON();
  buttons()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  expect(ed.getJSON()).toEqual(before);
  ed.view.dom.querySelectorAll<HTMLButtonElement>('.section-empty')[1].click();
  expect(ed.state.doc.childCount).toBe(3);
  expect(ed.state.doc.lastChild?.type.name).toBe('paragraph');
});

it('while locked nothing acts', () => {
  const onMenu = vi.fn();
  const ed = make('## A\n\n## B\n', onMenu);
  ed.setEditable(false);
  const before = ed.getJSON();
  expect(ed.commands.moveSection(0, 1)).toBe(false);
  expect(ed.commands.removeSection(0)).toBe(false);
  expect(ed.commands.addSection('C')).toBe(false);
  expect(ed.commands.fillSection(0)).toBe(false);
  ed.view.dom.querySelector<HTMLButtonElement>('.section-menu')!.click();
  ed.view.dom.querySelector<HTMLButtonElement>('.section-empty')!.click();
  press(ed, 'ArrowDown', { altKey: true });
  expect(onMenu).not.toHaveBeenCalled();
  expect(ed.getJSON()).toEqual(before);
});

// A block that is never closed swallows the headings written after it, so nothing may be put after one.
const UNCLOSED = ['```', '~~~', '<!--', '<script>', '<pre>', '<style>', '<?', '<![CDATA[', '<!DOCTYPE'];
const SAFE = ['```\nfoo\n```', '<div>\nfoo', '| a |\n| - |\n| 1 |', '[a]: http://x', 'f[^1]\n\n[^1]: n', '    code', '- a\n\n  ```\n  foo', '> ```\n> foo', '$$\nfoo', ':::\nfoo', '---', '* a'];
const reopened = (ed: Editor) => sectionRanges(ed.schema.nodeFromJSON(parseBody(saved(ed)))).map((s) => s.title);
const withBlock = (block: string) => `## A\n\nx\n\n## B\n\n${block}\n`;

it.each(UNCLOSED)('refuses a move up, a move down and an add that an unclosed %s would swallow', (open) => {
  for (const act of [
    (ed: Editor) => ed.commands.moveSection(1, -1),
    (ed: Editor) => ed.commands.moveSection(0, 1),
    (ed: Editor) => ed.commands.addSection('New'),
  ]) {
    const ed = make(withBlock(`${open}\nfoo`));
    const before = ed.state.doc;
    expect(act(ed)).toBe(false);
    expect(ed.state.doc).toBe(before);
    expect(reopened(ed)).toEqual(['A', 'B']);
  }
});

it.each(SAFE)('allows them after %j, and every section is there when reopened', (block) => {
  const up = make(withBlock(block));
  expect(up.commands.moveSection(1, -1)).toBe(true);
  expect(reopened(up)).toEqual(['B', 'A']);
  expect(up.commands.moveSection(1, -1)).toBe(true);
  expect(up.commands.addSection('New')).toBe(true);
  expect(reopened(up)).toEqual(['A', 'B', 'New']);
});

it('refuses a move that would pair two fences the wrong way', () => {
  const ed = make('## A\n\n```\n## inside\n```\n\n## B\n\n```\nfoo\n');
  expect(ed.commands.moveSection(1, -1)).toBe(false);
  expect(ed.commands.moveSection(0, 1)).toBe(false);
  expect(reopened(ed)).toEqual(['A', 'B']);
});

it('allows a move that repairs the file, or leaves it no worse', () => {
  const ed = make('## A\n\n```\nfoo\n');
  ed.commands.insertContentAt(ed.state.doc.content.size, parseBody('## B\n\n## C\n\ny\n').content as Content);
  expect(reopened(ed)).toEqual(['A']);
  expect(ed.commands.moveSection(2, -1)).toBe(true); // B and C are swallowed either way
  expect(ed.commands.moveSection(0, 1)).toBe(true); // C goes above the block: better
  expect(reopened(ed)).toEqual(['C', 'A']);
});

it('empty sections and the blank lines pruned on save do not get a move refused', () => {
  const ed = make('## A\n\n## B\n\n## C\n\n```\nx\n```\n');
  ed.commands.fillSection(0);
  expect(ed.commands.moveSection(0, 1)).toBe(true);
  expect(ed.commands.addSection('New')).toBe(true);
  expect(reopened(ed)).toEqual(['B', 'A', 'C', 'New']);
});

it('Alt+Arrow does nothing when the move is refused', () => {
  const ed = make(withBlock('```\nfoo'));
  const before = ed.state.doc;
  caret(ed, at(ed, 'x'));
  expect(press(ed, 'ArrowDown', { altKey: true }).defaultPrevented).toBe(true);
  expect(ed.state.doc).toBe(before);
});

it('a heading-like line inside a block cannot stand in for a section the move would lock', () => {
  const ed = make('## A\n\n```\n## s1\n```\n\n## B\n\n```\nfoo\n');
  const before = ed.state.doc;
  expect(ed.commands.moveSection(1, -1)).toBe(false);
  expect(ed.state.doc).toBe(before);
});
