// SPDX-License-Identifier: MPL-2.0

export type PulpMarkName =
  | 'bold'
  | 'italic'
  | 'strike'
  | 'underline'
  | 'smallCaps'
  | 'link'
  | 'subscript'
  | 'superscript';

/** The marks in their canonical order. */
export const MARK_ORDER: readonly PulpMarkName[] = [
  'bold',
  'italic',
  'strike',
  'underline',
  'smallCaps',
  'link',
  'subscript',
  'superscript',
];

/** Every mark that is only a name: all but `link`. */
export type PlainMarkName = Exclude<PulpMarkName, 'link'>;
export const PLAIN_MARKS = MARK_ORDER.filter((m): m is PlainMarkName => m !== 'link');

export type PulpMark = { type: PlainMarkName } | { type: 'link'; attrs: { href: string } };

/** Whether two marks are one: two links are only when their addresses are the same. */
export const sameMark = (a: PulpMark | undefined, b: PulpMark | undefined): boolean =>
  a?.type === 'link' && b?.type === 'link' ? a.attrs.href === b.attrs.href : a?.type === b?.type;

/** ProseMirror JSON, the shape TipTap's getJSON() produces. */
export interface PulpNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PulpNode[];
  marks?: PulpMark[];
  text?: string;
}

export type PulpDoc = PulpNode & { type: 'doc' };
