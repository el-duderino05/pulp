// SPDX-License-Identifier: MPL-2.0
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { holdShortcuts, type Command } from '../app/commands';
import type { Entry, Place } from '../app/core';
import { fuzzyMatch } from '../app/fuzzy';
import { dialogKeys } from '../components/dialogKeys';
import { AnyHeadingIcon, CommandIcon, SearchIcon } from '../components/Icons';
import { itemLook } from '../components/itemLook';
import type { LinkChoice } from '../editor/links';
import { t } from '../i18n/en';
import { marked } from './SidePanel';

type Props = {
  commands: (Command & { on?: string })[]; // those that could run when the box opened; `on`: the item one would act on
  items: Map<string, LinkChoice>;
  entries: Map<string, Entry>;
  recent: string[];
  openId: string | null;
  load: () => Promise<unknown>; // brings headings and recent items up to date
  onPick: (id: string, place: Place | null) => void;
  onCommand: (id: string) => void;
  onClose: () => void;
};

type Row = { key: string; Icon: ComponentType; kind?: string; title: string; on?: string; side?: string; choose: () => void };

const MAX_ROWS = 20;
const MAX_HEADING = 200; // matching a very long one takes too long

/** The Enter that chose is often still down when the text has the focus again: its repeats are nobody's. */
function holdEnter() {
  const repeat = (e: KeyboardEvent) => { if (e.key === 'Enter' && e.repeat) { e.preventDefault(); e.stopPropagation(); } };
  const up = (e: Event) => {
    if (e instanceof KeyboardEvent && e.key !== 'Enter') return;
    window.removeEventListener('keydown', repeat, true);
    window.removeEventListener('keyup', up, true);
    window.removeEventListener('blur', up);
  };
  window.addEventListener('keydown', repeat, true);
  window.addEventListener('keyup', up, true);
  window.addEventListener('blur', up); // the key is let go of elsewhere
}

/** Those of `list` that fit the query, best first; equal ones keep their order. */
const fitting = <T,>(list: T[], query: string, name: (one: T) => string) =>
  list.flatMap((one) => { const found = fuzzyMatch(query, name(one)); return found ? [{ one, score: found.score }] : []; })
    .sort((a, b) => b.score - a.score)
    .map(({ one }) => one);

