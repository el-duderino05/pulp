// SPDX-License-Identifier: MPL-2.0
// Correctness gate: an engine must agree with a small known-good/known-bad list
// before its speed numbers mean anything.

export interface SpellEngine {
  correct(word: string): boolean;
  suggest(word: string): string[];
}

export interface Gate {
  accept: string[];
  reject: string[];
  suggest: Record<string, string>;
}

const TOP_N = 5;

export function runGate(engine: SpellEngine, gate: Gate): { passed: boolean; failures: string[] } {
  const failures: string[] = [];
  for (const w of gate.accept) if (!engine.correct(w)) failures.push(`accept: "${w}" was rejected`);
  for (const w of gate.reject) if (engine.correct(w)) failures.push(`reject: "${w}" was accepted`);
  for (const [wrong, right] of Object.entries(gate.suggest)) {
    if (!engine.suggest(wrong).slice(0, TOP_N).includes(right)) {
      failures.push(`suggest: "${right}" not in top ${TOP_N} for "${wrong}"`);
    }
  }
  return { passed: failures.length === 0, failures };
}
