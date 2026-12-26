// SPDX-License-Identifier: MPL-2.0
import { useEffect, useRef, type ReactNode } from 'react';

export type MenuItem = { label: string; onSelect: () => void; danger?: boolean; disabled?: boolean; icon?: ReactNode; hint?: string; title?: string };

// Rendered inside a `position: relative` parent; Escape or an outside click closes it.
export default function ContextMenu({ items, onClose, initial = 0 }: { items: MenuItem[]; onClose: () => void; initial?: number }) {
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled)')[initial]?.focus();
    ref.current?.scrollIntoView?.({ block: 'nearest' }); // a long menu low in the tree would otherwise be cut off
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `initial` only matters as the menu opens
  }, [onClose]);
  return (
    <ul
      ref={ref}
      role="menu"
      className="menu"
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); onClose(); } // so a drawer behind it keeps its own Escape
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const all = [...ref.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
          const i = all.indexOf(document.activeElement as HTMLButtonElement);
          all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
          e.preventDefault();
        }
      }}
    >
      {items.map((it) => (
        <li key={it.label} role="none">
          <button
            type="button"
            role="menuitem"
            className={it.danger ? 'danger' : undefined}
            disabled={it.disabled}
            title={it.title}
            onClick={() => {
              onClose();
              it.onSelect();
            }}
          >
            {it.icon}{it.label}
            {it.hint && <span className="menu-hint" aria-hidden="true">{it.hint}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