/** Ctrl+O: go to a title or a heading, or with `>` run a command. */
export default function QuickSwitcher({ commands, items, entries, recent, openId, load, onPick, onCommand, onClose }: Props) {
  const [value, setValue] = useState('');
  const [lit, setLit] = useState<string | null>(null); // the highlighted row, by what it is: the rows can change under it
  const [loaded, setLoaded] = useState(false);
  const [said, setSaid] = useState(''); // empty at first, or a screen reader would miss the first message
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  useLayoutEffect(() => holdShortcuts(), []);
  // Something behind may take the focus late (an item that finishes opening): typing must not land there.
  useLayoutEffect(() => {
    const back = (e: FocusEvent) => { if (e.target !== input.current) input.current?.focus(); };
    document.addEventListener('focusin', back);
    return () => document.removeEventListener('focusin', back); // gone before the focus is given back
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load().finally(() => setLoaded(true)); }, []);

  const typed = value.trimStart();
  const commanding = typed.startsWith('>');
  const query = (commanding ? typed.slice(1) : typed).trim();
  const recently = !commanding && !query;

  const itemRow = (item: LinkChoice): Row => {
    const { Icon, word } = itemLook(item.itemType, item.profileKind);
    return { key: item.id, Icon, kind: word, title: item.title || t('project.untitled'), side: item.folder, choose: () => onPick(item.id, null) };
  };
  const found = (): Row[] => {
    if (commanding) {
      const named = commands.map((c) => ({ c, name: t(c.label) })).sort((a, b) => a.name.localeCompare(b.name));
      return fitting(named, query, (n) => n.name).map(({ c, name }) => ({ key: c.id, Icon: CommandIcon, title: name, on: c.on, side: c.shortcut, choose: () => onCommand(c.id) }));
    }
    if (!query) return recent.flatMap((id) => (id === openId ? [] : items.get(id) ?? [])).slice(0, MAX_ROWS).map(itemRow);
    const all = [...items.values()];
    const headings = all.flatMap((item) => (entries.get(item.id)?.headings ?? [])
      .filter((place) => place.block.trim())
      // By code point, so that no letter is cut in half; the first cut only keeps the work small.
      .map((place) => ({ item, place, text: Array.from(place.block.slice(0, 2 * MAX_HEADING)).slice(0, MAX_HEADING).join('') })));
    return [
      ...fitting(all, query, (item) => item.title || t('project.untitled')).map(itemRow),
      ...fitting(headings, query, (h) => h.text).map(({ item, place, text }): Row => ({
        key: `${item.id} ${place.nth} ${place.block}`, Icon: AnyHeadingIcon, kind: t('switcher.heading'), title: text,
        side: t('switcher.headingIn', { title: item.title || t('project.untitled') }), choose: () => onPick(item.id, place),
      })),
    ].slice(0, MAX_ROWS);
  };
  const rows = found();
  const at = Math.max(0, rows.findIndex((row) => row.key === lit)); // gone: the first
  const litKey = rows[at]?.key ?? null;
  useLayoutEffect(() => { if (lit !== litKey) setLit(litKey); });
  const rowId = (i: number) => `${listId}-${i}`;

  const none = commanding ? t('switcher.noCommand', { query }) : query ? t('search.none', { query }) : loaded ? t('switcher.noRecent') : '';
  const count = rows.length === 0 ? none : rows.length === 1 ? t('list.one') : t('list.count', { n: rows.length });
  useEffect(() => setSaid(count), [count]);
  // Optional: jsdom has no layout, so no scrollIntoView.
  useLayoutEffect(() => { list.current?.children[at]?.scrollIntoView?.({ block: 'nearest' }); }, [at, value]);

  const escape = dialogKeys(onClose);
  const keys = (e: React.KeyboardEvent<HTMLElement>) => {
    // Enter or Escape that ends an accent does that and nothing more, here or below. 229: WebKit's last key of one.
    if (e.nativeEvent.isComposing || e.keyCode === 229) { e.stopPropagation(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (rows.length) setLit(rows[(at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length].key);
    } else if (e.key === 'Enter') {
      e.preventDefault(); // before the focus goes back, or the text gets a new line
      if (e.repeat || !rows[at]) return;
      holdEnter();
      rows[at].choose();
    } else escape(e);
  };

  return (
    <div className="qs-scrim" onKeyDown={keys} onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); onClose(); } }}>
      <div
        role="dialog" aria-modal="true" aria-label={t('switcher.label')} className="picker qsw"
        onMouseDown={(e) => { if ((e.target as Element).tagName !== 'INPUT') e.preventDefault(); }} // the box keeps the focus
      >
        <p className="sr-only" aria-live="polite" aria-atomic="true">{said}</p>
        <div className="picker-field">
          <SearchIcon />
          <input
            ref={input} autoFocus type="text" role="combobox" aria-label={t('switcher.label')} placeholder={t('switcher.label')} aria-autocomplete="list"
            aria-expanded={rows.length > 0} aria-controls={listId} aria-activedescendant={rows.length ? rowId(at) : undefined}
            autoComplete="off" spellCheck={false} maxLength={100} value={value}
            onChange={(e) => { setValue(e.target.value); setLit(null); }}
          />
        </div>
        {recently && rows.length > 0 && <p className="qs-label" aria-hidden="true">{t('switcher.recent')}</p>}
        {rows.length === 0 && none && <p className="qs-none" aria-hidden="true">{none}</p>}
        <div ref={list} role="listbox" tabIndex={-1} id={listId} aria-label={recently ? t('switcher.recent') : t('switcher.label')}>
          {rows.map(({ key, Icon, kind, title, on, side, choose }, i) => (
            <div key={key} id={rowId(i)} role="option" aria-selected={i === at} className="picker-option" onClick={choose}>
              <Icon />
              {kind && <span className="sr-only">{kind}</span>}
              <span className={on ? 'picker-title qs-on' : 'picker-title'}>
                <span>{marked(title, fuzzyMatch(query, title)?.marks ?? [])}</span>
                {on && <> <span className="qs-row">· {on}</span></>}
              </span>
              {side && <span className="picker-folder">{side}</span>}
            </div>
          ))}
        </div>
        <p className="picker-keys">{t('switcher.keys').split(' · ').map((hint) => <span key={hint}>{hint}</span>)}</p>
      </div>
    </div>
  );
}
