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

/** Where the words of `letters` begin. */
function wordStarts(letters: string): number[] {
  const starts: number[] = [];
  let pos = 0;
  let inWord = false;
  for (const char of letters) {
    if (!inWord) starts.push(pos);
    inWord = /[\p{L}\p{N}]/u.test(char);
    pos += char.length;
  }
  return starts;
}

/** `wanted` split into runs that each stand at the start of a word, in order; null when no split does. The earliest word and the longest run go first. */
function runs(wanted: string, letters: string, starts: number[]): [number, number][] | null {
  const failed = new Set<string>(); // or many like words would take for ever
  const split = (done: number, from: number): [number, number][] | null => {
    if (done === wanted.length) return [];
    const next = starts.findIndex((start) => start >= from);
    if (next < 0 || failed.has(`${done} ${next}`)) return null;
    for (const start of starts.slice(next)) {
      let length = 0;
      while (done + length < wanted.length && letters[start + length] === wanted[done + length]) length++;
      for (; length > 0; length--) {
        const rest = split(done + length, start + length);
        if (rest) return [[start, start + length], ...rest];
      }
    }
    failed.add(`${done} ${next}`);
    return null;
  };
  return split(0, 0);
}

/**
 * How well `query` fits `text`, and the parts of `text` that match; null when it does not. Accents and case don't matter.
 * Best first: the start of the text, the start of a word, inside a word, the starts of several words in order
 * (`anfer` fits "Ana Ferreira"; `rui` does not fit "Harbour lights", where the letters stand inside the words).
 */
export function fuzzyMatch(query: string, text: string): { score: number; marks: [number, number][] } | null {
  const wanted = fold(query.trim()).letters;
  if (!wanted) return { score: 0, marks: [] };
  const { letters, at } = fold(text);
  const marks = (found: [number, number][]) => found.map(([from, to]): [number, number] => [at[from], at[to]]);
  const starts = wordStarts(letters);
  const start = starts.find((i) => letters.startsWith(wanted, i));
  if (start !== undefined) return { score: start === 0 ? 4 : 3, marks: marks([[start, start + wanted.length]]) };
  const inside = letters.indexOf(wanted);
  if (inside >= 0) return { score: 2, marks: marks([[inside, inside + wanted.length]]) };
  const spread = wanted.replace(/\s/g, ''); // a space is not one of the letters
  let next = 0; // the letters must at least be there in order: looking for runs is slow on long text
  for (let i = 0; i < letters.length; i++) if (letters[i] === spread[next]) next++;
  if (next < spread.length) return null;
  const apart = runs(spread, letters, starts);
  return apart && { score: 1, marks: marks(apart) };
}
