// SPDX-License-Identifier: MPL-2.0
import Typo from 'typo-js';
import type { SpellEngine } from './gate';

export function loadJsEngine(aff: string, dic: string): SpellEngine {
  // The first argument is only a dictionary name; the data is passed in directly.
  const t = new Typo('pulp', aff, dic);
  return { correct: (w) => t.check(w), suggest: (w) => t.suggest(w) };
}
