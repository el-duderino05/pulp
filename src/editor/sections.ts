// SPDX-License-Identifier: MPL-2.0
// A profile's sections: its top-level level-2 headings and what follows each.
import { Extension } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, Selection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { t } from '../i18n/en';
import { normalizeDoc, parseBody, serializeBody } from '../markdown';
import type { PulpDoc, PulpNode } from '../markdown/model';

export type Section = { from: number; to: number; title: string };

/** Level-2 headings and the blocks up to the next level-2 heading or the end. Text before the first is not a section. */
export function sectionRanges(doc: ProseMirrorNode): Section[] {
  const out: Section[] = [];
  doc.forEach((node, from) => {
    const to = from + node.nodeSize;
    if (node.type.name === 'heading' && node.attrs.level === 2) out.push({ from, to, title: node.textContent });
    else if (out.length) out[out.length - 1].to = to;
  });
  return out;
}

/**
 * The section a selection end is in. A selected block is at its own start; a cursor may be at its section's
 * end (a gap cursor after a protected block), which is also where the next one starts.
 */
const inSection = (s: Section, p: number, node: boolean) => (node ? p >= s.from && p < s.to : p > s.from && p <= s.to);

/** Removes an empty paragraph that is the only block in a section, so untouched sections save as just their heading. */
export function pruneEmptySections(doc: PulpDoc): PulpDoc {
  const blocks = doc.content ?? [];
  const heading = (n?: PulpNode) => n?.type === 'heading' && n.attrs?.level === 2;
  return {
    ...doc,
    content: blocks.filter((n, i) =>
      !(n.type === 'paragraph' && !n.content?.length && heading(blocks[i - 1]) && (i + 1 === blocks.length || heading(blocks[i + 1])))),
  };
}

const isSectionHeading = (n: PulpNode) => n.type === 'heading' && n.attrs?.level === 2;

/** The section headings that would no longer be headings once the document is saved and opened again. */
function swallowed(doc: ProseMirrorNode): Set<ProseMirrorNode> {
  const headings = sectionRanges(doc).map((s) => doc.nodeAt(s.from)!);
  const probe = doc.toJSON() as PulpDoc;
  // Each heading gets a name of its own, random so that no line inside a block, however it is written, was
  // written to read back as it; and never one the document already holds, protected blocks' Markdown included.
  const text = JSON.stringify(probe);
  let mark: string;
  do mark = `s${Math.random().toString(36).slice(2, 10)}n`; while (text.includes(mark));
  let n = 0;
  probe.content = probe.content?.map((b) => (isSectionHeading(b) ? { ...b, content: [{ type: 'text', text: `${mark}${n++}` }] } : b));
  const back = parseBody(serializeBody(pruneEmptySections(normalizeDoc(probe)))).content ?? [];
  const kept = new Set(back.filter(isSectionHeading).map((b) => b.content?.[0]?.text));
  return new Set(headings.filter((_, i) => !kept.has(`${mark}${i}`)));
}

/**
 * True when `after` would lock a section into a protected block that `before` doesn't: a block that was never
 * closed takes in whatever is written after it. A document that is already like that may stay so, or improve.
 */
function locksSections(before: ProseMirrorNode, after: ProseMirrorNode): boolean {
  // Only a protected block can do it: without one there is nothing to read back.
  if (!after.content.content.some((b) => b.type.name === 'rawBlock')) return false;
  const lost = [...swallowed(after)];
  if (!lost.length) return false; // the usual case: no need to read the old one too
  const already = swallowed(before);
  return lost.some((h) => !already.has(h));
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    profileSections: {
      moveSection: (index: number, by: -1 | 1) => ReturnType;
      removeSection: (index: number) => ReturnType;
      addSection: (title: string) => ReturnType;
      fillSection: (index: number) => ReturnType;
    };
  }
}

type Options = { onSectionMenu: (index: number, rect: DOMRect) => void };

// Phosphor "dots-three", light: the buttons are plain DOM, outside React.
const DOTS = '<svg width="18" height="18" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><circle cx="128" cy="128" r="10"/><circle cx="60" cy="128" r="10"/><circle cx="196" cy="128" r="10"/></svg>';
const ACTION = 'sectionAction';

function widget(className: string, button: (el: HTMLButtonElement) => void, run: () => void) {
  const wrap = document.createElement('div');
  wrap.className = className === 'section-menu' ? 'section-tools' : 'section-blank';
  wrap.contentEditable = 'false';
  const el = wrap.appendChild(document.createElement('button'));
  el.type = 'button';
  el.className = className;
  button(el);
  el.addEventListener('click', run);
  return wrap;
}
// Keys typed on a button are the button's (Enter must not split a line); Ctrl and Cmd shortcuts stay the editor's.
const stopEvent = (e: Event) => !(e instanceof KeyboardEvent && (e.ctrlKey || e.metaKey));

