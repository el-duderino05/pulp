// SPDX-License-Identifier: MPL-2.0
import { Extension, Mark } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection, type EditorState } from '@tiptap/pm/state';
import { dropPoint } from '@tiptap/pm/transform';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { ItemType } from '../app/core';
import { t } from '../i18n/en';
import { cleanHref, itemIdOf } from '../markdown';
import type { NewKind } from '../screens/newItems';

export type LinkChoice = { id: string; title: string; folder: string; itemType?: ItemType; profileKind?: string };
export type LinkHost = {
  find(id: string): LinkChoice | null; // null means the link is broken
  show(id: string): void;
  openWeb(href: string): void;
  choices(query: string): LinkChoice[]; // best first; without a query, the items opened last
  load(): Promise<void>; // reads again what `choices` looks through
  create(kind: NewKind, title: string): Promise<string | null>; // the new item's ID; null when it was not made
};
/** All it takes to show links and to go where they lead. */
export type LinkFollower = Pick<LinkHost, 'find' | 'show' | 'openWeb'>;
type Link = { from: number; to: number; href: string };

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

/** The links in the paragraph or heading around `pos`. One that is partly bold is several text nodes, but one link. */
function linksAround(doc: ProseMirrorNode, pos: number): Link[] {
  const $pos = doc.resolve(pos);
  const links: Link[] = [];
  if (!$pos.parent.isTextblock) return links;
  $pos.parent.forEach((node, offset) => {
    const href = node.marks.find((m) => m.type.name === 'link')?.attrs.href as string | undefined;
    if (!href) return;
    const from = $pos.start() + offset;
    const last = links[links.length - 1];
    if (last?.to === from && last.href === href) last.to += node.nodeSize;
    else links.push({ from, to: from + node.nodeSize, href });
  });
  return links;
}

/** The link at the cursor, from its start up to, not at, its end; or the one a selection is inside. */
export function linkAt(state: EditorState): Link | null {
  const { from, to, empty } = state.selection;
  return linksAround(state.doc, from).find((l) => from >= l.from && (empty ? from < l.to : to <= l.to)) ?? null;
}

/** The link whose card is open. `focus`: it was opened from the keyboard, so its first button takes the focus. */
export type OpenCard = Link & { focus: boolean };
type PluginState = { card: OpenCard | null; shown: DecorationSet };
type Change = { card: OpenCard | null } | 'linksChanged';
const key = new PluginKey<PluginState>('pulpLinks');

export const cardOf = (state: EditorState): OpenCard | null => key.getState(state)?.card ?? null;
const change = (view: EditorView, to: Change) => view.dispatch(view.state.tr.setMeta(key, to));
export const closeCard = (view: EditorView) => { if (cardOf(view.state)) change(view, { card: null }); };
/** Looks again at which links are broken. Changes only how they are shown. */
export const linksChanged = (view: EditorView) => change(view, 'linksChanged');

const currentLink = (state: EditorState): Link | null => cardOf(state) ?? linkAt(state);

/** Opens the card for the link at the cursor, with the focus in it. Only from the text: elsewhere its cursor is not what the writer means. */
export function openCard(view: EditorView): boolean {
  const link = view.editable && view.hasFocus() ? currentLink(view.state) : null;
  if (link) change(view, { card: { ...link, focus: true } });
  return !!link;
}

/** Goes where the link leads. False when it leads nowhere. */
export function follow(link: Pick<Link, 'href'>, host: LinkFollower): boolean {
  const id = itemIdOf(link.href);
  if (id === null) host.openWeb(link.href);
  else if (host.find(id)) host.show(id);
  else return false;
  return true;
}

/** Keeps the words and their other formatting. */
export function unlink(view: EditorView, { from, to }: Link): void {
  view.dispatch(closeHistory(view.state.tr).removeMark(from, to, view.state.schema.marks.link));
}

// Phosphor "link-break" and "arrow-square-out", light: these are plain DOM, outside React (as in sections.ts).
const PATHS = {
  broken: 'M200,56a34,34,0,0,0-48-.05L140.34,68.14a6,6,0,1,1-8.68-8.28l11.71-12.28.1-.11a46,46,0,0,1,65.06,65.06l-.11.1-12.28,11.71a6,6,0,1,1-8.28-8.68L200.09,104A34,34,0,0,0,200,56Zm-84.38,131.9L104,200.09A34,34,0,0,1,55.91,152l12.23-11.67a6,6,0,0,0-8.28-8.68L47.58,143.37l-.11.1a46,46,0,0,0,65.06,65.06l.1-.11,11.71-12.28a6,6,0,1,0-8.68-8.28ZM216,154H192a6,6,0,0,0,0,12h24a6,6,0,0,0,0-12ZM40,102H64a6,6,0,0,0,0-12H40a6,6,0,0,0,0,12Zm120,84a6,6,0,0,0-6,6v24a6,6,0,0,0,12,0V192A6,6,0,0,0,160,186ZM96,70a6,6,0,0,0,6-6V40a6,6,0,0,0-12,0V64A6,6,0,0,0,96,70Z',
  web: 'M222,104a6,6,0,0,1-12,0V54.49l-69.75,69.75a6,6,0,0,1-8.48-8.48L201.51,46H152a6,6,0,0,1,0-12h64a6,6,0,0,1,6,6Zm-38,26a6,6,0,0,0-6,6v72a2,2,0,0,1-2,2H48a2,2,0,0,1-2-2V80a2,2,0,0,1,2-2h72a6,6,0,0,0,0-12H48A14,14,0,0,0,34,80V208a14,14,0,0,0,14,14H176a14,14,0,0,0,14-14V136A6,6,0,0,0,184,130Z',
};

