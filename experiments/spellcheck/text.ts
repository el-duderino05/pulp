// SPDX-License-Identifier: MPL-2.0
// Word splitting and corpus building shared by every spell-check engine, so all
// engines see exactly the same tokens.

export function words(text: string, lang: string): string[] {
  const seg = new Intl.Segmenter(lang, { granularity: 'word' });
  return [...seg.segment(text.normalize('NFC'))].filter((s) => s.isWordLike).map((s) => s.segment);
}

// mulberry32: tiny seeded PRNG so corpora are reproducible.
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Exactly `target` words, from the text's sentences repeated in a seeded shuffled order. */
export function buildCorpus(text: string, lang: string, target: number): string[] {
  const sentences = text
    .split(/(?<=[.!?…])\s+/)
    .map((s) => words(s, lang))
    .filter((w) => w.length > 0);
  if (sentences.length === 0) throw new Error('corpus text has no words');
  const rand = rng(0x70756c70);
  const out: string[] = [];
  while (out.length < target) {
    const order = sentences.slice();
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (const s of order) out.push(...s);
  }
  return out.slice(0, target);
}
