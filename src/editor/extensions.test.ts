// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { Editor, getSchema } from '@tiptap/core';
import { Node as PMNode } from '@tiptap/pm/model';
import { afterEach, describe, expect, it } from 'vitest';
import { MARK_ORDER, parseBody, pulpSchema } from '../markdown';
import { pulpExtensions } from './extensions';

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
