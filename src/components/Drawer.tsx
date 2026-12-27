// SPDX-License-Identifier: MPL-2.0
import { useEffect, useRef, type ReactNode, type Ref } from 'react';

type Props = {
  ref: Ref<HTMLDivElement> & { current: HTMLDivElement | null };
  over: boolean; // lies over the page; otherwise it stands in its own place
  hidden?: boolean;
  scrim?: boolean;
  role?: 'search' | 'complementary'; // in its own place
  label?: string;
  className: string;
  blocked: boolean; // something on top takes Escape first
  onClose: () => void;
  children: ReactNode;
};

/** The tree, search and the side panel. One element whether it lies over the page or not, so what is in it is kept. */
export default function Drawer({ ref, over, hidden = false, scrim, role, label, className, blocked, onClose, children }: Props) {
  const up = over && !hidden;
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => { if (up && !ref.current?.contains(document.activeElement)) ref.current?.focus(); }, [up, ref]);
  useEffect(() => {
    if (!up || blocked) return;
    const key = (e: KeyboardEvent) => {
      // Not the Escape that only ends an accent (229: WebKit's last key of one).
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      close.current();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [up, blocked]);
  return (
    <>
      {/* The press is stopped, or the focus would leave the drawer before it can be handed back. */}
      {scrim && <div className="drawer-scrim" hidden={hidden} onMouseDown={(e) => e.preventDefault()} onClick={onClose} />}
      <div
        ref={ref} hidden={hidden} className={className} tabIndex={over || role ? -1 : undefined}
        role={over ? 'dialog' : role} aria-modal={over ? false : undefined} aria-label={over || role ? label : undefined}
      >
        {children}
      </div>
    </>
  );
}