/** The "…" before each section's heading and "Empty" after one with nothing in it. Decorations: never part of the text. */
function controls(doc: ProseMirrorNode, onSectionMenu: Options['onSectionMenu']) {
  return DecorationSet.create(doc, sectionRanges(doc).flatMap((section) => {
    // Found again at click time: the widget's DOM outlives moves.
    const click = (edge: 'from' | 'to', view: EditorView, getPos: () => number | undefined, run: (i: number) => void) => () => {
      const i = sectionRanges(view.state.doc).findIndex((s) => s[edge] === getPos());
      if (view.editable && i >= 0) run(i);
    };
    const menu = Decoration.widget(section.from, (view, getPos) => widget('section-menu', (el) => {
      el.classList.add('btn-icon');
      el.innerHTML = DOTS;
      el.setAttribute('aria-haspopup', 'menu');
      el.setAttribute('aria-label', t('profile.sectionActions', { title: section.title }));
    }, click('from', view, getPos, (i) => {
      const el = view.dom.querySelectorAll('.section-menu')[i];
      onSectionMenu(i, el.getBoundingClientRect());
    })), { side: -1, key: `menu ${section.title}`, stopEvent, ignoreSelection: true });
    if (section.to !== section.from + doc.nodeAt(section.from)!.nodeSize) return [menu];
    // Before the next section's "…", which sits at the same position.
    const empty = Decoration.widget(section.to, (view, getPos) => widget('section-empty', (el) => { el.textContent = t('profile.empty'); },
      click('to', view, getPos, () => { view.dispatch(fill(view.state.tr, getPos()!)); view.focus(); })), { side: -2, key: 'empty', stopEvent, ignoreSelection: true });
    return [menu, empty];
  }));
}

/** Gives an empty section a paragraph and puts the cursor in it. */
function fill(tr: Transaction, at: number) {
  closeHistory(tr).insert(at, tr.doc.type.schema.nodes.paragraph.create()).setMeta(ACTION, true);
  return tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView();
}

export const ProfileSections = Extension.create<Options>({
  name: 'profileSections',
  addOptions: () => ({ onSectionMenu: () => {} }),

  // Each action is its own undo step: closed before by the command, and after by the plugin below.
  addCommands() {
    return {
      moveSection: (index, by) => ({ state, tr, dispatch, editor }) => {
        const sections = sectionRanges(state.doc);
        const one = sections[index];
        const other = sections[index + by];
        if (!editor.isEditable || !one || !other) return false;
        const [a, b] = by > 0 ? [one, other] : [other, one];
        const swapped = state.doc.slice(b.from, b.to).content.append(state.doc.slice(a.from, a.to).content);
        if (locksSections(state.doc, state.doc.replace(a.from, b.to, new Slice(swapped, 0, 0)))) return false;
        if (!dispatch) return true;
        closeHistory(tr).setMeta(ACTION, true);
        tr.replaceWith(a.from, b.to, swapped);
        // The replace loses positions inside it, so the selection travels with its section by hand.
        const node = state.selection instanceof NodeSelection;
        const shift = (p: number) => (inSection(a, p, node) ? p + (b.to - b.from) : inSection(b, p, node) ? p - (a.to - a.from) : p);
        const selection = state.selection.toJSON();
        for (const key of ['anchor', 'head', 'pos']) if (key in selection) selection[key] = shift(selection[key]);
        tr.setSelection(Selection.fromJSON(tr.doc, selection)).scrollIntoView();
        return true;
      },
      removeSection: (index) => ({ state, tr, dispatch, editor }) => {
        const section = sectionRanges(state.doc)[index];
        if (!editor.isEditable || !section) return false;
        if (!dispatch) return true;
        closeHistory(tr).setMeta(ACTION, true);
        // A document can't be empty.
        if (section.from === 0 && section.to === state.doc.content.size) tr.replaceWith(0, section.to, state.schema.nodes.paragraph.create());
        else tr.delete(section.from, section.to);
        return true;
      },
      addSection: (title) => ({ state, tr, dispatch, editor }) => {
        if (!editor.isEditable) return false;
        const heading = state.schema.nodes.heading.create({ level: 2 }, title ? state.schema.text(title) : null);
        const { doc } = state;
        const blank = doc.childCount === 1 && doc.firstChild!.type.name === 'paragraph' && doc.firstChild!.childCount === 0;
        const from = blank ? 0 : doc.content.size;
        if (locksSections(doc, doc.replace(from, doc.content.size, new Slice(Fragment.from(heading), 0, 0)))) return false;
        if (!dispatch) return true;
        closeHistory(tr).setMeta(ACTION, true).replaceWith(from, doc.content.size, heading);
        tr.setSelection(TextSelection.create(tr.doc, from + 1, from + heading.nodeSize - 1)).scrollIntoView();
        return true;
      },
      fillSection: (index) => ({ state, tr, dispatch, editor }) => {
        const section = sectionRanges(state.doc)[index];
        if (!editor.isEditable || !section || section.to !== section.from + state.doc.nodeAt(section.from)!.nodeSize) return false;
        if (dispatch) fill(tr, section.to);
        return true;
      },
    };
  },

  addKeyboardShortcuts() {
    // Always used up, so the browser doesn't move the cursor when there is nowhere to move the section.
    const move = (by: -1 | 1) => () => {
      const { selection } = this.editor.state;
      const i = sectionRanges(this.editor.state.doc).findIndex((s) => inSection(s, selection.from, selection instanceof NodeSelection));
      if (i >= 0) this.editor.commands.moveSection(i, by);
      return true;
    };
    return { 'Alt-ArrowUp': move(-1), 'Alt-ArrowDown': move(1) };
  },

  addProseMirrorPlugins() {
    const { onSectionMenu } = this.options;
    return [
      new Plugin({
        appendTransaction: (trs, _old, state) => (trs.some((tr) => tr.getMeta(ACTION)) ? closeHistory(state.tr) : null),
        props: { decorations: (state) => controls(state.doc, onSectionMenu) },
      }),
    ];
  },
});
