// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { Editor, getSchema } from '@tiptap/core';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { Node as PMNode } from '@tiptap/pm/model';
import { EditorContent } from '@tiptap/react';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n/en';
import { MARK_ORDER, normalizeDoc, parseBody, pulpSchema, serializeBody } from '../markdown';
import { cursorAtEnd, pulpExtensions } from './extensions';

const tiptapSchema = getSchema(pulpExtensions());

// `attrs` and `rank` exist at runtime on prosemirror types but are not in its typings.
const attrsOf = (t: unknown) => (t as { attrs: Record<string, { default?: unknown; hasDefault: boolean }> }).attrs;
const attrDefaults = (attrs: Record<string, { default?: unknown; hasDefault?: boolean }>) =>
  Object.fromEntries(Object.entries(attrs).map(([k, a]) => [k, a.hasDefault ? a.default : undefined]));

describe('schema matches pulpSchema', () => {
  it('has the same node and mark names', () => {
    expect(Object.keys(tiptapSchema.nodes).sort()).toEqual(Object.keys(pulpSchema.nodes).sort());
    expect(Object.keys(tiptapSchema.marks).sort()).toEqual(Object.keys(pulpSchema.marks).sort());
  });

  it.each(Object.keys(pulpSchema.nodes))('node %s matches', (name) => {
    const a = tiptapSchema.nodes[name]!;
    const b = pulpSchema.nodes[name]!;
    expect(a.spec.content).toBe(b.spec.content);
    expect(a.spec.group).toBe(b.spec.group);
    expect(a.spec.marks).toBe(b.spec.marks);
    expect(a.isAtom).toBe(b.isAtom);
    expect(a.isInline).toBe(b.isInline);
    expect(Object.keys(a.spec.attrs ?? {}).sort()).toEqual(Object.keys(b.spec.attrs ?? {}).sort());
    expect(Object.keys(attrsOf(a)).sort()).toEqual(Object.keys(attrsOf(b)).sort());
    // pulpSchema leaves some attrs without a default (the converter always supplies them);
    // TipTap may add a harmless one. Where pulpSchema has a default, it must match.
    for (const [k, attr] of Object.entries(attrsOf(b))) {
      if (attr.hasDefault) expect(attrDefaults(attrsOf(a))[k]).toEqual(attr.default);
    }
  });

  it.each(MARK_ORDER)('mark %s matches', (name) => {
    const a = tiptapSchema.marks[name]!;
    const b = pulpSchema.marks[name]!;
    expect(Object.keys(attrsOf(a)).sort()).toEqual(Object.keys(attrsOf(b)).sort());
    const excl = (m: typeof a, s: typeof tiptapSchema) => Object.values(s.marks).filter((o) => m.excludes(o)).map((o) => o.name).sort();
    expect(excl(a, tiptapSchema)).toEqual(excl(b, pulpSchema));
  });

  it('mark ranks follow MARK_ORDER', () => {
    expect(Object.keys(tiptapSchema.marks)).toEqual([...MARK_ORDER]);
    MARK_ORDER.forEach((n, i) => expect((tiptapSchema.marks[n] as unknown as { rank: number }).rank).toBe(i));
  });
});

describe('JSON round trip', () => {
  const dir = 'src/markdown/fixtures/';
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.md'))) {
    it(f, () => {
      const json = parseBody(readFileSync(dir + f, 'utf8'));
      expect(PMNode.fromJSON(tiptapSchema, json).toJSON()).toEqual(json);
    });
  }
});

