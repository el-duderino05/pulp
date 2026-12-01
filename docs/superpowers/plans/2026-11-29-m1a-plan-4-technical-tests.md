# Milestone 1a, Plan 4: Technical Tests — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** three written verdicts in `docs/specs/` that settle two open items in master §27 and reduce the risk on Android:
1. **Spell-check engine:** is JavaScript fast enough, or does checking move to Rust?
2. **ODT/RTF import:** is a built-in reader good enough, or does each format move to the Pandoc add-on?
3. **Android open-and-save:** can Pulp build, open a project and save it on Android? Can the `Storage` trait work on top of the system folder picker?

**Architecture:**
- This is **experiment code**. It lives in a new top-level `experiments/` folder. The app never imports it and it never ships.
- Code that will be reused in 1b (the importers and the sample files) is written test-first and merged. Benchmark harnesses run **on demand only, never in CI**, because timings on CI runners are noisy.
- Each pass/fail rule is fixed in this plan **before anything is measured** (see "Decisions", D1–D3). Gonçalo approves the rules at plan review. They do not change after the numbers come in.
- **No changes to `pulp-core`** unless a result shows one is needed (for example, the `trash` crate doesn't build for Android). Any such change is its own task, test-first.
- Three parts, one branch and one PR each, in this order: **A spell-check**, **B import**, **C Android**. A and B run on this PC today. C waits for Gonçalo's install decision (D4).

**Tech Stack:**
- What the repo already uses: TypeScript, Vitest, Rust 2024, Tauri 2.
- New, all **devDependencies or experiment-only**, pinned exactly at the version current when the task runs:
  - a JavaScript Hunspell engine (candidate: `nspell`);
  - a pure-Rust Hunspell engine (candidate: `spellbook`);
  - a small unzip library for ODT (candidate: `fflate`).
- **Before adding any of these, look it up.** Check that it is maintained, that its licence is compatible with MPL-2.0, and that it has no C bindings. For Rust, also check that it builds for Android. Record what you found in the results document. Don't trust names from memory, including the ones in this plan.
- Part C: Android Studio (SDK, NDK, JDK) and `tauri android`, **only if D4 is yes**.

**Spec:**
- `docs/specs/2026-11-06-m1a-walking-skeleton.md`:
  - §1: the Plan 4 row;
  - §5: the Android build is only the technical test;
  - §6: "the three technical tests have written results in `docs/specs/`".
- `docs/specs/pulp-master-design.md`:
  - §2: Hunspell-format dictionaries; "checking engine in the Rust core if JavaScript proves too slow for large dictionaries";
  - §7.5: the five bundled languages; any alphabet;
  - §15.1: import rules (ODT and RTF without Pandoc, the import report, tracked changes);
  - §16: on mobile, save when the app goes to the background;
  - §17: Android uses the system folder picker, with Syncthing for sync;
  - §20: imports are untrusted;
  - §21: every import format is tested against a library of sample files;
  - §27: the two open items this plan settles.

## Global Constraints

- Every new source file starts with `// SPDX-License-Identifier: MPL-2.0`, or `#` instead of `//` for scripts.
- Pin every new dependency to an exact version (`"1.2.3"` / `"=1.2.3"`), as the repo already does.
- Commit with `git commit -s`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `npm run typecheck`, `npm test` and the three CI jobs stay green. Timing assertions never run in CI.
- **Never commit dictionaries.** Their licences vary, and some are GPL or LGPL. A script fetches them into a gitignored folder. A committed lock file records each source URL, SHA-256 hash and licence.
- Sample files and sample text are written for this project and committed under MPL-2.0. Never use Gonçalo's own manuscripts.
- Write each results document in plain language for Gonçalo. It states:
  - the machine and the date;
  - the versions measured and the numbers;
  - the verdict against the pre-agreed rule;
  - the §27 item it settles.
- Update master §27 and §2 **only after Gonçalo agrees** with each verdict (Task 9).

## Decisions taken for this plan

Copy each decision into the description of the PR it applies to. **Confirm** items need Gonçalo's yes at plan review.

- **D1. Spell-check pass rule (Confirm).** Measured on this PC, inside the real Pulp window (WebView2), for each of en-US, es-ES, fr-FR, pt-PT and pt-BR:

  | Measure | Limit | Why |
  |---|---|---|
  | Correctness gate (D1a) | passes | a fast engine that accepts every word must not win |
  | Load a dictionary, cold | ≤ 2 s | happens in the background when a project opens |
  | Check a 100,000-word manuscript | ≤ 2 s | the first full pass after opening |
  | Check one 100-word paragraph (median of 50) | ≤ 10 ms | must fit inside one screen refresh while typing |
  | Suggestions for one misspelled word (worst case) | ≤ 200 ms | the right-click menu must feel instant |
  | Memory added by one loaded dictionary | ≤ 200 MB | Android phones have little memory |

  **Verdict rule:**
  - If the JavaScript engine passes every row for all five languages, the engine stays in JavaScript.
  - Otherwise, if the Rust engine passes every row, the engine moves to Rust. Rust is **timed through a Tauri command**, so the cost of the call from the window to Rust is included.
  - If neither passes, the results document says which rows fail, and the decision goes back to Gonçalo.
- **D1a. Correctness gate.** Each language has a committed word list:
  - about 30 words that must be accepted;
  - about 30 words that must be rejected;
  - 10 misspellings whose expected correction must appear in the top 5 suggestions.

  The lists include accented words, apostrophe words (`l'homme`, `don't`) and capitalised words. The gate passes only if every entry passes.
- **D2. Import pass rule (Confirm).** ODT and RTF are judged separately. Each format has two sample files, one saved by Word and one by LibreOffice. A built-in reader is good enough for a format if, on both samples:
  - every element in the 1a feature list (Task 4) comes through **carried**, which means exactly right;
  - every feature Pulp can't hold yet (tables, footnotes, images, comments, tracked changes, text boxes) is named in the import report, so **nothing is dropped silently**;
  - all non-English text survives exactly after NFC normalisation: Portuguese accents, smart quotes, dashes, Greek, Chinese and Arabic;
  - the output passes `checkDoc` and round-trips through `serializeBody` → `parseBody` unchanged;
  - a 100,000-word file imports in ≤ 5 s.

  If a format fails, it moves to the Pandoc add-on (master §15.1).
- **D3. Android verdict (no pass rule).** The results document answers four questions from what was observed:
  1. Does Pulp build and run?
  2. Does open-and-save work at an app-private path? A project is created and edited, survives the app being killed, and opens on the desktop with no reports and the text unchanged.
  3. Which `Storage` methods map cleanly onto system-granted folder access, and which need a workaround?
  4. What does Milestone 5 need to change?
- **D4. Installing the Android tools (Confirm).** Android Studio, with the SDK, the NDK and its bundled JDK, is a download of several GB and installs outside the repo. Part C needs Gonçalo's yes to this. It also needs his answer on where to test: **his Android phone (with USB debugging) or the emulator**. The emulator needs Windows Hypervisor Platform turned on; Task 8 checks this instead of assuming it. If D4 is no, Part C stops after Task 7, which needs only `rustup`, and the results document says so.
- **D5. Tracked changes.** §15.1 says "the original text is imported", so:
  - text a tracked change deleted is **kept**;
  - text a tracked change inserted is **left out**;
  - each change is listed in the import report.
- **D6. What merges.**
  - Parts A and B merge in full: harnesses, importers, samples and results.
  - Part C merges only its results document and any `pulp-core` fix. The generated Android project (`src-tauri/gen/android`) and the folder-access probe stay on the Part C branch for Milestone 5.
- **D7. No Pandoc.** Pandoc isn't installed, and installing it isn't part of this plan. D2 judges the built-in reader on its own merits.

## Review Focus

Imports read files from strangers (§20), and Android reaches parts of the system the desktop never touches. The task tests don't cover these five cases by default. Each one gets its own test in the task that owns the code:

1. **A zip bomb or a huge ODT** stops with a clear `ImportError('tooLarge')` before it uses much memory. It never hangs or crashes. Test in Task 4.
2. **Very deeply nested RTF** (thousands of `{`) stops with `ImportError('malformed')`, never a stack overflow. Test in Task 4.
3. **RTF text in an old code page** must come out with the right accents. This covers `\ansicpg1252` with `\'e9`, `\ansicpg1250`, `\uN` with `\ucN` skip counts, and negative `\u` values (signed 16-bit). Test in Task 4.
4. **A file that isn't really an ODT** (a renamed `.txt`, an empty file, a password-protected ODT) gives a clear `ImportError` (`notAZip`, `malformed` or `encrypted`), never a half-imported document. Test in Task 4.
5. **Android kills the app mid-save.** The document on disk must be either the old version or the new one, never a mix. Checked by hand in Task 8.

---

## Part A: Spell-check speed

Branch: `m1a-plan-4a-spellcheck`.

### Task 1: Corpus, word splitting and the correctness gate

**Files:**
- Create: `experiments/README.md`. One paragraph saying what `experiments/` is, that the app never imports it, and how to run each harness.
- Create: `experiments/spellcheck/fetch-dicts.mjs`, `experiments/spellcheck/dicts.lock.json`, and `experiments/spellcheck/.gitignore`, which ignores `dicts/`.
- Create: `experiments/spellcheck/corpus/{en-US,es-ES,fr-FR,pt-PT,pt-BR}.txt`. About 1,500 words of original prose each, with ordinary punctuation and about 2% deliberate misspellings.
- Create: `experiments/spellcheck/gate/{lang}.json`: `{ "accept": string[], "reject": string[], "suggest": { [wrong: string]: string } }`
- Create: `experiments/spellcheck/text.ts`, `experiments/spellcheck/gate.ts`, `experiments/spellcheck/text.test.ts`, `experiments/spellcheck/gate.test.ts`
- Modify: `vitest.config.ts`, to add a `node` include for `experiments/**/*.test.ts`.
- Modify: `tsconfig.test.json`, to include `experiments`.

**Interfaces:**
- Produces:
  - `words(text: string, lang: string): string[]`: the word-like segments from `Intl.Segmenter(lang, { granularity: 'word' })`, NFC-normalised.
  - `buildCorpus(text: string, lang: string, target: number): string[]`: exactly `target` words, made by repeating the text's sentences in a seeded shuffled order. The same inputs always give the same output.
  - `interface SpellEngine { correct(word: string): boolean; suggest(word: string): string[] }`
  - `interface Gate { accept: string[]; reject: string[]; suggest: Record<string, string> }`
  - `runGate(engine: SpellEngine, gate: Gate): { passed: boolean; failures: string[] }`. A failure reads, for example, `reject: "teh" was accepted`.
  - `fetch-dicts.mjs` downloads each language's `.aff` and `.dic` files into `experiments/spellcheck/dicts/{lang}.aff|.dic`. It exits non-zero if a SHA-256 hash differs from the lock file.

- [ ] **Step 1:** Write `text.test.ts`:
  - `words('Olá, mundo — l’homme!', 'pt-PT')` returns `['Olá', 'mundo', 'l’homme']`, or whatever `Intl.Segmenter` gives for the apostrophe. Assert the actual behaviour and note it in the results document, because both engines must accept the same tokens.
  - `buildCorpus(text, 'en-US', 1000).length === 1000`, and two calls give deep-equal results.
  - `words` returns NFC text: an NFD `e\u0301` comes back as `é`.
- [ ] **Step 2:** Write `gate.test.ts` with three cases:
  - a fake engine that accepts every word fails the gate with a `reject:` failure;
  - a fake engine that matches a three-entry gate passes;
  - a gate whose expected correction isn't in the top 5 fails with a `suggest:` failure.
- [ ] **Step 3:** Run `npx vitest run experiments/spellcheck`. Expected: FAIL, because the modules don't exist yet.
- [ ] **Step 4:** Implement `text.ts` and `gate.ts`, and update the vitest and tsconfig includes.
- [ ] **Step 5:** Run `npx vitest run experiments/spellcheck` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 6:** Set up the dictionaries:
  1. Look up the five LibreOffice Hunspell dictionaries at a pinned commit of `github.com/LibreOffice/dictionaries`. These are the ones Pulp would bundle.
  2. Record each URL, hash and licence in `dicts.lock.json`.
  3. Write `fetch-dicts.mjs` and run `node experiments/spellcheck/fetch-dicts.mjs`.
  4. Check that `git status` doesn't show `dicts/`.
- [ ] **Step 7:** Write the five corpus files and the five gate files. Every `accept` word must really belong to that language, and every `reject` word must really be wrong. Each misspelling in a corpus should also appear in that language's `reject` list.
- [ ] **Step 8:** Commit: `test(experiments): spell-check corpus, word splitting and correctness gate`

### Task 2: The two engines, wrapped the same way

**Files:**
- Create: `experiments/spellcheck/js-engine.ts`, `experiments/spellcheck/js-engine.test.ts`
- Create: `experiments/spellcheck/fixtures/tiny.aff` and `experiments/spellcheck/fixtures/tiny.dic`. A hand-written dictionary of about 10 words, with one suffix rule and `SET UTF-8`, small enough to read in the test.
- Create: `experiments/spellbench/Cargo.toml`, `experiments/spellbench/src/lib.rs`, `experiments/spellbench/src/bin/spellbench-mem.rs`, `experiments/spellbench/tests/engine.rs`
- Modify: the root `Cargo.toml`, adding `experiments/spellbench` to `members`.

**Interfaces:**
- Consumes: `SpellEngine` (Task 1).
- Produces:
  - TypeScript: `loadJsEngine(aff: string, dic: string): SpellEngine`
  - Rust:
    - `pub struct Engine`
    - `pub fn load(aff: &str, dic: &str) -> Result<Engine, String>`
    - `impl Engine { pub fn check(&self, word: &str) -> bool; pub fn suggest(&self, word: &str) -> Vec<String>; pub fn check_many(&self, words: &[String]) -> Vec<u32> }`. `check_many` returns the indexes of the misspelled words.
  - `spellbench-mem <aff-path> <dic-path>` prints one JSON line: `{"rss_before": bytes, "rss_after": bytes, "load_ms": n}`.

- [ ] **Step 1:** Write `js-engine.test.ts` and `tests/engine.rs`. Both load the `tiny` fixture and assert the same facts:
  - a base word and its suffixed form are correct;
  - a made-up word is wrong;
  - an accented word is correct;
  - the suggestions for a one-letter typo include the right word;
  - (Rust only) `check_many` returns exactly the indexes of the misspelled words.
- [ ] **Step 2:** Run `npx vitest run experiments/spellcheck/js-engine.test.ts` and `cargo test -p spellbench`. Expected: FAIL.
- [ ] **Step 3:** Look up the current JS and Rust Hunspell engines (see Tech Stack) and add them, pinned. Then implement both wrappers and `spellbench-mem`.
- [ ] **Step 4:** Run both test commands again, plus `cargo clippy -p spellbench --all-targets -- -D warnings`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(experiments): JS and Rust spell engines behind one interface`

### Task 3: Benchmark in the real Pulp window, then the verdict

**Files:**
- Modify: `src-tauri/Cargo.toml`, to add the feature `spell-spike = ["dep:spellbench"]`, with `spellbench` as an optional path dependency.
- Create: `src-tauri/src/spell_spike.rs`. It is compiled only under `#[cfg(feature = "spell-spike")]` and registered in `lib.rs` only under that feature.
- Create: `experiments/spellcheck/bench.html`, `experiments/spellcheck/bench.ts`
- Create: `docs/specs/<date>-m1a-test-spellcheck.md`
- Modify: `docs/specs/2026-11-06-m1a-walking-skeleton.md` §1. The Plan 4 row's status reads "A done".

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces three Tauri commands, which exist only with `--features spell-spike`:
  - `spike_spell_load(aff_path: String, dic_path: String) -> Result<u64, String>`, which returns the load time in ms;
  - `spike_spell_check(words: Vec<String>) -> Vec<u32>`;
  - `spike_spell_suggest(word: String) -> Vec<String>`.

- [ ] **Step 1:** Write a `spell_spike` unit test in Rust. It loads the `tiny` fixture, checks `["word", "wrnog"]`, and expects `[1]`.
- [ ] **Step 2:** Run `cargo test -p pulp --features spell-spike spell_spike`. Expected: FAIL.
- [ ] **Step 3:** Implement the commands. Keep the loaded engine in Tauri-managed state behind a `Mutex<Option<Engine>>`.
- [ ] **Step 4:** Run `cargo test -p pulp --features spell-spike`. Then run `cargo clippy -p pulp --all-targets -- -D warnings` **without** the feature, to show the default build is unchanged. Expected: PASS.
- [ ] **Step 5:** Write `bench.ts`. For each language:
  1. Run the gate on both engines: JS directly, Rust through the commands. An engine that fails the gate is marked failed. Its timings are still reported but don't count.
  2. For both engines, measure each row of D1:
     - the cold load;
     - the 100,000-word corpus checked in one call (for Rust, one `spike_spell_check` call);
     - 50 runs of a 100-word paragraph, reporting the median and the worst;
     - `suggest` for every misspelled word, reporting the median and the worst.

     JS memory is the change in `performance.memory.usedJSHeapSize` across the load. Rust memory comes from `spellbench-mem`.
  3. Show all the results as one JSON block on the page.
- [ ] **Step 6:** Run the benchmark:
  1. Run `npm run tauri dev -- --features spell-spike`.
  2. In the Pulp window, open the developer tools and go to `http://localhost:1420/experiments/spellcheck/bench.html`.
  3. Run the benchmark three times and keep the median of each figure.
  4. For each language, run `cargo run -p spellbench --release --bin spellbench-mem -- <aff> <dic>`.
- [ ] **Step 7:** Write the results document:
  - the question;
  - the machine: CPU, RAM, Windows build and WebView2 version;
  - the engine versions, with their licences and whether they build for Android;
  - the gate results;
  - one table per language, with a row for each D1 measure and columns for JS, Rust and the limit;
  - the verdict under D1's rule;
  - the limits of the test:
    - WebKit on macOS and Linux was not measured;
    - Android was not measured (re-run in Part C if D4 is yes);
    - the corpus is repeated text.
- [ ] **Step 8:** Run `npm run typecheck` and `npm test`. Commit: `docs(specs): spell-check technical test results`. Push and open PR A.

---

## Part B: ODT and RTF import quality

Branch: `m1a-plan-4b-import`.

### Task 4: Sample library and importer shells, with the safety limits

**Files:**
- Create: `experiments/import/samples/make-samples.ps1`. It drives Word through COM and LibreOffice in headless mode (`C:\Program Files\LibreOffice\program\soffice.exe`). It is run by hand, on this PC only.
- Create (generated, then committed): `experiments/import/samples/{word,lo}.{odt,rtf}` and `samples/master.docx`
- Create: `experiments/import/samples/expected.md`, the exact Pulp Markdown body a perfect importer produces.
- Create: `experiments/import/samples/expected-report.json`, the report items a perfect importer produces.
- Create: `experiments/import/types.ts`, `experiments/import/odt.ts`, `experiments/import/rtf.ts`, `experiments/import/odt.test.ts`, `experiments/import/rtf.test.ts`
- Create: `experiments/import/samples/.gitignore`, which ignores `long-*`.

**Interfaces:**
- Produces:
  - `interface ReportItem { kind: 'table' | 'footnote' | 'image' | 'comment' | 'trackedChange' | 'textBox' | 'other'; detail: string; treatment: 'degraded' | 'lost' }`
  - `interface ImportResult { doc: PulpDoc; report: ReportItem[] }`
  - `class ImportError extends Error { code: 'notAZip' | 'encrypted' | 'tooLarge' | 'malformed' }`
  - `interface Limits { maxUncompressedBytes: number; maxEntries: number; maxDepth: number }`
  - `DEFAULT_LIMITS: Limits = { maxUncompressedBytes: 200 * 1024 * 1024, maxEntries: 10_000, maxDepth: 200 }`
  - `importOdt(bytes: Uint8Array, limits?: Limits): ImportResult`
  - `importRtf(bytes: Uint8Array, limits?: Limits): ImportResult`
  - `make-samples.ps1 [-Long]` builds the four samples from one master document. With `-Long`, it also writes `long-{word,lo}.{odt,rtf}`: the same content repeated to about 100,000 words.

**The master document contains, in this order** (this is the "1a feature list" in D2):
- Heading 1, Heading 2 and Heading 3, made with Word's built-in heading styles. Use the style constants, not the style names, because the names change with the language Word runs in.
- Paragraphs with bold, italic, underline, strike, subscript and superscript, each alone and in combination.
- A line break inside a paragraph.
- A bullet list nested two deep, and a numbered list starting at 3.
- A quote paragraph, in Word's built-in Quote style.
- Portuguese text with accents, smart quotes and an em dash, plus short runs of Greek, Chinese and Arabic.

After those come the things Pulp can't hold yet: a 2×2 table, a footnote, an inline image, a comment, a tracked insertion, a tracked deletion and a text box.

- [ ] **Step 1:** Make the samples:
  1. Write `make-samples.ps1` and run it.
  2. Open each output in Word or LibreOffice and check that the features listed above are present.
  3. Write `expected.md` by hand from the spec rules.
  4. Write `expected-report.json`, with one item for each feature in the second list. Tracked changes follow D5.
  5. Commit the samples.
- [ ] **Step 2:** Write the safety tests in `odt.test.ts` and `rtf.test.ts`. They come from Review Focus items 1–4. Build each input from bytes inside the test, not from the sample files.
  - **ODT, oversized:** a zip with one entry declaring more than `maxUncompressedBytes` throws `tooLarge`. Use a small `limits` value so the test stays fast.
  - **ODT, too many entries:** a zip with `maxEntries + 1` entries throws `tooLarge`.
  - **ODT, not a zip:** empty bytes or plain text throw `notAZip`.
  - **ODT, no content:** a zip without `content.xml` throws `malformed`.
  - **ODT, encrypted:** a `META-INF/manifest.xml` containing `manifest:encryption-data` throws `encrypted`.
  - **RTF, too deep:** `'{'.repeat(5000)` throws `malformed`, with no stack overflow.
  - **RTF, missing header:** input that doesn't start with `{\rtf` throws `malformed`.
  - **RTF, code pages and Unicode:**
    - `{\rtf1\ansi\ansicpg1252 caf\'e9}` gives a paragraph reading `café`;
    - `\ansicpg1250` with `\'9a` gives `š`;
    - `\uc1\u233?` gives `é`, with the `?` skipped;
    - `\u-3913?` gives U+F0B7.
- [ ] **Step 3:** Run `npx vitest run experiments/import`. Expected: FAIL.
- [ ] **Step 4:** Add the unzip library (look it up first). Implement the shells: the input checks, the limits, walking the zip and the RTF groups, and plain paragraphs only.
- [ ] **Step 5:** Run `npx vitest run experiments/import`. Expected: PASS.
- [ ] **Step 6:** Commit: `feat(experiments): ODT/RTF import shells with safety limits and sample library`

### Task 5: Carry the 1a elements and report the rest

**Files:**
- Modify: `experiments/import/odt.ts`, `experiments/import/rtf.ts` and their tests
- Create: `experiments/import/score.ts`, `experiments/import/score.test.ts`

**Interfaces:**
- Consumes: Task 4; `normalizeDoc`, `checkDoc`, `serializeBody` and `parseBody` from `src/markdown`.
- Produces:
  - `toBody(r: ImportResult): string` runs `checkDoc`, then returns `serializeBody(normalizeDoc(doc))`.
  - `scoreAgainst(body: string, expected: string): { missing: string[]; extra: string[] }` compares the two bodies block by block, at the top level.

- [ ] **Step 1:** Write the element tests:
  1. For each element in the 1a feature list, write one small test per format. Build the smallest ODT XML or RTF that contains the element, then assert the `PulpDoc` the importer returns, using `src/markdown/test-builders.ts`.
  2. Write one test per report item (table, footnote, image, comment, tracked insertion, tracked deletion, text box) that asserts its `ReportItem`. Follow D5. Keep table cell text as plain paragraphs, with `treatment: 'degraded'`.

  The tests must also cover:
  - ODT style inheritance: an automatic style whose `style:parent-style-name` is bold.
  - The quote style under both its LibreOffice name ("Quotations") and its Word export name. Read the actual names from the samples.
  - RTF headings, found through `\outlinelevel` or the name in `\stylesheet`.
  - RTF lists, found through `\ls`/`\ilvl` and through `\pntext`.
  - NFC normalisation of every text run, as `normalizeText` does.
- [ ] **Step 2:** Write `score.test.ts`. `scoreAgainst` of two identical bodies returns empty lists. A missing paragraph appears in `missing`, and an added one in `extra`.
- [ ] **Step 3:** Run `npx vitest run experiments/import`. Expected: FAIL.
- [ ] **Step 4:** Implement one element at a time until each test passes. Run `npx vitest run experiments/import` after each element.
- [ ] **Step 5:** Run `npm run typecheck` and `npm test`. Expected: PASS.
- [ ] **Step 6:** Commit: `feat(experiments): ODT/RTF importers carry 1a elements and report the rest`

### Task 6: Score the samples, then the verdict

**Files:**
- Create: `experiments/import/quality.ondemand.test.ts`. It is skipped unless `PULP_ONDEMAND=1` is set, using `test.runIf(process.env.PULP_ONDEMAND === '1')`, so CI never runs it.
- Create: `docs/specs/<date>-m1a-test-odt-rtf-import.md`
- Modify: `docs/specs/2026-11-06-m1a-walking-skeleton.md` §1. The Plan 4 row's status reads "A, B done".

- [ ] **Step 1:** Write `quality.ondemand.test.ts`. For each of the four samples:
  1. run `toBody`;
  2. print `scoreAgainst(body, expected.md)`;
  3. compare the report with `expected-report.json`;
  4. check that `parseBody(body)` serialises back to `body`.

  For the `long-*` files, print the import time.
- [ ] **Step 2:** Run `powershell experiments/import/samples/make-samples.ps1 -Long`, then `$env:PULP_ONDEMAND='1'; npx vitest run experiments/import/quality.ondemand.test.ts`.
- [ ] **Step 3:** Write the results document:
  - one table per format, with a row for each feature-list element and each report item, and a column for each sample; each cell reads carried, degraded or lost;
  - the non-English text check;
  - the round-trip check;
  - the 100,000-word timing;
  - the verdict for ODT and the verdict for RTF, under D2;
  - for 1b, the list of items the import report must name;
  - the limits of the test:
    - two producers per format;
    - samples made on Windows only;
    - only what Word and LibreOffice write today.

  If a third-party library was also tried, give it its own column.
- [ ] **Step 4:** Run `npm run typecheck` and `npm test`. Commit: `docs(specs): ODT/RTF import technical test results`. Push and open PR B.

---

## Part C: Android open-and-save

Branch: `m1a-plan-4c-android`. If D4 is no, only Task 7 runs.

### Task 7: Does the Rust side build for Android?

- [ ] **Step 1:** Run `rustup target add aarch64-linux-android`, then:
  - `cargo check -p pulp-core --target aarch64-linux-android`
  - `cargo tree -p pulp-core --target aarch64-linux-android -e normal`

  Look for the `trash` crate, and for crates that need a C compiler or OpenSSL (for example, through `jsonschema`'s default features). Record every error word for word. Without the NDK, crates with C build scripts fail at this step, so record which ones they are.
- [ ] **Step 2:** If `pulp-core` fails for a reason the NDK won't fix (for example, `trash` has no Android support), fix it as a separate test-first change:
  1. Write a test asserting that on Android, `discard` falls back to permanent removal plus the existing history copy. Gate the test with `#[cfg(target_os = "android")]`. It can only run on a device, so also unit-test the selection function on the desktop.
  2. Run the test and watch it fail.
  3. Make the smallest change: `trash` becomes a `cfg(not(target_os = "android"))` dependency.
  4. Run the `pulp-core` test suite.

  If `jsonschema` pulls in a network client, turn off its default features, and keep the `pulp-core` schema tests passing. Commit each fix as `fix(core): …`.
- [ ] **Step 3:** If D4 is no:
  1. Write `docs/specs/<date>-m1a-test-android.md` with these findings and the note "not run on a device: tools not installed".
  2. Commit, push and open PR C.
  3. Stop here.

### Task 8: On a device: build, open-and-save, and the folder-access probe

**Prerequisites (D4 yes):**
- Android Studio, with its SDK, NDK and platform tools.
- `JAVA_HOME` set to Android Studio's bundled JBR, plus `ANDROID_HOME` and `NDK_HOME`.
- The four Rust Android targets, as Tauri's Android prerequisites page lists them at the time.
- For the emulator, run `Get-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform`. If the feature isn't enabled, ask Gonçalo before enabling it, because it needs a restart.

**Files:**
- These stay on this branch (D6):
  - `src-tauri/gen/android/**`, generated by `npm run tauri android init`;
  - `src-tauri/src/android_probe.rs`, compiled only for `target_os = "android"`.
- Create (merged): `docs/specs/<date>-m1a-test-android.md`

- [ ] **Step 1: Build and launch.** Run `npm run tauri android dev` on the phone or the emulator. Record whether the first-launch screen appears, and what happens when you tap "Choose folder". The dialog plugin's folder picker may not exist on Android: look it up and record what you find.
- [ ] **Step 2: Open-and-save at an app-private path.** Add a temporary Android-only fallback: if the folder picker gives no path, use `app_data_dir()/Library`. Then, on the device:
  1. create a Library and a project;
  2. type three sentences;
  3. wait 3 s, then kill the app from the recent-apps screen;
  4. reopen it and check the text;
  5. type again, then kill the app **within 1 s of typing** (Review Focus 5);
  6. run `adb pull` to copy the Library folder to this PC, and open it in desktop Pulp.

  Record whether any report appears, whether the text is identical, and whether any file is half-written.
- [ ] **Step 3: The folder-access probe.**
  1. Look up the current Tauri plugin that gives access to a folder chosen with the system picker (Android's "open document tree"), and pin it.
  2. Write `android_probe.rs` with one command, `android_storage_probe() -> Vec<ProbeRow>`, where `ProbeRow { op: String, result: String }`. The command asks for a folder, then tries the system-folder equivalent of each `Storage` method in turn:
     - `read`;
     - `write_atomic`: write a temporary file, then replace the target. Does replacing an existing name work, and is it atomic?
     - `list`, `create_dir_all`, `rename` (including onto an existing name), `remove_file`, `remove_dir` and `exists`;
     - `discard`.
  3. Display the rows. Run the probe on the device against a folder in Documents.
- [ ] **Step 4:** If D1's verdict was close, run `bench.html` (Task 3) on the device as well, and add those numbers to the spell-check results document.
- [ ] **Step 5:** Write the results document:
  - the answers to the four D3 questions;
  - the probe table, marking each `Storage` method clean, workaround or impossible, with any workaround described;
  - recommendations for Milestone 5:
    - how `Storage` should work on top of system folder access;
    - how saving when the app goes to the background (§16) will hook in;
    - whether "all files access" is ever needed. Google Play restricts it, so it is a fallback only.
- [ ] **Step 6:** Finish the branch:
  1. Revert the temporary fallback from Step 2 on this branch.
  2. Commit and push.
  3. Open PR C against `main` with only the results document and any `pulp-core` fix. If needed, cherry-pick them onto a branch from `main` (D6).

---

## Task 9: Record the decisions

Do this after Gonçalo has read each results document and agreed or disagreed with its verdict.

- [ ] **Step 1:** In `docs/specs/pulp-master-design.md`:
  - replace the two §27 items with the decisions, each linking its results document;
  - update the spell-check engine sentence in §2 and the ODT/RTF sentence in §15.1 to match.
- [ ] **Step 2:** In `docs/specs/2026-11-06-m1a-walking-skeleton.md` §1, set the status of rows 3a, 3b and 4 to "Done".
- [ ] **Step 3:** Commit: `docs(specs): record Milestone 1a technical test decisions`. Open a PR.
