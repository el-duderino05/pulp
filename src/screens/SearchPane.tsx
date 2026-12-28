// SPDX-License-Identifier: MPL-2.0
import { endsAccent } from '../app/platform';
import { useEffect, useMemo, useRef, useState } from 'react';
import { searchItem, searchProject, type Hit, type ItemType, type Place } from '../app/core';
import { friendlyMessage } from '../app/errors';
import { SearchIcon, WarningIcon, XIcon } from '../components/Icons';
import { itemLook } from '../components/itemLook';
import type { LinkChoice } from '../editor/links';
import { t } from '../i18n/en';
import { marked } from './SidePanel';
import { useLoaded } from './useLoaded';

type Props = {
  project: string;
  find: (id: string) => LinkChoice | null;
  current: string | null; // the item highlighted in the project
  beforeSearch: () => Promise<unknown>; // saves the open text, so it is searched too
  onOpen: (id: string, place?: Place | null) => void;
  onClose: () => void;
  onTouch?: () => void; // the box is in use: a choice still loading no longer gets the focus
};

const FILTERS = [['all', 'search.all'], ['document', 'search.documents'], ['profile', 'search.profiles'], ['note', 'search.notes']] as const;
const load = (project: string, query: string) => (query ? searchProject(project, query) : Promise.resolve([]));

