// SPDX-License-Identifier: MPL-2.0
import { useEffect, useRef, type ReactNode } from 'react';
import { linksTo, type ItemType, type Place } from '../app/core';
import { ArrowLeftIcon, WarningIcon, XIcon } from '../components/Icons';
import { itemLook } from '../components/itemLook';
import type { LinkChoice } from '../editor/links';
import { t } from '../i18n/en';
import ItemPreview from './ItemPreview';
import { useLoaded } from './useLoaded';

type Props = {
  project: string;
  itemId: string; // the open item
  itemType?: ItemType;
  preview: string | null; // the item a link was followed to
  version: number; // rises whenever what is on disk may have changed
  find: (id: string) => LinkChoice | null;
  onOpen: (id: string, place: Place | null) => void;
  onPreview: (id: string) => void;
  onBack: () => void;
  onClose: () => void;
  openWeb: (href: string) => void;
};

/** `text` with the words in `marks` marked. */
export function marked(text: string, marks: [number, number][]): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const [from, to] of marks) {
    out.push(text.slice(at, from), <mark key={from}>{text.slice(from, to)}</mark>);
    at = to;
  }
  return [...out, text.slice(at)];
}

const CloseButton = ({ onClose }: { onClose: () => void }) => (
  <button type="button" className="btn-icon" aria-label={t('panel.close')} title={t('panel.close')} onClick={onClose}><XIcon /></button>
);

function LinksHere({ project, itemId, version, find, onOpen, onClose, name }: Pick<Props, 'project' | 'itemId' | 'version' | 'find' | 'onOpen' | 'onClose'> & { name: string }) {
  const got = useLoaded(linksTo, project, itemId, version);
  // An item just trashed may still be in an answer on its way.
  const items = got?.data?.flatMap(({ id, hits }) => { const item = find(id); return item ? [{ item, hits }] : []; });
  return (
    <>
      <div className="panel-head">
        <h2 aria-live="polite" aria-atomic="true">{items?.length ? t('panel.count', { name, n: items.length }) : name}</h2>
        <CloseButton onClose={onClose} />
      </div>
      {got?.error && <p role="alert" className="panel-error"><WarningIcon />{got.error}</p>}
      {items?.length === 0 && (
        <div className="panel-empty">
          <svg viewBox="0 0 96 64" aria-hidden="true"><path d="M20 12h26l8 8v32H20z" /><path d="M46 12v8h8" /><path d="M27 28h18M27 35h20M27 42h12" /><path d="M62 38h10a6 6 0 0 0 0-12h-6M80 26h2a6 6 0 0 1 0 12h-6" strokeDasharray="3 3" /></svg>
          <p>{t('panel.empty')}</p>
          <p className="note">{t('panel.emptyHow')}</p>
        </div>
      )}
      {!!items?.length && (
        <ul className="refs" aria-label={name}>
          {items.map(({ item, hits }) => {
            const { Icon, word } = itemLook(item.itemType, item.profileKind);
            return (
              <li key={item.id}>
                <p className="ref-title"><Icon /><b>{item.title}</b><span>{word || t('project.newDocument')}</span></p>
                {hits.map((hit, i) => (
                  <button key={i} type="button" className="ref-hit" onClick={() => onOpen(item.id, hit.place)}>{marked(hit.text, hit.marks)}</button>
                ))}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** What stands beside the text: what links to the open item, or an item a link was followed to. One at a time. */
export default function SidePanel({ project, itemId, itemType, preview, version, find, onOpen, onPreview, onBack, onClose, openWeb }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const name = t(itemType === 'profile' ? 'panel.mentionedIn' : 'panel.linksHere');
  const shown = preview !== null && find(preview) ? preview : null;
  const gone = preview !== null && shown === null;
  useEffect(() => { if (gone) onBack(); }, [gone, onBack]);

  // What had the focus may have gone with the last view.
  const first = useRef(true);
  useEffect(() => {
    if (!first.current && document.activeElement === document.body) root.current?.focus({ preventScroll: true });
    first.current = false;
  }, [shown]);

  return (
    <div ref={root} tabIndex={-1} className="side-panel panel">
      {shown === null ? (
        <LinksHere project={project} itemId={itemId} version={version} find={find} onOpen={onOpen} onClose={onClose} name={name} />
      ) : (
        <>
          <div className="panel-head">
            <button type="button" className="back" aria-label={t('panel.back', { name })} onClick={onBack}><ArrowLeftIcon />{name}</button>
            <CloseButton onClose={onClose} />
          </div>
          <ItemPreview key={shown} project={project} id={shown} version={version} host={{ find, show: onPreview, openWeb }} onOpen={() => onOpen(shown, null)} />
        </>
      )}
    </div>
  );
}
