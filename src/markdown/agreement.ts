// SPDX-License-Identifier: MPL-2.0
// What the Rust reader (crates/pulp-core/src/reader.rs) must also find in a body.
import type { PulpNode } from './model';
import { parseBody, prepareSource } from './parse';

export interface AgreementLink {
  href: string;
  text: string;
}
export type AgreementBlock = { text: string; level: number | null; links: AgreementLink[] } | { protected: string };
export interface Row {
  md: string;
  blocks: AgreementBlock[];
}

function textBlock(node: PulpNode): AgreementBlock {
  let text = '';
  const links: AgreementLink[] = [];
  let open: AgreementLink | undefined; // the link the previous node ended in
  for (const child of node.content ?? []) {
    const piece = child.type === 'hardBreak' ? '\n' : child.text ?? '';
    text += piece;
    const mark = child.marks?.find((m) => m.type === 'link');
    if (!mark) open = undefined;
    else if (open?.href === mark.attrs.href) open.text += piece;
    else links.push((open = { href: mark.attrs.href, text: piece }));
  }
  return { text, level: node.type === 'heading' ? Number(node.attrs!.level) : null, links };
}

function blocksOf(node: PulpNode): AgreementBlock[] {
  if (node.type === 'rawBlock') return [{ protected: String(node.attrs!.markdown) }];
  if (node.type === 'paragraph' || node.type === 'heading') return [textBlock(node)];
  return (node.content ?? []).flatMap(blocksOf);
}

/** A body as Rust gets it (LF and NFC), and its paragraphs, headings and protected blocks in order. */
export function agreementRow(body: string): Row {
  const md = prepareSource(body);
  // The editor shows an empty body as one empty paragraph; the file holds none.
  return { md, blocks: /^[ \t\n]*$/.test(md) ? [] : blocksOf(parseBody(md)) };
}
