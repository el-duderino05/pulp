// SPDX-License-Identifier: MPL-2.0
import type { Editor } from '@tiptap/core';
import { useEffect, useId, useLayoutEffect, useReducer, useRef } from 'react';
import { ArrowSquareOutIcon, GlobeIcon, LinkBreakIcon, PencilIcon, SidebarIcon, WarningIcon } from '../components/Icons';
import { itemLook } from '../components/itemLook';
import { t } from '../i18n/en';
import { itemIdOf } from '../markdown';
import { placeBy } from './FormatBar';
import { openBox } from './linkPicker';
import { cardOf, closeCard, follow, unlink, type LinkHost } from './links';

/** What a link points to, and everything the writer can do with it. links.ts decides when it is open. */
export default function LinkCard({ editor, host }: { editor: Editor; host: LinkHost }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const box = useRef<HTMLDivElement>(null);
  const about = useId();
  const { view } = editor;
  const card = cardOf(editor.state);

  useEffect(() => {
    // A click elsewhere, or the focus moving on. Losing it to another window (no `relatedTarget`) closes nothing.
    const leave = (to: EventTarget | null) => {
      if (to instanceof Node && !box.current?.contains(to) && !editor.view.dom.contains(to)) closeCard(editor.view);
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

  useLayoutEffect(() => { if (card) placeBy(box.current, view, card.from, card.to, true); });
  useEffect(() => { if (card?.focus) box.current?.querySelector('button')?.focus({ preventScroll: true }); }, [card]);

  if (!card) return null;
  const id = itemIdOf(card.href);
  const item = id === null ? null : host.find(id);
  const { Icon, word } = itemLook(item?.itemType, item?.profileKind);
  const kind = word || t('project.newDocument');
  const phone = typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 480px)').matches; // nothing fits beside
  const back = () => { closeCard(view); view.focus(); };

  return (
    <div
      ref={box}
      className="link-card"
      role="dialog"
      aria-label={t('link.card')}
      aria-describedby={about}
      onMouseDown={(e) => e.preventDefault()} // the text keeps its cursor
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault(); // handled here: the screen's own Escape must not also act
        back();
      }}
    >
      <div id={about}>
        {id === null ? (
          <>
            <p className="link-card-title"><GlobeIcon />{t('link.webPage')}</p>
            <p className="link-card-note">{card.href}</p>
          </>
        ) : item ? (
          <>
            <p className="link-card-title"><Icon />{item.title}</p>
            <p className="link-card-note">{item.folder ? t('link.inFolder', { word: kind, folder: item.folder }) : kind}</p>
          </>
        ) : (
          <>
            <p className="link-card-title link-card-broken"><WarningIcon />{t('link.broken')}</p>
            <p className="link-card-note">{t('link.brokenWhy')}</p>
          </>
        )}
      </div>
      <div className="link-card-actions">
        {(id === null || item) && (
          <button type="button" className="btn" onClick={() => { back(); follow(card, host); }}>
            {id === null ? <><ArrowSquareOutIcon />{t('link.openWeb')}</> : <><SidebarIcon />{t(phone ? 'link.show' : 'link.showBeside')}</>}
          </button>
        )}
        <button type="button" className="btn" onClick={() => { closeCard(view); openBox(view, card); }}>
          <PencilIcon />{t('link.change')}
        </button>
        <button type="button" className="btn" onClick={() => { unlink(view, card); view.focus(); }}>
          <LinkBreakIcon />{t('link.unlink')}
        </button>
      </div>
    </div>
  );
}
