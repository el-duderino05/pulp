// SPDX-License-Identifier: MPL-2.0
import { forwardRef, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { saveProfileFacts, type ProfileFacts as Facts, type ProfileField, type ProfileNames } from '../app/core';
import { endsAccent } from '../app/platform';
import { GripIcon, PlusIcon, XIcon } from '../components/Icons';
import { t } from '../i18n/en';
import { Autosaver, type SaveState } from './autosave';
import { titleFromNames } from './profileTitle';

export type FactsHandle = {
  flush(): Promise<boolean>;
  dirty(): boolean;
  commitDraft(): void; // a name typed into the add box but not entered
};

type Props = {
  project: string;
  id: string;
  kind?: string;
  facts: Facts;
  // Resolves false when the title was left behind (the rename failed, or the writer is typing one).
  onNames: (before: ProfileNames | null, after: ProfileNames | null) => void | Promise<boolean>;
  onRemoved: (undo: () => void) => void;
  onState: (s: SaveState, error?: unknown) => void;
  onEdited: () => void;
  focusFirstName?: boolean;
  locked?: boolean;
};

type Row = ProfileField & { key: number };
type Data = { names: ProfileNames | null; rows: Row[] };

const PARTS = [['first', 'profile.first'], ['surname', 'profile.surname'], ['full', 'profile.full']] as const;
// Only read-only facts can hold line breaks. A lone \r may not show at all, which would join two words.
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ');
const blank = (f: ProfileField) => !f.label.trim() && !f.value.trim();

// What the core is sent. It drops wholly blank rows too, so adding or removing one is not an edit.
const payload = (d: Data) => JSON.stringify({ names: d.names, fields: d.rows.filter((r) => !blank(r)).map(({ label, value }) => ({ label, value })) });

/** Names and fields to read, not to change. */
export function FactsList({ names, fields }: Pick<Facts, 'names' | 'fields'>) {
  const shown = PARTS.flatMap(([part, key]) => (names?.[part] ? [{ label: t(key), value: oneLine(names[part]) }] : []));
  if (!shown.length && !names?.other.length && !fields.length) return null; // an empty list says nothing
  return (
    <dl className="facts">
      {shown.map((r) => (
        <div key={r.label} className="facts-row">
          <dt className="facts-label">{r.label}</dt>
          <dd className="facts-value">{r.value}</dd>
        </div>
      ))}
      {!!names?.other.length && (
        <div className="facts-row">
          <dt className="facts-label">{t('profile.other')}</dt>
          <dd className="facts-value">{names.other.map((o, i) => <span key={i} className="name-tag">{oneLine(o)}</span>)}</dd>
        </div>
      )}
      {fields.map((f, i) => (
        <div key={i} className="facts-row">
          <dt className="facts-label">{oneLine(f.label)}</dt>
          <dd className="facts-value">{oneLine(f.value)}</dd>
        </div>
      ))}
    </dl>
  );
}

const ProfileFacts = forwardRef<FactsHandle, Props>(function ProfileFacts(props, ref) {
  const { project, id, focusFirstName, locked } = props;
  // Read once, editable and all: what is on screen is newer than any later copy, and a restore remounts.
  const [facts] = useState(props.facts);
  const character = props.kind === 'character';
  const cb = useRef(props);
  cb.current = props;
  const uid = useId();
  const nextKey = useRef(facts.fields.length);
  const [data, setData] = useState<Data>(() => ({
    // Only characters send names; for the rest, null leaves whatever the file has.
    names: character ? facts.names ?? { first: null, surname: null, full: null, other: [] } : null,
    rows: facts.fields.map((f, key) => ({ ...f, key })),
  }));
  const latest = useRef(data);
  const saver = useRef<Autosaver | null>(null);
  const saved = useRef(JSON.stringify(data.names));
  // The names the title was last derived from. Clearing them all leaves it, so retyping still follows.
  const titled = useRef(data.names);
  const followed = useRef(data.names); // the last of those the title did take
  const [draft, setDraft] = useState('');
  const draftRef = useRef('');
  const root = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);
  const dragged = useRef<number | null>(null);

  useEffect(() => {
    if (!facts.editable) return;
    const s = new Autosaver({
      serialize: () => payload(latest.current),
      save: async (json) => {
        const { names, fields } = JSON.parse(json) as { names: ProfileNames | null; fields: ProfileField[] };
        await saveProfileFacts(project, id, names, fields);
        if (!names || JSON.stringify(names) === saved.current) return;
        saved.current = JSON.stringify(names);
        const before = titled.current;
        const next = titleFromNames(names) ? names : before;
        titled.current = next;
        // Not awaited: the facts are saved whatever becomes of the title.
        void Promise.resolve(cb.current.onNames(before, names)).then((took) => {
          if (took !== false) followed.current = next;
          else if (titled.current === next) titled.current = followed.current; // so the next names edit tries again
        });
      },
      onState: (st, e) => cb.current.onState(st, e),
    });
    saver.current = s;
    return () => { s.dispose(); saver.current = null; };
  }, [project, id, facts.editable]);

  useLayoutEffect(() => {
    if (!focusNext.current) return;
    root.current?.querySelector<HTMLElement>(focusNext.current)?.focus();
    focusNext.current = null;
  });

  const update = (change: (d: Data) => Data) => {
    if (cb.current.locked) return;
    const before = latest.current;
    const after = change(before);
    latest.current = after;
    setData(after);
    if (payload(after) === payload(before)) return;
    saver.current?.edited();
    cb.current.onEdited();
  };
  const rows = (change: (r: Row[]) => Row[]) => update((d) => ({ ...d, rows: change(d.rows) }));
  const names = (change: (n: ProfileNames) => Partial<ProfileNames>) => update((d) => (d.names ? { ...d, names: { ...d.names, ...change(d.names) } } : d));

  const typeDraft = (v: string) => { draftRef.current = v; setDraft(v); };
  const commitDraft = () => {
    const name = draftRef.current;
    if (!name.trim() || cb.current.locked) return;
    typeDraft('');
    names((n) => ({ other: [...n.other, name] }));
  };

  useImperativeHandle(ref, () => ({
    flush: async () => (await saver.current?.flush()) ?? true,
    dirty: () => saver.current?.dirty ?? false,
    commitDraft,
  }));

  const at = (key: number, part: string) => `[data-key="${key}"][data-part="${part}"]`;
  const move = (key: number, to: number) => rows((r) => {
    const from = r.findIndex((x) => x.key === key);
    if (from < 0 || to < 0 || to >= r.length || from === to) return r;
    const next = [...r];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  });
  const addRow = () => {
    if (locked) return;
    const key = nextKey.current++;
    focusNext.current = at(key, 'label');
    rows((r) => [...r, { key, label: '', value: '' }]);
  };
  const removeRow = (row: Row, undoable: boolean) => {
    if (locked) return;
    const index = latest.current.rows.findIndex((x) => x.key === row.key);
    const next = latest.current.rows[index + 1];
    focusNext.current = undoable && next ? at(next.key, 'remove') : '.add-field';
    rows((r) => r.filter((x) => x.key !== row.key));
    if (undoable) cb.current.onRemoved(() => rows((r) => (r.some((x) => x.key === row.key) ? r : [...r.slice(0, index), row, ...r.slice(index)])));
  };

  const rowKey = (e: KeyboardEvent<HTMLDivElement>, row: Row, index: number) => {
    if (endsAccent(e.nativeEvent) || locked) return;
    const part = (e.target as HTMLElement).dataset.part ?? 'label';
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      e.stopPropagation();
      focusNext.current = at(row.key, part); // moving a row's nodes can drop the focus
      move(row.key, index + (e.key === 'ArrowUp' ? -1 : 1));
    } else if (e.key === 'Enter' && part === 'label') {
      e.preventDefault();
      root.current?.querySelector<HTMLElement>(at(row.key, 'value'))?.focus();
    } else if (e.key === 'Escape' && (part === 'label' || part === 'value') && blank(row)) {
      e.preventDefault();
      removeRow(row, false);
    }
  };

  const dragOver = (e: DragEvent) => { if (dragged.current !== null) e.preventDefault(); }; // text dragged in keeps its own drop
  const drop = (e: DragEvent, index: number) => {
    if (dragged.current === null) return;
    e.preventDefault();
    move(dragged.current, index);
    dragged.current = null;
  };

  if (!facts.editable) {
    return (
      <div className="profile-facts">
        <p className="note">{t('profile.factsReadOnly')}</p>
        <FactsList names={data.names} fields={data.rows} />
      </div>
    );
  }

  return (
    <div className="profile-facts" ref={root}>
      {data.names && (
        <div className="facts" role="group" aria-labelledby={`${uid}names`}>
          <span className="facts-group" id={`${uid}names`}>{t('profile.names')}</span>
          {PARTS.map(([part, key]) => (
            <div key={part} className="facts-row">
              <label className="facts-label" htmlFor={uid + part}>{t(key)}</label>
              <span className="facts-value">
                <input
                  id={uid + part} className="facts-input" value={data.names![part] ?? ''} readOnly={locked}
                  autoFocus={part === 'first' && focusFirstName}
                  onChange={(e) => { const v = e.target.value; names(() => ({ [part]: v })); }}
                />
              </span>
            </div>
          ))}
          <div className="facts-row">
            <label className="facts-label" htmlFor={`${uid}other`}>{t('profile.other')}</label>
            <span className="facts-value facts-tags">
              {data.names.other.map((name, i) => (
                <span key={i} className="name-tag">
                  {name}
                  <button
                    type="button" className="btn-icon" disabled={locked} aria-label={t('profile.removeName', { name })}
                    onClick={() => { focusNext.current = `[id="${uid}other"]`; names((n) => ({ other: n.other.filter((_, j) => j !== i) })); }}
                  ><XIcon size={14} /></button>
                </span>
              ))}
              <input
                id={`${uid}other`} className="facts-input" value={draft} readOnly={locked} placeholder={t('profile.addName')}
                onChange={(e) => typeDraft(e.target.value)}
                onBlur={commitDraft}
                onKeyDown={(e) => {
                  if (endsAccent(e.nativeEvent)) return;
                  if (e.key === 'Enter') { e.preventDefault(); commitDraft(); }
                  else if (e.key === 'Backspace' && !draft) { e.preventDefault(); names((n) => ({ other: n.other.slice(0, -1) })); }
                }}
              />
            </span>
          </div>
        </div>
      )}
      <div className="facts" role="group" aria-labelledby={`${uid}details`}>
        <span className="facts-group" id={`${uid}details`}>{t('profile.details')}</span>
        {data.rows.map((row, i) => {
          const label = row.label || t('profile.fieldLabel');
          return (
            <div key={row.key} className="facts-row" onKeyDown={(e) => rowKey(e, row, i)} onDragOver={dragOver} onDrop={(e) => drop(e, i)}>
              <span className="facts-label">
                <button
                  type="button" className="btn-icon facts-grip" draggable={!locked} disabled={locked}
                  data-key={row.key} data-part="grip" aria-label={t('profile.dragField', { label })} title={t('profile.dragField', { label })}
                  onDragStart={(e) => { dragged.current = row.key; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-pulp-field', label); /* not text: a missed drop must type nothing */ }}
                  onDragEnd={() => { dragged.current = null; }}
                ><GripIcon /></button>
                <input
                  className="facts-input" aria-label={t('profile.fieldLabel')} value={row.label} readOnly={locked}
                  data-key={row.key} data-part="label"
                  onChange={(e) => { const v = e.target.value; rows((r) => r.map((x) => (x.key === row.key ? { ...x, label: v } : x))); }}
                />
              </span>
              <span className="facts-value">
                <input
                  className="facts-input" aria-label={row.label || t('profile.fieldValue')} value={row.value} readOnly={locked}
                  data-key={row.key} data-part="value"
                  onChange={(e) => { const v = e.target.value; rows((r) => r.map((x) => (x.key === row.key ? { ...x, value: v } : x))); }}
                />
                <button
                  type="button" className="btn-icon" disabled={locked} data-key={row.key} data-part="remove"
                  aria-label={t('profile.removeField', { label })} title={t('profile.removeField', { label })}
                  onClick={() => removeRow(row, true)}
                ><XIcon /></button>
              </span>
            </div>
          );
        })}
      </div>
      <button type="button" className="back add-field" disabled={locked} onClick={addRow}><PlusIcon />{t('profile.addField')}</button>
    </div>
  );
});

export default ProfileFacts;