function icon(kind: keyof typeof PATHS): HTMLElement {
  const el = document.createElement('span');
  el.className = `link-icon link-icon-${kind}`;
  el.setAttribute('aria-hidden', 'true');
  el.contentEditable = 'false';
  if (kind === 'broken') el.title = t('link.brokenWhy');
  el.innerHTML = `<svg viewBox="0 0 256 256" fill="currentColor"><path d="${PATHS[kind]}"/></svg>`;
  return el;
}

function decorate(doc: ProseMirrorNode, host: LinkFollower): DecorationSet {
  const shown: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    for (const { from, to, href } of linksAround(doc, pos + 1)) {
      const id = itemIdOf(href);
      const kind = id === null ? 'web' : host.find(id) ? null : 'broken';
      if (!kind) continue;
      if (kind === 'broken') shown.push(Decoration.inline(from, to, { class: 'link-broken', title: t('link.brokenWhy') }));
      // No marks: outside the <a>, so what is typed after the link never lands in it.
      shown.push(Decoration.widget(to, () => icon(kind), { side: -1, marks: [], key: kind, ignoreSelection: true }));
    }
    return false;
  });
  return DecorationSet.create(doc, shown);
}

/** The link's words, or the icon after it. */
const partOf = (event: Event) => (event.target instanceof Element ? event.target.closest('a, .link-icon') : null);
const withCtrl = (event: MouseEvent) => event.ctrlKey || event.metaKey;

/** A web address dragged in from a browser. One that comes with the page's own words is left to the usual drop. */
function dropAddress(view: EditorView, event: DragEvent): boolean {
  const data = event.dataTransfer;
  if (view.dragging || !data || data.getData('text/html')) return false;
  const address = data.getData('text/uri-list').split(/\r?\n/).find((line) => line && !line.startsWith('#'));
  if (!address) return false;
  const href = cleanHref(address);
  const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (href === null || itemIdOf(href) !== null || !at) return true; // not a web address: nothing goes in, not even as text
  const { schema, tr } = view.state;
  const slice = new Slice(Fragment.from(schema.text(href, [schema.marks.link.create({ href })])), 0, 0);
  const pos = dropPoint(tr.doc, at.pos, slice) ?? at.pos;
  tr.replaceRange(pos, pos, slice);
  view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(tr.mapping.map(pos)), -1)).setMeta('uiEvent', 'drop'));
  view.focus();
  return true;
}

/** What the writer sees and does with links: clicks, keys, the card's state, broken links, and addresses dropped in. */
export const PulpLinks = (host: () => LinkFollower) => Extension.create({
  name: 'pulpLinks',
  priority: 102, // before ChecklistKeys' Mod-Enter, and before LinkMark's guard, which ends the click
  addKeyboardShortcuts() {
    const { view } = this.editor;
    return {
      'Mod-Enter': () => {
        const link = currentLink(view.state);
        return !!link && (follow(link, host()) || openCard(view));
      },
      Escape: () => {
        const open = !!cardOf(view.state);
        closeCard(view);
        return open;
      },
    };
  },
  addProseMirrorPlugins: () => [new Plugin<PluginState>({
    key,
    state: {
      init: (_config, state) => ({ card: null, shown: decorate(state.doc, host()) }),
      apply(tr, { card, shown }, before) {
        const meta = tr.getMeta(key) as Change | undefined;
        const { empty, from } = tr.selection;
        if (tr.docChanged) card = null;
        else if (meta && meta !== 'linksChanged') card = meta.card;
        else if (card && !tr.selection.eq(before.selection) && !(empty && from >= card.from && from <= card.to)) card = null;
        return { card, shown: tr.docChanged || meta === 'linksChanged' ? decorate(tr.doc, host()) : shown };
      },
    },
    props: {
      decorations: (state) => key.getState(state)?.shown,
      handleDOMEvents: {
        // The browser's click, not ProseMirror's handleClick, which a tap never reaches.
        click(view, event) {
          const part = partOf(event);
          if (!part || !view.editable || event.shiftKey) return false;
          const icon = part.matches('.link-icon');
          const pos = view.posAtDOM(part, 0);
          const link = linksAround(view.state.doc, pos).find((l) => (icon ? pos === l.to : pos >= l.from && pos < l.to));
          const { from, to, empty } = view.state.selection;
          if (!link || (withCtrl(event) && follow(link, host()))) return false;
          if (!empty && from < link.to && to > link.from) return false; // the end of a drag over its words
          change(view, { card: { ...link, focus: false } });
          return false;
        },
      },
      // Ctrl+click would select the whole paragraph, and the next key would replace it.
      handleClick: (_view, _pos, event) => withCtrl(event) && !!partOf(event),
      handleDrop: dropAddress,
    },
  })],
});
