// SPDX-License-Identifier: MPL-2.0
// Spell-check benchmark, run inside the real Pulp window (spike only).
// JS engine: typo-js, called directly. Rust engine: spellbook, called through
// Tauri commands (so the cost of the call from the window to Rust is included).
import { invoke } from '@tauri-apps/api/core';
import { runGate, type Gate, type SpellEngine } from './gate';
import { loadJsEngine } from './js-engine';
import { buildCorpus } from './text';

const LANGS = ['en-US', 'es-ES', 'fr-FR', 'pt-PT', 'pt-BR'];
const CORPUS_WORDS = 100_000;
const PARAGRAPH_WORDS = 100;
const PARAGRAPH_RUNS = 50;
// typo-js suggest is very slow, so it gets a sample: the first N distinct misspelled
// words of the corpus, stopping early once the time budget is spent.
const JS_SUGGEST_SAMPLE = Number(new URLSearchParams(location.search).get('n') ?? 25);
const JS_SUGGEST_BUDGET_MS = 60_000;

const dir = '/experiments/spellcheck/';
const now = () => performance.now();
const median = (a: number[]) => {
  const s = a.slice().sort((x, y) => x - y);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN;
};
const worst = (a: number[]) => a.reduce((m, x) => Math.max(m, x), 0);
const text = async (p: string) => (await fetch(dir + p)).text();
const heap = () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? NaN;

/** Rust has async commands; runGate is sync. Ask Rust everything up front, then replay it. */
async function rustGateEngine(gate: Gate): Promise<SpellEngine> {
  const all = [...gate.accept, ...gate.reject];
  const bad = new Set(await invoke<number[]>('spike_spell_check', { words: all }));
  const ok = new Map(all.map((w, i) => [w, !bad.has(i)]));
  const sug = new Map<string, string[]>();
  for (const w of Object.keys(gate.suggest)) sug.set(w, await invoke<string[]>('spike_spell_suggest', { word: w }));
  return { correct: (w) => ok.get(w) ?? false, suggest: (w) => sug.get(w) ?? [] };
}

async function lang(code: string) {
  const [aff, dic, gate, corpusText] = await Promise.all([
    text(`dicts/${code}.aff`), text(`dicts/${code}.dic`),
    text(`gate/${code}.json`).then((t) => JSON.parse(t) as Gate), text(`corpus/${code}.txt`),
  ]);
  const corpus = buildCorpus(corpusText, code, CORPUS_WORDS);
  const paragraphs = Array.from({ length: PARAGRAPH_RUNS }, (_, i) => corpus.slice(i * PARAGRAPH_WORDS, (i + 1) * PARAGRAPH_WORDS));
  const out: Record<string, unknown> = { corpusWords: corpus.length };

  // ---- JS engine, called directly ----
  const h0 = heap();
  const t0 = now();
  const js = loadJsEngine(aff, dic); // dictionary text is already fetched; this is parse + build
  const jsLoadConstruct = now() - t0;
  const jsHeapDelta = heap() - h0;
  const jsGate = runGate(js, gate);
  let t = now();
  const jsBad: number[] = [];
  corpus.forEach((w, i) => { if (!js.correct(w)) jsBad.push(i); });
  const jsCorpus = now() - t;
  const jsPara = paragraphs.map((p) => { const s = now(); p.forEach((w) => js.correct(w)); return now() - s; });
  const distinctBad = [...new Set(jsBad.map((i) => corpus[i]))];
  const jsSug: number[] = [];
  const sugStart = now();
  for (const w of distinctBad.slice(0, JS_SUGGEST_SAMPLE)) {
    if (now() - sugStart > JS_SUGGEST_BUDGET_MS) break;
    const s = now(); js.suggest(w); jsSug.push(now() - s);
  }
  out.js = {
    gate: jsGate, loadConstructMs: jsLoadConstruct, heapDeltaBytes: jsHeapDelta,
    corpusMs: jsCorpus, corpusMisspelled: jsBad.length,
    paragraphMedianMs: median(jsPara), paragraphWorstMs: worst(jsPara),
    suggest: { distinctMisspelled: distinctBad.length, measured: jsSug.length, medianMs: median(jsSug), worstMs: worst(jsSug) },
  };

  // ---- Rust engine, through Tauri commands ----
  t = now();
  const rustReportedMs = await invoke<number>('spike_spell_load', {
    affPath: `experiments/spellcheck/dicts/${code}.aff`, dicPath: `experiments/spellcheck/dicts/${code}.dic`,
  });
  const rustLoadWall = now() - t; // file read + parse + call
  const rustGate = runGate(await rustGateEngine(gate), gate);
  t = now();
  const rustBad = await invoke<number[]>('spike_spell_check', { words: corpus });
  const rustCorpus = now() - t;
  const rustPara: number[] = [];
  for (const p of paragraphs) { const s = now(); await invoke<number[]>('spike_spell_check', { words: p }); rustPara.push(now() - s); }
  const rustDistinct = [...new Set(rustBad.map((i) => corpus[i]))];
  const rustSug: number[] = [];
  for (const w of rustDistinct) { const s = now(); await invoke<string[]>('spike_spell_suggest', { word: w }); rustSug.push(now() - s); }
  out.rust = {
    gate: rustGate, loadReportedMs: rustReportedMs, loadWallMs: rustLoadWall,
    corpusMs: rustCorpus, corpusMisspelled: rustBad.length,
    paragraphMedianMs: median(rustPara), paragraphWorstMs: worst(rustPara),
    suggest: { distinctMisspelled: rustDistinct.length, measured: rustSug.length, medianMs: median(rustSug), worstMs: worst(rustSug) },
  };
  return out;
}

async function main() {
  const results: Record<string, unknown> = {
    startedAt: new Date().toISOString(), userAgent: navigator.userAgent,
    hardwareConcurrency: navigator.hardwareConcurrency, jsSuggestSample: JS_SUGGEST_SAMPLE,
    languages: {} as Record<string, unknown>,
  };
  try {
    for (const code of LANGS) {
      (results.languages as Record<string, unknown>)[code] = await lang(code);
      document.getElementById('status')!.textContent = `Done: ${code}`;
    }
  } catch (e) {
    // A rejected command (e.g. "no dictionary loaded") lands here and is recorded, never read as "all correct".
    results.error = String(e);
    document.getElementById('status')!.textContent = `Failed: ${results.error}`;
  }
  const json = JSON.stringify(results, null, 2);
  document.getElementById('out')!.textContent = json;
  await invoke<string>('spike_write_results', { json });
  document.getElementById('status')!.textContent = 'Finished';
}

void main();
