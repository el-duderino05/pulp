// SPDX-License-Identifier: MPL-2.0

/** Still there and in sight, so someone may be using it. CSS alone can take something out of sight: ask the browser. */
export const onScreen = (el: Element | null | undefined): el is HTMLElement =>
  !!el && el !== document.body && el.isConnected && !el.closest('[hidden]') && (el.checkVisibility?.() ?? true);

/**
 * Whether a focus move nobody just asked for may happen: the focus is nowhere, or still on `from`,
 * and no layer or dialog is up but one holding it. Those say aria-modal; a popover or card that does not is no layer.
 */
export function mayTake(from?: Element | null): boolean {
  const a = document.activeElement;
  if (onScreen(a) && a !== from) return false;
  return ![...document.querySelectorAll('[role="dialog"][aria-modal]')].some((d) => onScreen(d) && !d.contains(from ?? null));
}
