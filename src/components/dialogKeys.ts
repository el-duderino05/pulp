// SPDX-License-Identifier: MPL-2.0
import type { KeyboardEvent } from 'react';

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])';

// Keydown handler for a dialog's scrim: Esc cancels, Tab and Shift+Tab wrap inside the dialog.
export const dialogKeys = (onEscape: () => void) => (e: KeyboardEvent<HTMLElement>) => {
  if (e.key === 'Escape') { e.preventDefault(); onEscape(); return; }
  if (e.key !== 'Tab') return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)];
  if (items.length === 0) { e.preventDefault(); return; }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || !items.includes(active as HTMLElement))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (active === last || !items.includes(active as HTMLElement))) { e.preventDefault(); first.focus(); }
};
