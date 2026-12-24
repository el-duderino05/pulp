// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import type { ItemType } from '../app/core';
import { normalizeDoc, parseBody, serializeBody } from '../markdown';
import { pulpExtensions } from './extensions';
import { toHeading } from './formats';

let editor: Editor | undefined;
afterEach(() => editor?.destroy());

const mount = (md: string | object, itemType?: () => ItemType) => {
  editor = new Editor({
    element: document.body.appendChild(document.createElement('div')),
    extensions: pulpExtensions(itemType),
    content: typeof md === 'string' ? parseBody(md) : md,
    enableInputRules: false,
    enablePasteRules: false,
  });
  return editor;
};
const written = (e: Editor) => serializeBody(normalizeDoc(e.getJSON() as never));
const press = (e: Editor, key: string, keyCode: number, shiftKey = false) => {
  const ev = new KeyboardEvent('keydown', { key, keyCode, shiftKey, ctrlKey: true, bubbles: true, cancelable: true });
  e.view.dom.dispatchEvent(ev);
  return ev;
};
/** A document holding one paragraph with these parts; `\n` in the list is a line break. */
const lines = (...parts: string[]) => {
  const content = parts.map((p) => (p === '\n' ? { type: 'hardBreak' } : { type: 'text', text: p }));
  const e = mount({ type: 'doc', content: [{ type: 'paragraph', content }] });
  e.commands.setTextSelection(1);
  return e;
};
const heading = (text: string) => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] });

describe('making a heading keeps words apart', () => {
  const routes: [string, (e: Editor) => void][] = [
    ['the button', (e) => { toHeading(e, 2, true); }],
    ['Ctrl+2', (e) => { press(e, '2', 50); }],
  ];
  it.each(routes)('%s turns a line break into a space, and one Undo brings the break back', (_name, run) => {
    const e = lines('One', '\n', 'two');
    const before = e.getJSON();
    run(e);
    expect(e.getJSON().content?.[0]).toEqual(heading('One two'));
    e.commands.undo();
    expect(e.getJSON()).toEqual(before);
  });

  it.each([
    ['a space before it', ['One ', '\n', 'two'], 'One two'],
    ['a space after it', ['One', '\n', ' two'], 'One two'],
    ['spaces on both sides', ['One ', '\n', ' two'], 'One two'],
    ['two breaks in a row', ['One', '\n', '\n', 'two'], 'One two'],
    ['a break at each end', ['\n', 'One two', '\n'], 'One two'],
  ])('leaves one space: %s', (_name, parts, text) => {
    const e = lines(...parts);
    press(e, '2', 50);
    expect(e.getJSON().content?.[0]).toEqual(heading(text));
  });

  it('covers every paragraph in the selection', () => {
    const e = mount('One\\\ntwo\n\nThree\\\nfour\n\n- Five\\\n  six\n');
    expect(written(e)).toBe('One\\\ntwo\n\nThree\\\nfour\n\n- Five\\\n  six\n');
    e.commands.selectAll();
    toHeading(e, 2, true);
    // A list item cannot be a heading where it is, so its line break is left alone.
    expect(written(e)).toBe('## One two\n\n## Three four\n\n- Five\\\n  six\n');
    e.commands.undo();
    expect(written(e)).toBe('One\\\ntwo\n\nThree\\\nfour\n\n- Five\\\n  six\n');
  });
});

it('a list item on its own leaves the list, keeping its words apart', () => {
  const e = mount('- Five\\\n  six\n');
  e.commands.setTextSelection(4);
  press(e, '2', 50);
  expect(written(e)).toBe('## Five six\n');
});

describe('formatting shortcuts follow the item type', () => {
  const keys: [string, string, number, boolean, ItemType[]][] = [
    ['Ctrl+B', 'b', 66, false, ['document', 'note', 'profile']],
    ['Ctrl+I', 'i', 73, false, ['document', 'note', 'profile']],
    ['Ctrl+U', 'u', 85, false, ['document']],
    ['Ctrl+Shift+X', 'X', 88, true, ['document', 'note']],
    ['Ctrl+Shift+8', '(', 56, true, ['document', 'note', 'profile']],
    ['Ctrl+Shift+7', '/', 55, true, ['document', 'note', 'profile']],
    ['Ctrl+Shift+9', ')', 57, true, ['note']],
    ...([1, 2, 3, 4, 5, 6].map((n) => [`Ctrl+${n}`, String(n), 48 + n, false, ['document', 'note']]) as [string, string, number, boolean, ItemType[]][]),
  ];
  describe.each(['document', 'note', 'profile'] as ItemType[])('in a %s', (type) => {
    it.each(keys)('%s', (_name, key, keyCode, shift, allowed) => {
      const e = mount('Trip\n', () => type);
      e.commands.setTextSelection({ from: 1, to: 5 });
      const before = e.getJSON();
      const ev = press(e, key, keyCode, shift);
      // Used up either way, so the browser's own Ctrl+B / I / U never acts.
      expect(ev.defaultPrevented).toBe(true);
      if (allowed.includes(type)) expect(e.getJSON()).not.toEqual(before);
      else expect(e.getJSON()).toEqual(before);
    });
  });

  it('Ctrl+0 leaves a profile section heading alone', () => {
    const e = mount('## About\n', () => 'profile');
    e.commands.setTextSelection(1);
    expect(press(e, '0', 48).defaultPrevented).toBe(true);
    expect(written(e)).toBe('## About\n');
  });

  it('formatting already in a file is shown and saved unchanged', () => {
    const md = '## About\n\n- [ ] ~~Old~~ <u>name</u>\n';
    const e = mount(md, () => 'profile');
    expect(e.view.dom.querySelector('h2, s, u, input[type="checkbox"]')).not.toBeNull();
    expect(written(e)).toBe(md);
  });

  it('follows the type when it changes under the same editor', () => {
    let type: ItemType = 'profile';
    const e = mount('Trip\n', () => type);
    e.commands.setTextSelection({ from: 1, to: 5 });
    press(e, 'u', 85);
    expect(e.isActive('underline')).toBe(false);
    type = 'document';
    press(e, 'u', 85);
    expect(e.isActive('underline')).toBe(true);
  });
});
