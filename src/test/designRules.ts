// SPDX-License-Identifier: MPL-2.0
// The automatic part of DESIGN.md section 9. Throws on the first broken rule.
const REMOVED = ['btn-primary', 'btn-danger', 'btn-danger-outline', 'btn-white', 'error-banner', 'error'];

export function expectDesignRules(root: HTMLElement): void {
  // Rules apply per layer: an open dialog is checked alone; the page under it keeps its own main button.
  const layer = [...root.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')].pop() ?? root;
  const mains = layer.querySelectorAll('.btn-main').length;
  if (mains > 1) throw new Error(`design rules: ${mains} main buttons in one layer, at most 1`);
  for (const b of layer.querySelectorAll('.btn-destructive'))
    if (!b.querySelector('svg')) throw new Error('design rules: a destructive button needs an icon');
  for (const b of layer.querySelectorAll('.banner-error'))
    if (!b.querySelector('svg')) throw new Error('design rules: an error banner needs an icon');
  for (const c of REMOVED)
    if (layer.querySelector(`.${c}`)) throw new Error(`design rules: removed class .${c} in use`);
  for (const b of layer.querySelectorAll('button'))
    if (!b.textContent?.trim() && !b.getAttribute('aria-label')) throw new Error('design rules: a button has no accessible name');
}
