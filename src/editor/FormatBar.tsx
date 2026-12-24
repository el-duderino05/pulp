// SPDX-License-Identifier: MPL-2.0
import type { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import type { ItemType } from '../app/core';
import { BoldIcon, HeadingIcon, ItalicIcon, ListIcon, OrderedListIcon, StrikeIcon, TaskListIcon, UnderlineIcon } from '../components/Icons';
import { t } from '../i18n/en';

export type FormatAction = 'bold' | 'italic' | 'underline' | 'strike' | 'heading' | 'bulletList' | 'orderedList' | 'taskList';

export const FORMAT_SETS: Record<ItemType, FormatAction[]> = {
  document: ['bold', 'italic', 'underline', 'strike', 'heading', 'bulletList', 'orderedList'],
  note: ['bold', 'italic', 'strike', 'heading', 'bulletList', 'orderedList', 'taskList'],
  profile: ['bold', 'italic', 'bulletList', 'orderedList'],
};

type Action = { Icon: typeof BoldIcon; keys: string; mark?: boolean; run: (e: Editor) => void };
const ACTIONS: Record<FormatAction, Action> = {
  bold: { Icon: BoldIcon, keys: 'Ctrl+B', mark: true, run: (e) => e.commands.toggleBold() },
  italic: { Icon: ItalicIcon, keys: 'Ctrl+I', mark: true, run: (e) => e.commands.toggleItalic() },
  underline: { Icon: UnderlineIcon, keys: 'Ctrl+U', mark: true, run: (e) => e.commands.toggleUnderline() },
  strike: { Icon: StrikeIcon, keys: 'Ctrl+Shift+X', mark: true, run: (e) => e.commands.toggleStrike() },
  heading: { Icon: HeadingIcon, keys: 'Ctrl+2', run: (e) => e.commands.toggleHeading({ level: 2 }) },
  bulletList: { Icon: ListIcon, keys: 'Ctrl+Shift+8', run: (e) => e.commands.toggleBulletList() },
  orderedList: { Icon: OrderedListIcon, keys: 'Ctrl+Shift+7', run: (e) => e.commands.toggleOrderedList() },
  taskList: { Icon: TaskListIcon, keys: 'Ctrl+Shift+9', run: (e) => e.commands.toggleTaskList() },
};

type Point = { top: number; left: number; bottom: number };

/**
 * The bar's position inside the sheet: 8px above the selection's first line, or below its last line
 * when there is no room above. `minTop` is how much of the sheet is scrolled out of view.
 */
export function place(
  start: Point,
  end: Point,
  sheet: { top: number; left: number; width: number },
  bar: { width: number; height: number },
  minTop: number,
): { top: number; left: number } {
  const fits = start.top - sheet.top - bar.height >= minTop;
  return {
    top: fits ? Math.max(minTop, start.top - sheet.top - bar.height - 8) : end.bottom - sheet.top + 8,
    left: Math.max(0, Math.min(start.left - sheet.left, sheet.width - bar.width)),
  };
}

export default function FormatBar({ editor, itemType }: { editor: Editor; itemType: ItemType }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const bar = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0); // the one button in the tab order
  const selecting = useRef(false); // the mouse is down in the text: a bar under the pointer would cut a drag short

  const { selection, doc } = editor.state;
  const show =
    editor.isEditable &&
    !selecting.current &&
    !(selection instanceof NodeSelection) &&
    doc.textBetween(selection.from, selection.to) !== '' &&
    (editor.view.hasFocus() || !!bar.current?.contains(document.activeElement));

  useEffect(() => {
    const dom = editor.view.dom;
    const events = ['transaction', 'focus', 'blur', 'update'] as const;
    events.forEach((name) => editor.on(name, redraw));
    window.addEventListener('resize', redraw);
    window.addEventListener('scroll', redraw, true);
    // Not in editorProps: Editor replaces those when the title changes.
    const toBar = (e: globalThis.KeyboardEvent) => {
      const first = e.altKey && e.key === 'F10' ? bar.current?.querySelector('button') : null;
      if (!first) return;
      e.preventDefault();
      setCurrent(0);
      first.focus();
    };
    dom.addEventListener('keydown', toBar);
    const down = (e: MouseEvent) => { if (e.button === 0) { selecting.current = true; redraw(); } };
    const up = () => { if (selecting.current) { selecting.current = false; redraw(); } };
    dom.addEventListener('mousedown', down);
    window.addEventListener('mouseup', up);
    window.addEventListener('dragend', up);
    return () => {
      events.forEach((name) => editor.off(name, redraw));
      window.removeEventListener('resize', redraw);
      window.removeEventListener('scroll', redraw, true);
      dom.removeEventListener('keydown', toBar);
      dom.removeEventListener('mousedown', down);
      window.removeEventListener('mouseup', up);
      window.removeEventListener('dragend', up);
    };
  }, [editor]);

  useLayoutEffect(() => {
    const el = bar.current;
    const sheet = el?.parentElement;
    if (!el || !sheet) return;
    const box = sheet.getBoundingClientRect();
    const hidden = Math.max(0, (sheet.parentElement?.getBoundingClientRect().top ?? box.top) - box.top);
    const { top, left } = place(
      editor.view.coordsAtPos(selection.from),
      editor.view.coordsAtPos(selection.to, -1),
      box,
      { width: el.offsetWidth, height: el.offsetHeight },
      hidden,
    );
    el.style.top = `${top}px`;
    el.style.left = `${left}px`;
  });

  if (!show) return null;
  const actions = FORMAT_SETS[itemType];

  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      const next = (current + step + actions.length) % actions.length;
      setCurrent(next);
      bar.current?.querySelectorAll('button')[next]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault(); // handled here: the screen's own Escape must not also act
      editor.view.focus();
    }
  };

  return (
    <div
      ref={bar}
      className="fbar"
      role="toolbar"
      aria-label={t('format.toolbar')}
      onMouseDown={(e) => e.preventDefault()} // a click must not take the selection away
      onKeyDown={onKeyDown}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) redraw(); }}
    >
      {actions.map((name, i) => {
        const { Icon, keys, mark, run } = ACTIONS[name];
        const label = t(`format.${name}`);
        return (
          <button
            key={name}
            type="button"
            className="btn-icon"
            aria-label={label}
            title={`${label} (${keys})`}
            aria-pressed={mark ? editor.isActive(name) : undefined}
            tabIndex={i === current ? 0 : -1}
            onFocus={() => setCurrent(i)}
            onClick={() => { if (editor.isEditable) run(editor); }}
          >
            <Icon />
          </button>
        );
      })}
    </div>
  );
}
