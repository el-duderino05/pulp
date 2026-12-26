// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { AllSelection, EditorState, TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it } from 'vitest';
import type { ItemType } from '../app/core';
import { normalizeDoc, parseBody, serializeBody } from '../markdown';
import { pulpExtensions } from './extensions';
import { toHeading } from './formats';
import { ProfileSections } from './sections';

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

describe('no heading command removes a line break without leaving a space', () => {
  it.each([
    ['the button', (e: Editor) => { toHeading(e, 2, true); }],
    ['Ctrl+2', (e: Editor) => { press(e, '2', 50); }],
  ])('%s, over a heading of that level and a list item holding a break', (_name, run) => {
    const e = mount('## Head\n\n- Five\\\n  six\n');
    e.commands.selectAll();
    run(e);
    expect(written(e)).toBe('## Head\n\n## Five six\n');
    e.commands.undo();
    expect(written(e)).toBe('## Head\n\n- Five\\\n  six\n');
  });

  // Each with its number of line breaks: a sample that parses as a protected block would test nothing.
  const docs: [string, string, number][] = [
    ['paragraphs and headings', 'Al\\\npha\n\n## Head\n\nBe\\\nta\n\n# Top\n\n## Other\n\nGa\\\nmma\\\ndelta\n', 4],
    ['lists beside headings', '## Head\n\n- Five\\\n  six\n- Se\\\n  ven\n\n## Mid\n\n1. Ei\\\n   ght\n\n# Top\n\n- [ ] Ni\\\n  ne\n- [x] Te\\\n  n\n', 5],
    ['nested lists', 'In\\\ntro\n\n- Ou\\\n  ter\n  - In\\\n    ner\n\n## Head\n\n1. Dee\\\n   per\n\n- [ ] Ta\\\n  sk\n  - [ ] Sub\\\n    task\n\n## Tail\n', 6],
    ['a protected block', '## Head\n\nOne\\\ntwo\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- Three\\\n  four\n', 2],
  ];
  it.each(docs)('%s: every selection, both paths, keeps every word apart and undoes in one step', (_name, md, breaks) => {
    const e = mount(md);
    const start = e.state.doc;
    let found = 0;
    start.descendants((n) => { if (n.type.name === 'hardBreak') found++; });
    expect(found).toBe(breaks);
    const points: number[] = [];
    start.descendants((n, pos) => { if (n.isTextblock) points.push(pos + 1, pos + 3); });
    const words = () => e.state.doc.textBetween(0, e.state.doc.content.size, ' ', ' ').replace(/ +/g, ' ').trim();
    const selections = [new AllSelection(start), ...points.flatMap((a) => points.filter((b) => b >= a).map((b) => TextSelection.create(start, a, b)))];
    const before = words();
    const failures: string[] = [];
    for (const selection of selections) {
      for (const toggle of [true, false]) {
        e.view.updateState(EditorState.create({ doc: start, selection, plugins: e.state.plugins })); // a fresh history
        toHeading(e, 2, toggle);
        const where = `${selection.from}-${selection.to} toggle=${toggle}`;
        if (words() !== before) failures.push(`${where}: ${words()}`);
        e.commands.undo();
        if (!e.state.doc.eq(start)) failures.push(`${where}: undo`);
      }
    }
    expect(selections.length).toBeGreaterThan(20);
    expect(failures.slice(0, 5)).toEqual([]);
  });
});

