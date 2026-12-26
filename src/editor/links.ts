// SPDX-License-Identifier: MPL-2.0
import { Mark } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { cleanHref } from '../markdown';

const hrefOf = (el: HTMLElement): string | null => cleanHref(el.getAttribute('href') ?? '');

/** Keeps the web view inside Pulp: a link is never followed by the browser itself. */
function stayInPulp(_view: unknown, event: MouseEvent): boolean {
  if (event.target instanceof Element && event.target.closest('a')) event.preventDefault();
  return false;
}

export const LinkMark = Mark.create({
  name: 'link',
  inclusive: false,
  // TipTap puts an attribute's own reading over the rule's, so the address is cleaned here.
  addAttributes: () => ({ href: { default: null, parseHTML: hrefOf } }),
  parseHTML: () => [{ tag: 'a[href]', getAttrs: (el) => hrefOf(el) !== null && null }],
  renderHTML: ({ HTMLAttributes }) => ['a', { ...HTMLAttributes, draggable: 'false' }, 0],
  addProseMirrorPlugins: () => [new Plugin({ props: { handleDOMEvents: { click: stayInPulp, auxclick: stayInPulp } } })],
});
