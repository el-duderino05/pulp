// SPDX-License-Identifier: MPL-2.0
import { Extension } from '@tiptap/core';
import { closeHistory, isHistoryTransaction } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import { AllSelection, Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { endsAccent } from '../app/platform';
import { t } from '../i18n/en';
import { cleanHref, itemIdOf } from '../markdown';
import type { NewKind } from '../screens/newItems';
import type { LinkChoice, LinkHost } from './links';

type Range = { from: number; to: number };
/** The open list; `chosen` is the row picked with the arrows. `brackets`: after `[[`, where the text itself is the query. `box`: Ctrl+K, with its own input. */
export type PickerState = Range & { mode: 'brackets' | 'box'; query: string; chosen: string | null };
export const pickerKey = new PluginKey<PickerState | null>('linkPicker');

/** A link waiting for its item to be made. Its place moves along with the text. */
type Waiting = Range & { id: number; mode: PickerState['mode']; words: string };
const waitingKey = new PluginKey<Waiting[]>('linkPickerWaiting');
let lastId = 0;

export type Row = { kind: 'item'; item: LinkChoice } | { kind: 'web'; href: string } | { kind: 'new'; make: NewKind };
const NEW: Row[] = (['character', 'place', 'item', 'note'] as const).map((make) => ({ kind: 'new', make }));
const MAX_QUERY = 60;
const MAX_WORDS = 5;

function webAddress(typed: string): string | null {
  const href = cleanHref(typed.replace(/^www\./i, 'https://$&'));
  return href !== null && itemIdOf(href) === null ? href : null;
}

const rowKey = (row: Row) => (row.kind === 'item' ? row.item.id : row.kind === 'new' ? row.make : row.kind);

/** What the list shows, and which row Enter takes: the one picked with the arrows, wherever it stands now, or the first. -1 for none. */
export function pickerRows(picker: PickerState, host: LinkHost): { rows: Row[]; active: number } {
  const rows = rowsFor(picker, host);
  const picked = rows.findIndex((row) => rowKey(row) === picker.chosen);
  if (picked >= 0 || !rows.length) return { rows, active: picked };
  // A sentence that happens to follow `[[` must not become an item when the writer goes on to the next paragraph.
  const sentence = picker.mode === 'brackets' && rows === NEW && /[.!?…]$/.test(picker.query.trim());
  return { rows, active: sentence ? -1 : 0 };
}

function rowsFor({ mode, query }: PickerState, host: LinkHost): Row[] {
  const name = query.trim();
  const href = mode === 'box' ? webAddress(name) : null;
  if (href !== null) return [{ kind: 'web', href }];
  const items = host.choices(name).map((item): Row => ({ kind: 'item', item }));
  return items.length || !name ? items : NEW;
}

const canLink = (parent: ProseMirrorNode) => parent.inlineContent && parent.type.allowsMarkType(parent.type.schema.marks.link);
const afterBrackets = ({ parent, parentOffset }: ResolvedPos) =>
  parent.isTextblock && parent.textBetween(Math.max(0, parentOffset - 2), parentOffset, undefined, '\n') === '[[';

/** The list opens when `[[` is typed, however the keyboard sends it: not pasted, dropped, undone to, or left by deleting what followed. */
function opened(tr: Transaction, before: EditorState): PickerState | null {
  const { $from, from, empty } = tr.selection;
  if (!tr.docChanged || !empty || !canLink($from.parent) || !afterBrackets($from)) return null;
  if (isHistoryTransaction(tr) || tr.getMeta('paste') || tr.getMeta('uiEvent') === 'drop') return null;
  if (afterBrackets(before.doc.resolve(tr.mapping.invert().map(from, -1)))) return null;
  return { mode: 'brackets', from: from - 2, to: from, query: '', chosen: null };
}

/** Where a range is after an edit; what is typed at its edges stays outside. Null when it is gone. */
function moved(tr: Transaction, { from, to }: Range): Range | null {
  if (from === to) {
    const at = tr.mapping.mapResult(from, -1); // before what is typed there next
    return at.deletedAcross ? null : { from: at.pos, to: at.pos };
  }
  const range = { from: tr.mapping.map(from, 1), to: tr.mapping.map(to, -1) };
  return range.from < range.to ? range : null;
}

/** The open list after a change, or null when the change closes it. */
function kept(tr: Transaction, picker: PickerState, before: EditorState, host: LinkHost): PickerState | null {
  if (!tr.docChanged) return tr.selection.eq(before.selection) ? picker : null;
  if (picker.mode === 'box') {
    const range = moved(tr, picker);
    return range && { ...picker, ...range };
  }
  const { $from, from: to, empty } = tr.selection;
  const from = tr.mapping.map(picker.from, 1);
  if (!empty || to < from + 2 || from < $from.start()) return null;
  const typed = tr.doc.textBetween(from, to, '\n', '\n');
  const query = typed.slice(2);
  if (!typed.startsWith('[[') || query.length > MAX_QUERY || /\n|\[\[|\]\]/.test(query)) return null;
  const now = { ...picker, from, to, query, chosen: query === picker.query ? picker.chosen : null };
  return query.trim().split(/\s+/).length > MAX_WORDS && rowsFor(now, host) === NEW ? null : now; // a sentence, not a name
}

const set = (view: EditorView, picker: PickerState | null) => view.dispatch(view.state.tr.setMeta(pickerKey, picker));
export const closePicker = (view: EditorView) => { if (pickerKey.getState(view.state)) set(view, null); };
/** The text is no longer the writer's to change: closes the list, and drops every link still waiting for its item. */
export function stopLinking(view: EditorView): void {
  closePicker(view);
  if (waitingKey.getState(view.state)?.length) view.dispatch(view.state.tr.setMeta(waitingKey, []));
}

/** Opens the box on the selection, or on a link whose address is to change. */
export function openBox(view: EditorView, range?: Range): void {
  const { doc, selection } = view.state;
  let { from, to } = range ?? selection;
  if (!range && selection instanceof AllSelection) { // its ends are outside the text
    from = Selection.findFrom(doc.resolve(0), 1, true)?.from ?? from;
    to = Selection.findFrom(doc.resolve(doc.content.size), -1, true)?.to ?? to;
  }
  if (!view.editable || !canLink(doc.resolve(from).parent) || !canLink(doc.resolve(to).parent)) return;
  // The writer may have scrolled away from the cursor: a box out of sight would take their typing.
  view.dispatch(view.state.tr.setMeta(pickerKey, { mode: 'box', from, to, query: '', chosen: null }).scrollIntoView());
}

export function setQuery(view: EditorView, query: string): void {
  const picker = pickerKey.getState(view.state);
  if (picker) set(view, { ...picker, query, chosen: null });
}

/** Links the words of a box, or puts `words` in the place of `[[…`, or at the cursor. One step to undo. */
function insertLink(view: EditorView, tr: Transaction, { mode, from, to }: Omit<Waiting, 'id' | 'words'>, href: string, words: string): void {
  const type = view.state.schema.marks.link;
  const mark = type.create({ href });
  if (mode === 'box' && from < to) tr.removeMark(from, to, type).addMark(from, to, mark);
  else {
    const $from = tr.doc.resolve(from);
    const around = from < to ? $from.nodeAfter!.marks : (tr.selection.from === from && tr.storedMarks) || $from.marks();
    tr.replaceWith(from, to, view.state.schema.text(words, mark.addToSet(around)));
  }
  view.dispatch(closeHistory(tr));
  view.dispatch(closeHistory(view.state.tr)); // typing on is a step of its own
}

/** Acts on a row. A new item is made while the writer types on; its link goes in when it is there. */
export function choose(view: EditorView, host: LinkHost, row: Row): void {
  const picker = pickerKey.getState(view.state);
  if (!picker) return;
  const name = picker.query.trim();
  const tr = view.state.tr.setMeta(pickerKey, null);
  // After the words, or the next letter typed would replace them.
  if (picker.mode === 'box' && picker.from < picker.to) tr.setSelection(TextSelection.create(tr.doc, picker.to));
  if (row.kind === 'new') {
    const { mode, from, to } = picker;
    const id = ++lastId;
    view.dispatch(tr.setMeta(waitingKey, [...waitingKey.getState(view.state)!, { id, mode, from, to, words: wordsAt(view.state, { from, to }) }]));
    void host.create(row.make, name).then((item) => arrived(view, id, item, name));
  } else if (row.kind === 'web') insertLink(view, tr, picker, row.href, name);
  else insertLink(view, tr, picker, `pulp:${row.item.id}`, row.item.title || t('project.untitled'));
  view.focus();
}

const wordsAt = ({ doc }: EditorState, { from, to }: Range) => doc.textBetween(from, to, '\n', '\n');

function arrived(view: EditorView, id: number, item: string | null, name: string): void {
  if (view.isDestroyed) return;
  const { state } = view;
  const all = waitingKey.getState(state)!;
  const place = all.find((w) => w.id === id);
  if (!place) return;
  const tr = state.tr.setMeta(waitingKey, all.filter((w) => w !== place));
  if (!item || wordsAt(state, place) !== place.words || !view.editable) { view.dispatch(tr); return; }
  insertLink(view, tr, place, `pulp:${item}`, name);
  if (state.storedMarks) view.dispatch(view.state.tr.setStoredMarks(state.storedMarks)); // a format just switched on, at the cursor
}

/** ↑ ↓ Enter Escape, from the text after `[[` or from the box. True when the list used the key. */
export function pickerKeys(view: EditorView, host: LinkHost, event: KeyboardEvent): boolean {
  const picker = pickerKey.getState(view.state);
  if (!picker || endsAccent(event) || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return false;
  const { rows, active } = pickerRows(picker, host);
  if (!rows.length && picker.mode === 'brackets') return false; // nothing on screen
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) {
    const next = active < 0 && step < 0 ? rows.length - 1 : (active + step + rows.length) % rows.length;
    if (rows.length) set(view, { ...picker, chosen: rowKey(rows[next]) });
  } else if (event.key === 'Enter') {
    if (active >= 0) choose(view, host, rows[active]);
    else return picker.mode === 'box';
  }
  else if (event.key === 'Escape') { closePicker(view); view.focus(); }
  else return false;
  return true;
}

export const LinkPickerKeys = (host: () => LinkHost) => Extension.create({
  name: 'linkPicker',
  priority: 1002, // before every other use of Enter, Escape and the arrows
  addProseMirrorPlugins: () => [
    new Plugin<PickerState | null>({
      key: pickerKey,
      state: {
        init: () => null,
        apply(tr, picker, before) {
          const meta = tr.getMeta(pickerKey) as PickerState | null | undefined;
          if (meta !== undefined) return meta;
          if (picker?.mode === 'box') return kept(tr, picker, before, host());
          return opened(tr, before) ?? (picker && kept(tr, picker, before, host())); // a newer `[[` starts again
        },
      },
      props: {
        handleKeyDown: (view, event) => pickerKeys(view, host(), event),
        // The selection is not drawn while the box has the focus.
        decorations(state) {
          const picker = pickerKey.getState(state);
          return picker?.mode === 'box' && picker.from < picker.to
            ? DecorationSet.create(state.doc, [Decoration.inline(picker.from, picker.to, { class: 'link-target' })])
            : null;
        },
      },
    }),
    new Plugin<Waiting[]>({
      key: waitingKey,
      state: {
        init: () => [],
        apply(tr, waiting) {
          const now = (tr.getMeta(waitingKey) as Waiting[] | undefined) ?? waiting;
          if (!tr.docChanged || !now.length) return now;
          return now.flatMap((w) => { const range = moved(tr, w); return range ? [{ ...w, ...range }] : []; });
        },
      },
    }),
  ],
});
