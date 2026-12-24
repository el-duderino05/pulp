// SPDX-License-Identifier: MPL-2.0
import { useEffect, useRef } from 'react';
import { t } from '../i18n/en';

// Inputs that have been typed into have their own Ctrl+Z. Browsers don't say what can be undone, so remember who was.
const typedInto = new WeakSet<EventTarget>();
document.addEventListener('input', (e) => { if (e.target) typedInto.add(e.target); }, true);

export default function UndoNotice({ message, onUndo, onClose }: { message: string; onUndo?: () => void; onClose: () => void }) {
  const cb = useRef({ onUndo, onClose });
  cb.current = { onUndo, onClose };
  const undo = () => { cb.current.onUndo?.(); cb.current.onClose(); };

  useEffect(() => {
    const timer = setTimeout(() => cb.current.onClose(), 8000);
    const key = (e: KeyboardEvent) => {
      if (!cb.current.onUndo || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z' || e.defaultPrevented) return;
      const el = e.target as Element;
      if (el.closest?.('[contenteditable="true"]') || typedInto.has(el)) return; // their own undo
      e.preventDefault();
      undo();
    };
    document.addEventListener('keydown', key);
    return () => { clearTimeout(timer); document.removeEventListener('keydown', key); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div role="status" className={onUndo ? 'undo-notice' : 'undo-notice reason'}>
      <span>{message}</span>
      {onUndo && <button type="button" className="btn" onClick={undo}>{t('common.undo')}</button>}
    </div>
  );
}