/** Search of the whole project, in the tree's place. */
export default function SearchPane({ project, find, current, beforeSearch, onOpen, onClose, onTouch }: Props) {
  const [value, setValue] = useState('');
  const [sent, setSent] = useState({ q: '', n: 0 });
  const [filter, setFilter] = useState<'all' | ItemType>('all');
  // Every hit of an item asked for, by search and item; null when it no longer matched.
  const [all, setAll] = useState<Record<string, Hit[] | null>>({});
  const [failed, setFailed] = useState<{ n: number; error: string } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef(0);
  const asked = useRef({ q: '', n: 0 }); // ahead of `sent` while the text is being saved
  const reveal = useRef<string | null>(null);

  useEffect(() => { input.current?.focus(); return () => clearTimeout(timer.current); }, []);

  const run = async (words: string, again = false) => {
    clearTimeout(timer.current);
    const q = words.trim();
    if (!again && q === asked.current.q) return;
    const n = asked.current.n + 1;
    asked.current = { q, n };
    if (q) await beforeSearch().catch(() => {}); // a failed save shows its own banner; search what was saved
    if (n === asked.current.n) setSent({ q, n });
  };
  const change = (words: string) => {
    setValue(words);
    clearTimeout(timer.current);
    if (!words.trim()) void run(words);
    else timer.current = window.setTimeout(() => void run(words), 200);
  };

  const got = useLoaded(load, project, sent.q, sent.n);
  // The marks are places in the title as it was when the answer came.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const titles = useMemo(() => new Map(got?.data?.map(({ id }) => [id, find(id)?.title])), [got?.data]);
  // An item trashed since the answer is left out.
  const items = sent.q ? got?.data?.flatMap((found) => { const item = find(found.id); return item ? [{ ...found, item }] : []; }) : undefined;
  const shown = items?.filter(({ item }) => filter === 'all' || (item.itemType ?? 'document') === filter);
  const error = (sent.q && got?.error) || (failed?.n === sent.n && failed.error) || null;

  const showAll = async (id: string, key: string, from: number) => {
    try {
      const found = await searchItem(project, sent.q, id);
      reveal.current = `${key}:${found ? from : 'title'}`;
      setAll((a) => ({ ...a, [key]: found?.hits ?? null }));
      setFailed(null);
    } catch (e) {
      setFailed({ n: sent.n, error: friendlyMessage(e) });
    }
  };
  // The button that had the focus is gone with its click.
  useEffect(() => {
    const hit = reveal.current;
    reveal.current = null;
    if (!hit || document.activeElement !== document.body) return;
    const at = (name: string) => root.current?.querySelector<HTMLElement>(`[data-hit="${name}"]`);
    (at(hit) ?? at(hit.replace(/[^:]+$/, 'title')))?.focus(); // fewer sentences than before: the title
  }, [all]);

  const keys = (e: React.KeyboardEvent) => {
    if (endsAccent(e.nativeEvent)) return;
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
    if (e.key === 'Enter' && e.target === input.current) { e.preventDefault(); void run(value, true); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const buttons = [...(root.current?.querySelectorAll<HTMLElement>('.hits button') ?? [])];
    const at = buttons.indexOf(e.target as HTMLElement);
    if (at < 0 && !(e.target === input.current && e.key === 'ArrowDown')) return;
    e.preventDefault();
    const next = e.key === 'ArrowDown' ? buttons[at + 1] : at === 0 ? input.current : buttons[at - 1];
    next?.focus();
  };

  return (
    <div ref={root} className="search-pane panel" onKeyDown={keys}>
      <div className="panel-head">
        <h2>{t('search.label')}</h2>
        <button type="button" className="btn-icon" aria-label={t('search.close')} title={t('search.close')} onClick={onClose}><XIcon /></button>
      </div>
      <div className="search-box">
        <SearchIcon />
        <input ref={input} type="text" aria-label={t('search.label')} value={value} maxLength={200} spellCheck={false} autoComplete="off" onFocus={onTouch} onChange={(e) => { onTouch?.(); change(e.target.value); }} />
      </div>
      <div role="group" aria-label={t('search.filter')} className="search-filters">
        {FILTERS.map(([kind, label]) => (
          <button key={kind} type="button" aria-pressed={filter === kind} onClick={() => setFilter(kind)}>{t(label)}</button>
        ))}
      </div>
      {error && <p role="alert" className="panel-error"><WarningIcon />{error}</p>}
      <div aria-live="polite" aria-atomic="true">
        {shown && shown.length > 0 && <p className="note search-count">{shown.length === 1 ? t('search.foundOne') : t('search.found', { n: shown.length })}</p>}
        {shown?.length === 0 && (
          <div className="panel-empty search-none">
            <svg viewBox="0 0 96 64" aria-hidden="true"><path d="M24 10h30l8 8v36H24z" /><path d="M54 10v8h8M31 26h20M31 33h12" /><circle cx="60" cy="40" r="9" /><path d="M67 47l9 9" /></svg>
            <p>{items?.length ? t('search.noneOfKind', { kind: t(FILTERS.find(([kind]) => kind === filter)![1]), query: sent.q }) : t('search.none', { query: sent.q })}</p>
            <p className="note">{t(items?.length ? 'search.otherKinds' : 'search.noneHow')}</p>
          </div>
        )}
      </div>
      {!!shown?.length && (
        <ul className="hits" aria-label={t('search.results')}>
          {shown.map(({ id, item, titleMarks, hitCount, hits }) => {
            const { Icon, word } = itemLook(item.itemType, item.profileKind);
            const key = `${sent.n}:${id}`;
            const more = key in all ? 0 : hitCount - hits.length;
            return (
              <li key={id} className={id === current ? 'hit on' : 'hit'}>
                <button type="button" className="hit-title" data-hit={`${key}:title`} aria-current={id === current || undefined} onClick={() => onOpen(id)}>
                  <Icon />
                  <b>{marked(item.title, item.title === titles.get(id) ? titleMarks : [])}</b>
                  <span className="sr-only">{word}</span>
                  <span className="hit-folder">{item.folder}</span>
                </button>
                {(all[key] ?? hits).map((hit, i) => (
                  <button key={i} type="button" className="hit-text" data-hit={`${key}:${i}`} onClick={() => onOpen(id, hit.place)}>{marked(hit.text, hit.marks)}</button>
                ))}
                {more > 0 && <button type="button" className="hit-more" aria-label={t('search.moreIn', { n: more, title: item.title })} onClick={() => void showAll(id, key, hits.length)}>{t('search.more', { n: more })}</button>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
