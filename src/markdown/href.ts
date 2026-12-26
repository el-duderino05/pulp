// SPDX-License-Identifier: MPL-2.0
// Which addresses are links, and how one is written (pulp-markdown.md §4.1).

const ITEM = /^pulp:([0-7][0-9A-HJKMNP-TV-Z]{25})$/;
const WEB = /^(https?:\/\/|mailto:)\S/i;
/** What CommonMark cannot hold in a plain address, or would read as something else. */
const ENCODED = /[\s\p{Cc}<>"\\]/gu;
/** The start of a character reference such as `&copy;`, `&#38;` or `&#x26;`. */
const REFERENCE = /&(?=(?:[a-z]|#\d|#x[\da-f])[a-z\d]*;)/gi;
/** CommonMark readers accept brackets in an address up to this depth. */
const MAX_DEPTH = 32;

/** The ID of the item a link points to, or null for any other address. */
export function itemIdOf(href: string): string | null {
  return ITEM.exec(href)?.[1] ?? null;
}

/** An address in its saved form, or null if Pulp makes no link of it. Cleaning twice changes nothing. */
export function cleanHref(raw: string): string | null {
  const href = raw
    .trim()
    .normalize('NFC')
    .replace(/\p{Cs}/gu, '\uFFFD') // half of a surrogate pair, as in normalize.ts
    .replace(ENCODED, encodeURIComponent)
    .normalize('NFC'); // encoding `<` can leave a `C` for the accent after it to join
  return itemIdOf(href) !== null || WEB.test(href) ? href : null;
}

function balanced(href: string): boolean {
  let depth = 0;
  for (const ch of href) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (depth < 0 || depth > MAX_DEPTH) return false;
  }
  return depth === 0;
}

/** A clean address as it stands between the brackets of `[text](…)`. */
export function writeHref(href: string): string {
  return (balanced(href) ? href : href.replace(/[()]/g, '\\$&')).replace(REFERENCE, '\\&');
}