describe('merging a paragraph into a heading keeps words apart', () => {
  const plain = (e: Editor, key: string, keyCode: number) =>
    e.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true }));
  const type = (e: Editor, char: string) =>
    e.view.dom.dispatchEvent(new KeyboardEvent('keypress', { key: char, charCode: char.charCodeAt(0), bubbles: true, cancelable: true }));
  const starts = (e: Editor) => {
    const out: number[] = [];
    e.state.doc.descendants((n, pos) => { if (n.isTextblock) out.push(pos + 1); });
    return out;
  };
  // The cursor goes to either side of the edge between the first two blocks.
  const keys: [string, (e: Editor) => void][] = [
    ['Backspace', (e) => { e.commands.setTextSelection(starts(e)[1]!); plain(e, 'Backspace', 8); }],
    ['Ctrl+Backspace', (e) => { e.commands.setTextSelection(starts(e)[1]!); press(e, 'Backspace', 8); }],
    ['Delete', (e) => { e.commands.setTextSelection(starts(e)[1]! - 2); plain(e, 'Delete', 46); }],
    ['Ctrl+Delete', (e) => { e.commands.setTextSelection(starts(e)[1]! - 2); press(e, 'Delete', 46); }],
  ];
  const mountIn = (md: string, type: ItemType) => {
    editor = new Editor({
      element: document.body.appendChild(document.createElement('div')),
      extensions: [...pulpExtensions(() => type), ...(type === 'profile' ? [ProfileSections] : [])],
      content: parseBody(md),
      enableInputRules: false,
      enablePasteRules: false,
    });
    return editor;
  };

  describe.each(keys)('%s', (_name, run) => {
    it.each([
      ['one break', '## Head\n\nOne\\\ntwo\n', '## HeadOne two!\n'],
      ['several breaks', '## Head\n\nOne\\\ntwo\\\nthree\n', '## HeadOne two three!\n'],
      ['marks around the break', '## Head\n\n**One**\\\n**two** *three*\n', '## Head**One** **two** *three!*\n'],
      ['breaks elsewhere stay breaks', '## Head\n\nOne\\\ntwo\n\nThree\\\nfour\n', '## HeadOne two\n\nThree\\\nfour!\n'],
    ])('%s, undone in one step', (_what, md, merged) => {
      for (const type of ['document', 'profile'] as ItemType[]) {
        const e = mountIn(md, type);
        const before = e.getJSON();
        e.commands.insertContentAt(e.state.doc.content.size - 1, '!'); // typed just before: not part of the merge's undo
        const typed = e.getJSON();
        run(e);
        expect(written(e)).toBe(merged);
        expect([e.state.selection.from, e.state.selection.to]).toEqual([5, 5]); // the cursor stays where the two met
        e.commands.undo();
        expect(e.getJSON()).toEqual(typed);
        e.commands.undo();
        expect(e.getJSON()).toEqual(before);
        e.destroy();
      }
    });

    it.each([
      ['no break', '## Head\n\nOne two\n', '## HeadOne two\n'],
      ['a paragraph with a break joins a paragraph', 'Zero\n\nOne\\\ntwo\n', 'ZeroOne\\\ntwo\n'],
      ['a heading joins a paragraph with a break', 'One\\\ntwo\n\n## Head\n', 'One\\\ntwoHead\n'],
    ])('%s: as before, in one ordinary step', (_what, md, merged) => {
      const e = mountIn(md, 'document');
      const steps: number[] = [];
      e.on('update', ({ transaction }) => steps.push(transaction.steps.length));
      run(e);
      expect(written(e)).toBe(merged);
      expect(steps).toEqual([1]);
    });
  });

  // Inside the text the browser deletes, which jsdom does not do: here it shows that no edit is made instead.
  it('Backspace with nothing to merge makes no edit of its own', () => {
    const e = mountIn('One\\\ntwo\n\n## Head\n', 'document');
    let updates = 0;
    e.on('update', () => updates++);
    for (const pos of [1, 3]) {
      e.commands.setTextSelection(pos);
      plain(e, 'Backspace', 8);
    }
    expect(updates).toBe(0);
    expect(written(e)).toBe('One\\\ntwo\n\n## Head\n');
  });

  it.each([
    ['Backspace', (e: Editor) => plain(e, 'Backspace', 8), ''],
    ['Delete', (e: Editor) => plain(e, 'Delete', 46), ''],
    ['typing', (e: Editor) => type(e, 'x'), 'x'],
    ['cutting', (e: Editor) => e.view.dispatch(e.state.tr.deleteSelection()), ''], // what ProseMirror's cut runs
  ])('%s over a selection from a heading into a paragraph joins no words', (_name, run, added) => {
    const md = '## Head\n\nOne\\\ntwo\\\nthree\n';
    for (const type of ['document', 'profile'] as ItemType[]) {
      const count = mountIn(md, type).state.doc.content.size;
      editor!.destroy();
      for (let from = 1; from <= 5; from++) {
        for (let to = 7; to < count; to++) {
          const e = mountIn(md, type);
          const before = e.getJSON();
          const text = (a: number, b: number) => e.state.doc.textBetween(a, b, ' ', ' ');
          const words = (s: string) => s.replace(/\s+/g, ' ').trim();
          const [head, tail] = [text(0, from), text(to, count)];
          e.commands.setTextSelection({ from, to });
          run(e);
          const after = words(text(0, e.state.doc.content.size));
          // The two ends may meet, as in any deletion; nothing after the selection may.
          const ok = [`${head}${added}${tail}`, `${head}${added} ${tail}`].map(words);
          expect(ok, `${type} ${from}-${to}`).toContain(after);
          e.commands.undo();
          expect(e.getJSON(), `${type} ${from}-${to}`).toEqual(before);
          e.destroy();
        }
      }
    }
  });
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
