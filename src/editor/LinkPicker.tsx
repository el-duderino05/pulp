// SPDX-License-Identifier: MPL-2.0
import type { Editor } from '@tiptap/core';
import { useEffect, useId, useLayoutEffect, useReducer, useRef } from 'react';
import { fuzzyMatch } from '../app/fuzzy';
import { GlobeIcon, SearchIcon } from '../components/Icons';
import { itemLook } from '../components/itemLook';
import { t } from '../i18n/en';
import { placeBy } from './FormatBar';
import { choose, closePicker, pickerKey, pickerKeys, pickerRows, setQuery, type Row } from './linkPicker';
import type { LinkHost } from './links';

const NEW_LABEL = { character: 'picker.newCharacter', place: 'picker.newPlace', item: 'picker.newItem', note: 'picker.newNote' } as const;

/** The title, with the letters that match the query marked. */
function Title({ text, query }: { text: string; query: string }) {
  let at = 0;
  const parts = (fuzzyMatch(query, text)?.marks ?? []).flatMap(([from, to]) => {
    const before = text.slice(at, from);
    at = to;
    return [before, <b key={from}>{text.slice(from, to)}</b>];
  });
  return <span className="picker-title">{parts}{text.slice(at)}</span>;
}

function look(row: Row, name: string) {
  if (row.kind === 'web') return { Icon: GlobeIcon, title: <Title text={t('picker.web')} query="" />, folder: '' };
  if (row.kind === 'item') {
    const { title, folder, itemType, profileKind } = row.item;
    return { Icon: itemLook(itemType, profileKind).Icon, title: <Title text={title || t('project.untitled')} query={name} />, folder };
  }
  const { Icon } = row.make === 'note' ? itemLook('note') : itemLook('profile', row.make);
  return { Icon, title: <Title text={t(NEW_LABEL[row.make], { name })} query="" />, folder: '' };
}

type Span = { top: number; bottom: number };

/** How high the rows may be, so that the list fits above or below the words; `rest` is what else it holds. It scrolls beyond that. */
export function listHeight(words: Span, seen: Span, rest: number): number {
  return Math.max(88, Math.max(words.top - seen.top, seen.bottom - words.bottom) - 8 - rest); // 88: two rows on a touch screen
}

/** The list of things to link to. linkPicker.ts decides when it is open and what the keys do. */
export default function LinkPicker({ editor, host }: { editor: Editor; host: LinkHost }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const { view } = editor;
  const picker = pickerKey.getState(editor.state);
  const mode = picker?.mode;
  const { rows, active } = picker ? pickerRows(picker, host) : { rows: [], active: -1 };
  const shown = mode === 'box' || rows.length > 0;
  const activeId = active >= 0 ? `${listId}-${active}` : undefined;

  useEffect(() => {
    // As in LinkCard. The text after `[[` is part of the list; the box is on its own.
    const leave = (to: EventTarget | null) => {
      const inText = pickerKey.getState(editor.state)?.mode === 'brackets' && to instanceof Node && editor.view.dom.contains(to);
      if (to instanceof Node && !inText && !box.current?.contains(to)) closePicker(editor.view);
    };
    const down = (e: MouseEvent) => leave(e.target);
    const moved = (e: FocusEvent) => leave(e.relatedTarget);
    editor.on('transaction', redraw);
    window.addEventListener('resize', redraw);
    window.addEventListener('scroll', redraw, true);
    document.addEventListener('mousedown', down);
    document.addEventListener('focusout', moved);
    return () => {
      editor.off('transaction', redraw);
      window.removeEventListener('resize', redraw);
      window.removeEventListener('scroll', redraw, true);
      document.removeEventListener('mousedown', down);
      document.removeEventListener('focusout', moved);
    };
  }, [editor]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (mode) void host.load(); }, [mode]); // names and recent items as they are now
  useLayoutEffect(() => {
    const sheet = box.current?.parentElement;
    if (!picker || !box.current || !list.current || !sheet?.parentElement) return;
    const seen = sheet.parentElement.getBoundingClientRect();
    const words = { top: view.coordsAtPos(picker.from).top, bottom: view.coordsAtPos(picker.to, -1).bottom };
    const top = Math.max(seen.top, sheet.getBoundingClientRect().top); // it never goes above the sheet
    list.current.style.maxHeight = `${listHeight(words, { top, bottom: seen.bottom }, box.current.offsetHeight - list.current.offsetHeight)}px`;
    placeBy(box.current, view, picker.from, picker.to, true);
  });
  // Not scrollIntoView, which would move the page too.
  useLayoutEffect(() => {
    const row = list.current?.children[active] as HTMLElement | undefined;
    if (!list.current || !row) return;
    const top = row.offsetTop - list.current.offsetTop;
    list.current.scrollTop = Math.min(top, Math.max(list.current.scrollTop, top + row.offsetHeight - list.current.clientHeight));
  }, [active, picker?.query]);
  useEffect(() => { if (mode === 'box') input.current?.focus({ preventScroll: true }); }, [mode]);
  // After `[[` the focus stays in the text, so the text says which row is chosen.
  useLayoutEffect(() => {
    if (mode !== 'brackets' || !activeId) return;
    const { dom } = view;
    dom.setAttribute('aria-controls', listId);
    dom.setAttribute('aria-activedescendant', activeId);
    return () => { dom.removeAttribute('aria-controls'); dom.removeAttribute('aria-activedescendant'); };
  }, [view, mode, listId, activeId]);

  const name = picker?.query.trim() ?? '';
  const making = rows[0]?.kind === 'new';
  const none = t('picker.none', { name });
  const count = making ? none : rows.length === 1 ? t('list.one') : t('list.count', { n: rows.length });
  // Always there, or a screen reader would miss the first message. No role="status": the screen has its own.
  const said = <p className="sr-only" aria-live="polite" aria-atomic="true">{picker && shown ? count : ''}</p>;
  if (!picker || !shown) return said;

  return (
    <>
      {said}
      <div ref={box} className="picker" onMouseDown={(e) => { if (e.target !== input.current) e.preventDefault(); }}>
        {mode === 'box' && (
          <div className="picker-field">
            <SearchIcon />
            <input
              ref={input} type="text" role="combobox" aria-label={t('picker.label')} aria-autocomplete="list" aria-expanded={rows.length > 0}
              aria-controls={listId} aria-activedescendant={activeId} autoComplete="off" spellCheck={false} value={picker.query}
              onChange={(e) => setQuery(view, e.target.value)}
              onKeyDown={(e) => { if (pickerKeys(view, host, e.nativeEvent)) e.preventDefault(); }} // the screen's own Escape must not also act
            />
          </div>
        )}
        {making && <p className="picker-none" aria-hidden="true">{none}</p>}
        <div ref={list} role="listbox" tabIndex={-1} id={listId} aria-label={t('picker.label')}>
          {rows.map((row, i) => {
            const { Icon, title, folder } = look(row, name);
            return (
              <div key={i} id={`${listId}-${i}`} role="option" aria-selected={i === active} className="picker-option" onClick={() => choose(view, host, row)}>
                <Icon />{title}{folder && <span className="picker-folder">{folder}</span>}
              </div>
            );
          })}
        </div>
        {!making && rows.length > 0 && <p className="picker-keys">{t('picker.keys').split(' · ').map((key) => <span key={key}>{key}</span>)}</p>}
      </div>
    </>
  );
}
