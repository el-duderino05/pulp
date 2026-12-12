// SPDX-License-Identifier: MPL-2.0
import { useCallback, useEffect, useState } from 'react';
import {
  deleteLibraryTrashEntry, emptyLibraryTrash, listLibraryTrash, restoreProject, type LibraryTrashEntry,
} from '../app/core';
import { friendlyMessage } from '../app/errors';
import { formatWhen } from '../app/format';
import ErrorBanner from '../components/ErrorBanner';
import { t } from '../i18n/en';
import { isAndroid } from '../app/platform';
import ConfirmDialog from '../components/ConfirmDialog';
import { FolderIcon, TrashIcon } from '../components/Icons';

type Pending = { kind: 'one'; entry: LibraryTrashEntry } | { kind: 'all' };

export default function LibraryTrash({ onBack }: { onBack: () => void }) {
  const [entries, setEntries] = useState<LibraryTrashEntry[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => setEntries(await listLibraryTrash()), []);
  const act = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(friendlyMessage(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void act(refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const confirm = () => {
    const p = pending!;
    setPending(null);
    void act(async () => {
      if (p.kind === 'one') await deleteLibraryTrashEntry(p.entry.entryId);
      else await emptyLibraryTrash();
      await refresh();
    });
  };

  return (
    <div className="page desk">
      <header className="page-head">
        <span className="wordmark">Pulp</span>
      </header>
      <main className="page-body">
        <button type="button" className="back" onClick={onBack}>{t('trash.back')}</button>
        <div className="trash-head">
          <div className="field">
            <h1>{t('trash.title')}</h1>
            <p className="note">{t('trash.intro')}</p>
          </div>
          <button type="button" className="btn btn-destructive" disabled={busy || entries.length === 0} onClick={() => setPending({ kind: 'all' })}>
            <TrashIcon />{t('trash.emptyButton')}
          </button>
        </div>
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
        {entries.length === 0 ? (
          <div className="empty">
            <TrashIcon size={48} />
            <p>{t('trash.empty')}</p>
          </div>
        ) : (
          <ul className="list trash-list">
            {entries.map((e) => (
              <li key={e.entryId}>
                <FolderIcon size={20} />
                <div className="text">
                  <span className="name">{e.name}</span>
                  <span className="meta">{t('trash.deleted', { when: formatWhen(e.deletedAt) })}</span>
                </div>
                <button type="button" className="btn trash-btn" disabled={busy} onClick={() => void act(async () => { await restoreProject(e.entryId); await refresh(); })}>
                  {t('trash.restore')}
                </button>
                <button type="button" className="btn btn-destructive trash-btn" disabled={busy} onClick={() => setPending({ kind: 'one', entry: e })}>
                  <TrashIcon />{t('trash.deleteForever')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </main>
      {pending && (
        <ConfirmDialog
          danger
          title={pending.kind === 'one' ? t('trash.deleteForever') : t('trash.emptyButton')}
          message={pending.kind === 'one' ? t(isAndroid() ? 'trash.confirmDeleteAndroid' : 'trash.confirmDelete', { title: pending.entry.name }) : t(isAndroid() ? 'trash.confirmEmptyAndroid' : 'trash.confirmEmpty', { n: entries.length })}
          confirmLabel={t('common.delete')}
          onConfirm={confirm}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}