describe('keyboard', () => {
  let editor: Editor | undefined;
  afterEach(() => editor?.destroy());

  const mount = (content?: object) => {
    editor = new Editor({
      element: document.body.appendChild(document.createElement('div')),
      extensions: pulpExtensions(),
      content: content ?? { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello' }] }] },
      enableInputRules: false,
      enablePasteRules: false,
    });
    editor.commands.selectAll();
    return editor;
  };
  const press = (e: Editor, init: KeyboardEventInit) => {
    const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    e.view.dom.dispatchEvent(ev);
    return ev;
  };

  it.each(['2', '7'])('no shortcut fires on Ctrl+Alt+%s', (key) => {
    const e = mount();
    const before = JSON.stringify(e.getJSON());
    const ev = press(e, { key, ctrlKey: true, altKey: true });
    expect(JSON.stringify(e.getJSON())).toBe(before);
    expect(ev.defaultPrevented).toBe(false);
  });

  it('Ctrl+Shift+S is not taken by the editor', () => {
    const e = mount();
    const before = JSON.stringify(e.getJSON());
    const ev = press(e, { key: 's', ctrlKey: true, shiftKey: true });
    expect(ev.defaultPrevented).toBe(false);
    expect(JSON.stringify(e.getJSON())).toBe(before);
  });

  it('Ctrl+2 makes a Heading level 2; Ctrl+0 makes Body', () => {
    const e = mount();
    press(e, { key: '2', ctrlKey: true });
    expect(e.getJSON().content?.[0]).toMatchObject({ type: 'heading', attrs: { level: 2 } });
    press(e, { key: '0', ctrlKey: true });
    expect(e.getJSON().content?.[0]?.type).toBe('paragraph');
  });

  it('Ctrl+2 twice leaves a level-2 heading', () => {
    const e = mount();
    press(e, { key: '2', ctrlKey: true });
    press(e, { key: '2', ctrlKey: true });
    expect(e.getJSON().content?.[0]).toMatchObject({ type: 'heading', attrs: { level: 2 } });
  });

  it('typing "# " stays text', () => {
    const e = mount({ type: 'doc', content: [{ type: 'paragraph' }] });
    e.commands.setTextSelection(1);
    const { view } = e;
    const type = (text: string) => {
      const { from, to } = view.state.selection;
      if (!view.someProp('handleTextInput', (f) => f(view, from, to, text, () => view.state.tr))) view.dispatch(view.state.tr.insertText(text, from, to));
    };
    type('#');
    type(' ');
    expect(e.getJSON().content?.[0]).toMatchObject({ type: 'paragraph', content: [{ text: '# ' }] });
  });
});

describe('checklists', () => {
  let editor: Editor | undefined;
  afterEach(() => editor?.destroy());

  /** An editor on `md` with the cursor just before `text`. */
  const mount = (md: string, text: string) => {
    editor = new Editor({
      element: document.body.appendChild(document.createElement('div')),
      extensions: pulpExtensions(() => 'note'), // checklists are a note's
      content: parseBody(md),
      enableInputRules: false,
      enablePasteRules: false,
    });
    let at = 0;
    editor.state.doc.descendants((n, pos) => { if (n.isText && n.text === text) at = pos; });
    expect(at).toBeGreaterThan(0);
    editor.commands.setTextSelection(at);
    return editor;
  };
  const press = (e: Editor, key: string, init: KeyboardEventInit = {}) => {
    const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    e.view.dom.dispatchEvent(ev);
    return ev;
  };
  const written = (e: Editor) => serializeBody(normalizeDoc(e.getJSON() as never));
  const boxes = (e: Editor) => [...e.view.dom.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];

  it('Ctrl+Enter ticks and unticks the task item holding the cursor', () => {
    const e = mount('- [ ] Buy rope\n- [ ] Tickets\n', 'Buy rope');
    press(e, 'Enter', { ctrlKey: true });
    expect(e.getJSON().content?.[0]?.content?.[0]).toMatchObject({ type: 'taskItem', attrs: { checked: true } });
    expect(written(e)).toBe('- [x] Buy rope\n- [ ] Tickets\n');
    press(e, 'Enter', { ctrlKey: true });
    expect(written(e)).toBe('- [ ] Buy rope\n- [ ] Tickets\n');
  });

  it('Ctrl+Enter ticks the innermost task item', () => {
    const e = mount('- [ ] Trip\n  - [ ] Tickets\n', 'Tickets');
    press(e, 'Enter', { ctrlKey: true });
    expect(written(e)).toBe('- [ ] Trip\n  - [x] Tickets\n');
  });

  it.each(['hello\n', '- hello\n'])('Ctrl+Enter outside a checklist still breaks the line: %j', (md) => {
    const e = mount(md, 'hello');
    press(e, 'Enter', { ctrlKey: true });
    expect(JSON.stringify(e.getJSON())).toContain('"hardBreak"');
  });

  it('Enter starts a new, unticked item', () => {
    const e = mount('- [x] Buy rope\n', 'Buy rope');
    e.commands.setTextSelection(e.state.selection.from + 'Buy rope'.length);
    press(e, 'Enter');
    expect(written(e)).toBe('- [x] Buy rope\n- [ ] &nbsp;\n');
  });

  it.each([
    ['a checklist in a bullet list', '- a\n- b\n  - [ ] c\n', '- a\n- b\n\n  c\n'],
    ['a bullet list in a checklist', '- [ ] a\n- [ ] b\n  - c\n', '- [ ] a\n- [ ] b\n\n  c\n'],
  ])('Tab and Shift+Tab act on the innermost item only: %s', (_name, md, lifted) => {
    const e = mount(md, 'c');
    press(e, 'Tab');
    expect(written(e)).toBe(md);
    press(e, 'Tab', { shiftKey: true });
    // Two paragraphs make the list loose.
    expect(written(e)).toBe(lifted.replace(/^(- (\[ \] )?a)\n/, '$1\n\n'));
  });

  it('each box is named by its state and its own text', () => {
    const e = mount('- [ ] Trip\n  - [x] Tickets\n- [ ] &nbsp;\n', 'Trip');
    expect(boxes(e).map((b) => b.getAttribute('aria-label'))).toEqual(['Not done: Trip', 'Done: Tickets', 'Not done']);
    press(e, 'Enter', { ctrlKey: true });
    expect(boxes(e)[0].getAttribute('aria-label')).toBe('Done: Trip');
  });

  it('every checklist style in theme.css matches the mounted editor, before and after a tick', () => {
    const css = readFileSync('src/theme.css', 'utf8');
    const selectors = [...css.matchAll(/\.editor-body [^{},]*data-type="task[^{},]*(?= \{)/g)].map((m) => m[0]);
    const itemSelectors = selectors.filter((s) => !s.endsWith('ul[data-type="taskList"]') && !s.includes('[data-checked'));
    // The item, its text, its click area (twice: once for touch) and its box.
    expect(itemSelectors).toHaveLength(5);
    const e = mount('- [ ] Trip\n  - [x] Tickets\n- [ ] Rope\n', 'Trip');
    e.view.dom.parentElement!.className = 'editor-body';
    const matched = () => itemSelectors.map((s) => [s, document.querySelectorAll(s).length]);
    const everyItem = itemSelectors.map((s) => [s, 3]);
    expect(matched()).toEqual(everyItem);
    press(e, 'Enter', { ctrlKey: true });
    expect(boxes(e)[0].checked).toBe(true);
    expect(matched()).toEqual(everyItem);
  });

  it("the done style in theme.css reaches a ticked item's own text only", () => {
    const css = readFileSync('src/theme.css', 'utf8');
    const rule = /(\.editor-body [^{}]*\[data-checked="true"\][^{}]*?) \{([^}]*)\}/.exec(css);
    expect(rule?.[2]).toContain('color: var(--muted)');
    expect(rule?.[2]).toContain('text-decoration: line-through');
    expect(rule?.[2]).toContain('text-decoration-thickness: 1px');
    const e = mount('- [ ] Trip\n  - [ ] Tickets\n', 'Trip');
    e.view.dom.parentElement!.className = 'editor-body';
    const done = () => [...document.querySelectorAll(rule![1]!)].map((p) => p.textContent);
    expect(done()).toEqual([]);
    press(e, 'Enter', { ctrlKey: true });
    expect(done()).toEqual(['Trip']); // the unticked item nested under it is not done
  });

  it.each([
    ['Ctrl+Shift+8', '*', 56, '- Trip\n'],
    ['Ctrl+Shift+8 (German, Spanish, Portuguese)', '(', 56, '- Trip\n'],
    ['Ctrl+Shift+8 (French)', '8', 56, '- Trip\n'],
    ['Ctrl+Shift+7', '&', 55, '1. Trip\n'],
    ['Ctrl+Shift+7 (German, Spanish, Portuguese)', '/', 55, '1. Trip\n'],
    ['Ctrl+Shift+9', '(', 57, '- [ ] Trip\n'],
    ['Ctrl+Shift+9 (German, Spanish, Portuguese)', ')', 57, '- [ ] Trip\n'],
    ['Ctrl+Shift+X', 'X', 88, '~~Trip~~\n'],
  ])('%s: key %s makes it, and pressing again takes it off', (_name, key, keyCode, md) => {
    const e = mount('Trip\n', 'Trip');
    e.commands.setTextSelection({ from: 1, to: 5 });
    press(e, key, { ctrlKey: true, shiftKey: true, keyCode });
    expect(written(e)).toBe(md);
    press(e, key, { ctrlKey: true, shiftKey: true, keyCode });
    expect(written(e)).toBe('Trip\n');
  });

  it.each([
    ['- Trip\n- Rope\n', 'toggleOrderedList', '1. Trip\n2. Rope\n'],
    ['- Trip\n- Rope\n', 'toggleTaskList', '- [ ] Trip\n- [ ] Rope\n'],
    ['- [ ] Trip\n- [ ] Rope\n', 'toggleBulletList', '- Trip\n- Rope\n'],
    ['1. Trip\n2. Rope\n', 'toggleBulletList', '- Trip\n- Rope\n'],
  ] as const)('%j: %s converts the whole list', (from, command, to) => {
    const e = mount(from, 'Trip');
    let end = 0;
    e.state.doc.descendants((n, pos) => { if (n.text === 'Rope') end = pos + 4; });
    e.commands.setTextSelection({ from: 3, to: end });
    e.commands[command]();
    expect(written(e)).toBe(to);
  });

  it('clicking a box ticks its item', () => {
    const e = mount('- [ ] Buy rope\n', 'Buy rope');
    boxes(e)[0].click();
    expect(written(e)).toBe('- [x] Buy rope\n');
  });

  it('a checklist survives copy and paste as HTML', () => {
    const e = mount('- [ ] Trip\n  - [x] Tickets\n', 'Trip');
    const json = e.getJSON();
    e.commands.setContent(e.getHTML());
    expect(e.getJSON()).toEqual(json);
  });
});

describe('links', () => {
  let editor: Editor | undefined;
  afterEach(() => editor?.destroy());
  const mount = (content: object | string, editable = true) =>
    (editor = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: pulpExtensions(), content, editable }));

  it('pasted HTML keeps web links and drops unsafe ones', () => {
    const e = mount('');
    e.view.pasteHTML('<a href="https://e.org">a</a> <a href="file:///x">b</a>', new Event('paste') as ClipboardEvent);
    expect(serializeBody(normalizeDoc(e.getJSON() as never))).toBe('[a](https://e.org) b\n');
  });

  it('a pasted address is kept in its saved form', () => {
    const e = mount('<p><a href=" https://e.org/a b ">a</a></p>');
    expect(e.getJSON().content?.[0]?.content?.[0]?.marks).toEqual([{ type: 'link', attrs: { href: 'https://e.org/a%20b' } }]);
  });

  it('typing right after a link is not part of it', () => {
    const e = mount(parseBody('[a](https://e.org)\n'));
    e.view.dispatch(e.state.tr.insertText('b', 2));
    expect(serializeBody(normalizeDoc(e.getJSON() as never))).toBe('[a](https://e.org)b\n');
  });

  it.each(['click', 'auxclick'])('a link never navigates by itself: %s', (type) => {
    const e = mount(parseBody('See [H~2~O](https://e.org) b\n'), false);
    const link = e.view.dom.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('https://e.org');
    expect(link.getAttribute('draggable')).toBe('false');
    const fire = (el: Element) => {
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    expect(fire(link)).toBe(true);
    expect(fire(link.querySelector('sub')!)).toBe(true);
    expect(fire(link.closest('p')!)).toBe(false);
  });
});

describe('protected blocks', () => {
  let editor: Editor | undefined;
  afterEach(() => {
    cleanup();
    editor?.destroy();
  });

  const mount = (content: object) => {
    editor = new Editor({ extensions: pulpExtensions(), content, enableInputRules: false, enablePasteRules: false });
    // The raw block is a React node view, so it only renders inside EditorContent.
    render(createElement(EditorContent, { editor }));
    return editor;
  };
  const raw = (markdown: string) => ({ type: 'doc', content: [{ type: 'rawBlock', attrs: { markdown } }] });
  const rawsOf = (doc: { content?: { type: string; attrs?: { markdown?: string } }[] }) =>
    (doc.content ?? []).filter((n) => n.type === 'rawBlock').map((n) => n.attrs?.markdown as string);
  const pre = (e: Editor) => e.view.dom.querySelector('pre');

  it('raw block shows its text and the notice', async () => {
    const table = '| a | b |\n|---|---|\n| 1 | 2 |';
    const e = mount(parseBody(table));
    await vi.waitFor(() => expect(pre(e)).not.toBeNull());
    expect(pre(e)?.textContent).toBe(table);
    expect(e.view.dom.textContent).toContain(t('editor.raw'));
  });

  it('raw block survives an edit elsewhere', () => {
    const foreign = parseBody(readFileSync('src/markdown/fixtures/foreign.md', 'utf8'));
    const json = { ...foreign, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Intro' }] }, ...(foreign.content ?? [])] };
    const before = rawsOf(json);
    expect(before.length).toBeGreaterThan(0);
    const e = mount(json);
    let at = -1;
    e.state.doc.descendants((n, pos) => {
      if (at < 0 && n.type.name === 'paragraph') at = pos + 1;
    });
    expect(at).toBeGreaterThan(0);
    e.commands.insertContentAt(at, 'EDIT ');
    const out = serializeBody(normalizeDoc(e.getJSON() as never));
    expect(out).toContain('EDIT ');
    for (const m of before) expect(out).toContain(m);
  });

  it('raw block text is not editable', async () => {
    const e = mount(raw('| a |\n|---|'));
    await vi.waitFor(() => expect(pre(e)).not.toBeNull());
    expect(e.view.dom.querySelector('[contenteditable="false"]')).not.toBeNull();
    const text = pre(e)?.firstChild as Text;
    window.getSelection()?.setBaseAndExtent(text, 2, text, 2);
    const { from, to } = e.state.selection;
    const handled = e.view.someProp('handleTextInput', (f) => f(e.view, from, to, 'x', () => e.view.state.tr));
    if (!handled) e.view.dispatch(e.view.state.tr.insertText('x', from, to));
    expect(rawsOf(e.getJSON())).toEqual(['| a |\n|---|']);
  });

  it('text can be added after a document that is only raw blocks', async () => {
    const table = '| a | b |\n|---|---|\n| 1 | 2 |';
    const e = mount(raw(table));
    await vi.waitFor(() => expect(pre(e)).not.toBeNull());
    e.commands.setNodeSelection(0);
    e.view.someProp('handleKeyDown', (f) => f(e.view, new KeyboardEvent('keydown', { key: 'ArrowDown' })));
    expect(e.state.selection).toBeInstanceOf(GapCursor); // a place to type after the last block
    const { from, to } = e.state.selection;
    const handled = e.view.someProp('handleTextInput', (f) => f(e.view, from, to, 'More', () => e.view.state.tr));
    if (!handled) e.view.dispatch(e.view.state.tr.insertText('More', from, to));
    expect(rawsOf(e.getJSON())).toEqual([table]);
    const blocks = e.getJSON().content ?? [];
    expect(blocks[blocks.length - 1]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: 'More' }] });
  });

  it('cursorAtEnd lands where typing works, after a raw block or in the last paragraph', async () => {
    const e = mount(raw('| a |\n|---|'));
    cursorAtEnd(e);
    expect(e.state.selection).toBeInstanceOf(GapCursor);
    expect(e.state.selection.from).toBe(e.state.doc.content.size);
    e.destroy();
    const p = mount(parseBody('Hello'));
    cursorAtEnd(p);
    expect(p.state.selection.empty).toBe(true);
    expect(p.state.selection.$from.parent.textContent).toBe('Hello');
    expect(p.state.selection.$from.parentOffset).toBe(5);
  });

  it('raw block HTML is shown literally', async () => {
    const e = mount(raw('<script>x</script>'));
    await vi.waitFor(() => expect(pre(e)).not.toBeNull());
    expect(e.view.dom.querySelector('script')).toBeNull();
    expect(pre(e)?.textContent).toBe('<script>x</script>');
  });
});
