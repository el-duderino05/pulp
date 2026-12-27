// SPDX-License-Identifier: MPL-2.0

/** `text` without case or accents, and where each letter of it stands in `text`. */
function fold(text: string): { letters: string; at: number[] } {
  let letters = '';
  const at: number[] = [];
  let pos = 0;
  for (const char of text) {
    const plain = char.normalize('NFD').toLowerCase().replace(/\p{M}/gu, '');
    letters += plain;
    for (let i = 0; i < plain.length; i++) at.push(pos);
    pos += char.length;
  }
  at.push(text.length); // a match ends where the next letter starts, so an accent stored on its own stays with its letter
  return { letters, at };
}

/**
 * How well `query` fits `text`, and the parts of `text` that match; null when it does not. Accents and case don't matter.
 * Best first: the start of the text, the start of a word, inside a word, letters in order but apart.
 */
export function fuzzyMatch(query: string, text: string): { score: number; marks: [number, number][] } | null {
  const wanted = fold(query.trim()).letters;
  if (!wanted) return { score: 0, marks: [] };
  const { letters, at } = fold(text);
  let inside = -1;
  for (let i = letters.indexOf(wanted); i >= 0; i = letters.indexOf(wanted, i + 1)) {
    if (i === 0 || !/[\p{L}\p{N}]$/u.test(letters.slice(0, i))) return { score: i === 0 ? 4 : 3, marks: [[at[i], at[i + wanted.length]]] };
    if (inside < 0) inside = i;
  }
  if (inside >= 0) return { score: 2, marks: [[at[inside], at[inside + wanted.length]]] };
  const marks: [number, number][] = [];
  let from = 0;
  for (const letter of wanted) {
    const i = letters.indexOf(letter, from);
    if (i < 0) return null;
    from = i + letter.length;
    const last = marks[marks.length - 1];
    if (last?.[1] === at[i]) last[1] = at[from];
    else marks.push([at[i], at[from]]);
  }
  return { score: 1, marks };
}
