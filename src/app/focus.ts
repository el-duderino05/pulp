// SPDX-License-Identifier: MPL-2.0

/** Still there and in sight, so someone may be using it. */
export const onScreen = (el: Element | null | undefined): el is HTMLElement =>
  !!el && el !== document.body && el.isConnected && !el.closest('[hidden]');

/**
 * Whether a focus move nobody just asked for may happen: the focus is nowhere,
 * or still where the request for it came from, and no layer or dialog is up but one holding that.
 */
export function mayTake(from?: Element | null): boolean {
  const a = document.activeElement;
  if (onScreen(a) && !from?.contains(a)) return false;
  return ![...document.querySelectorAll('[role="dialog"]')].some((d) => onScreen(d) && !from?.contains(d) && !d.contains(from ?? null));
}
