// SPDX-License-Identifier: MPL-2.0
import { useState } from 'react';
import type { SnapshotRow } from '../app/core';
import { formatWhen } from '../app/format';
import { t } from '../i18n/en';

const onEscape = (fn: () => void) => (e: React.KeyboardEvent) => { if (e.key === 'Escape') fn(); };

export function NameSnapshotDialog({ onSave, onCancel }: { onSave: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const trimmed = name.trim();
  return (
    <div className="scrim" onKeyDown={onEscape(onCancel)}>
      <form
        role="dialog" aria-modal="true" aria-labelledby="snapshot-name-label" className="card dialog"
        onSubmit={(e) => { e.preventDefault(); if (trimmed) onSave(trimmed); }}
      >
        <h2 id="snapshot-name-label">{t('snapshot.nameLabel')}</h2>
        <input
          type="text" autoFocus className="field" aria-labelledby="snapshot-name-label"
          placeholder={t('snapshot.namePlaceholder')} value={name} onChange={(e) => setName(e.target.value)}
        />
        <div className="actions">
          <button type="button" className="btn" onClick={onCancel}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={!trimmed}>{t('snapshot.confirm')}</button>
        </div>
      </form>
    </div>
  );
}

const KIND = { timer: 'snapshot.timer', close: 'snapshot.close', operation: 'snapshot.operation' } as const;

// Rows arrive newest first, as the core returns them.
export function SnapshotList({ rows, onRestore, onClose }: {
  rows: SnapshotRow[]; onRestore: (id: string) => void; onClose: () => void;
}) {
  return (
    <div className="scrim" onKeyDown={onEscape(onClose)}>
      <div role="dialog" aria-modal="true" aria-labelledby="snapshot-list-title" className="card dialog">
        <h2 id="snapshot-list-title">{t('snapshot.list')}</h2>
        {rows.length === 0 ? <p>{t('snapshot.empty')}</p> : (
          <ul className="snapshot-list">
            {rows.map((r, i) => (
              <li key={r.id}>
                <span className="snapshot-when">{formatWhen(r.takenAt)}</span>
                <span className="snapshot-kind">{r.reason === 'named' ? r.name : t(KIND[r.reason])}</span>
                <button type="button" className="btn" autoFocus={i === 0} onClick={() => onRestore(r.id)}>{t('snapshot.restore')}</button>
              </li>
            ))}
          </ul>
        )}
        <div className="actions">
          <button type="button" className="btn" autoFocus={rows.length === 0} onClick={onClose}>{t('common.close')}</button>
        </div>
      </div>
    </div>
  );
}
