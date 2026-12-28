// SPDX-License-Identifier: MPL-2.0
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { endsAccent } from '../app/platform';

type Props = {
  ref: RefObject<HTMLDivElement | null>;
  over: boolean; // lies over the page; otherwise it stands in its own place
  hidden?: boolean;
  scrim?: boolean;
  role?: 'search' | 'complementary'; // in its own place
  label?: string;
  className: string;
  blocked: boolean; // something on top takes Escape first
  onClose: () => void;
  back?: (gone: Element | null) => void; // hands the focus on when this goes away still holding it
  children: ReactNode;
};

/** The tree, search and the side panel. One element whether it lies over the page or not, so what is in it is kept. */
export default function Drawer({ ref, over, hidden = false, scrim, role, label, className, blocked, onClose, back, children }: Props) {
  const up = over && !hidden;
  const close = useRef(onClose);
  close.current = onClose;
  // Layout effects: at once, so whatever this replaces finds the focus already gone from it.
  useLayoutEffect(() => { if (up && !ref.current?.contains(document.activeElement)) ref.current?.focus(); }, [up, ref]);
  const handOn = useRef(back);
  handOn.current = back;
  const wasOver = useRef(over); // a column that was never over the page is no layer: the focus stays where it is
  useLayoutEffect(() => { if (hidden && (over || wasOver.current) && ref.current?.contains(document.activeElement)) handOn.current?.(ref.current); }, [hidden, over, ref]);
  useLayoutEffect(() => { wasOver.current = over; });
  useLayoutEffect(() => {
    const el = ref.current;
    return () => { if (el?.contains(document.activeElement)) handOn.current?.(el); };
  }, [ref]);
  useEffect(() => {
    if (!up || blocked) return;
    const key = (e: KeyboardEvent) => {
      // Not the Escape that only ends an accent (229: WebKit's last key of one).
      if (e.key !== 'Escape' || e.defaultPrevented || endsAccent(e)) return;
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
