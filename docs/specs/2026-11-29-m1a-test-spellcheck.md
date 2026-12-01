<!-- SPDX-License-Identifier: MPL-2.0 -->
# Milestone 1a technical test: spell-check engine

Date: 2026-11-29. Plan 4, Part A. Status: measured; decided by Gonçalo on 2026-11-29: spell-check runs in Rust (see "Decision").

## Summary in plain language

**The question.** Should Pulp's spell-checker run in JavaScript (inside the editor window) or in Rust (the app's engine, reached through a command)?

**What we did.** We loaded the real dictionaries for English (US), Spanish, French, Portuguese (Portugal) and Portuguese (Brazil) into both engines, inside the real Pulp window on this PC. Each engine had to pass a small correctness check first, then we timed it on a 100,000-word text, on a 100-word paragraph (as happens while typing), and on suggestions for misspelled words. Everything was run three times, and the middle value is reported.

**What we found.**
- **JavaScript is too slow at suggestions.** Offering corrections for one misspelled word took 2 to 8 seconds in the worst case, in every language. The limit is 0.2 seconds. Checking words is fast in JavaScript. It also gave wrong answers in two languages: French (a correction it should offer was missing) and Portuguese (Portugal) (it accepted a misspelled word).
- **Rust is fast enough everywhere.** The slowest suggestion was 0.136 seconds (limit 0.2). Loading a dictionary took under 0.07 seconds (limit 2). Checking 100,000 words took under 0.4 seconds (limit 2). Checking a paragraph took about 1 millisecond (limit 10). Memory added was at most 23 MB (limit 200).
- **One correctness entry fails for Rust, and for JavaScript too.** The Portuguese (Portugal) check expects `pasteis` (without the accent) to be rejected. Both engines accept it, because the dictionary itself allows it. This looks like a problem with that one entry or with the dictionary, not with Rust.

**Verdict, strictly under the rules in the plan.** Neither engine passes every row, so the rules say the decision goes back to Gonçalo. These rules are the thresholds proposed in the plan, pending Gonçalo's confirmation. Rust fails only that single Portuguese (Portugal) entry and passes every speed and memory row. JavaScript fails the suggestions row in all five languages and two correctness checks. The numbers point clearly to Rust. The open decision is what to do about `pasteis`.

## 1. The question

D1 in the plan asks: on this PC, inside the real Pulp window, does the JavaScript engine pass every row of the rule for all five languages? If so, spell-check stays in JavaScript. If not, does the Rust engine pass every row, with Rust timed through a Tauri command so the cost of the call from the window to Rust is included? If neither passes, this document says which rows fail.

The rows (the limits are the thresholds proposed in the plan, pending Gonçalo's confirmation):

| Row | Limit |
|---|---|
| Correctness check | passes |
| Load a dictionary, cold | 2 s or less |
| Check a 100,000-word manuscript | 2 s or less |
| Check one 100-word paragraph (median of 50) | 10 ms or less |
| Suggestions for one misspelled word (worst case) | 200 ms or less |
| Memory added by one loaded dictionary | 200 MB or less |

## 2. The machine

| Item | Value |
|---|---|
| Processor | 12th Gen Intel Core i7-12700KF (12 cores, 20 threads) |
| Memory | 31.8 GB |
| Windows | Windows 11 Home, version 10.0.26200 (build 26200) |
| WebView2 runtime | 158.0.4370.45 |
| Power plan, battery, other programs running | not determined |

How it was run. The real Pulp app was started with `npm run tauri dev -- --release --features spell-spike`. This is a **release** build of the Rust side, because that is what users would get (a debug build would make Rust look many times slower than it is). The page was served by the Vite development server, not a production bundle. The window opened the benchmark page itself (setting `PULP_SPIKE_BENCH=1`), ran everything, and saved a result file. The app was killed after each of three launches.

## 3. The engines

| | typo-js (JavaScript) | nspell (JavaScript) | spellbook (Rust) |
|---|---|---|---|
| Version | 2.0.0 | 2.1.5 | 0.4.2 |
| Licence | BSD-3-Clause (compatible, dev-only) | MIT | MPL-2.0 |
| Last release | 2026-11-16 (5 releases in 2026) | 2021-01-17 | 2026-06-03 |
| Maintenance | active, single maintainer | effectively dormant | Helix editor organisation; repository pushed 2026-07-11, not archived, about 516k downloads |
| Pure language, no C parts | yes (TypeScript, no dependencies) | yes | yes (pure Rust, small dependencies only) |
| Builds for Android | not applicable (runs in the web view) | not applicable | **not verified**: no Android tools installed. No platform-specific code, no C code, usable without the standard library, so it is expected to build. Re-check in Part C if the Android decision (D4) is yes. |
| Used in this test | yes | **rejected**: it crashes loading both Portuguese dictionaries (`RangeError: Too many properties to enumerate`) | yes |

Also looked at and rejected: espells 0.4.1 (MPL-2.0, stale since 2022, does not import under Node) and hunspell-wasm / nodehun (they wrap the C Hunspell library).

The dictionaries are the LibreOffice dictionaries, pinned to one commit (`dicts.lock.json`) and not stored in the repository. The licences are: en-US SCOWL permissive licence; es-ES GPL-3.0-or-later, LGPL-3.0-or-later or MPL-1.1+ (choice); fr-FR MPL-2.0; pt-PT GPL-2.0, LGPL-2.1 or MPL-1.1 (any of the three); pt-BR LGPL-3.0 and MPL.

How typo-js differs: it keeps word stems and removes endings when a word is looked up. Loading it is cheap, and the cost moves to checking and suggesting. The figures below time all of it.

## 4. The correctness check

Each language has a committed list of about 30 words that must be accepted, about 30 that must be rejected, and 10 misspellings whose correction must be among the top 5 suggestions. The check passes only if every entry passes. It was run on both engines, the same way in all three launches (same result every time).

| Language | JavaScript (typo-js) | Rust (spellbook) |
|---|---|---|
| en-US | pass | pass |
| es-ES | pass | pass |
| fr-FR | **fail**: `semaine` is not among the top 5 suggestions for `semain` | pass |
| pt-PT | **fail**: `pasteis` was accepted | **fail**: `pasteis` was accepted |
| pt-BR | pass | pass |

An engine that fails the check is marked failed. Its timings are still shown, but they do not count.

About `pasteis` (pt-PT): the check expects this unaccented form to be rejected, since the correct plural of "pastel" is `pastéis`. Both engines accept it. The dictionary entry for `pastel` carries a rule that produces `pasteis`, so the dictionary itself allows it (this reading of the dictionary file was not confirmed in a third engine). The entry was not changed, because the rules are fixed before measuring. It needs Gonçalo's decision (see "Verdict").

## 5. Results per language

Each figure is the middle value of the three launches. "pass" or "FAIL" refers to the limit. For Rust, every call went through a Tauri command, so the cost of the call is included.

Notes that apply to all five tables:
- **JavaScript load** is the time to build the engine from the dictionary text already in memory. **Rust load** is the whole command: reading the files, building, and the call. The Rust figure is therefore the more demanding of the two.
- **Paragraph:** 50 different 100-word paragraphs from the text. The JavaScript medians show as 0.00 or 0.10 ms because the browser timer is coarse (about 0.1 ms); read "under 0.1 ms".
- **Suggestions:** the text has between 25 and 33 distinct words the dictionary rejects (listed in each table). Rust was timed on all of them. typo-js is so slow that it was timed on the **first 25** only, with a one-minute stop in case it got worse. So the JavaScript worst case is a floor: with all words, it could only be higher. Medians for JavaScript are odd (some are near zero while the worst case is seconds) because typo-js answers some words instantly and others very slowly. Only the worst case counts for the limit.
- **Memory for JavaScript** is the change in the browser's reported heap size around loading. This measure turned out too coarse to trust: it read 0 for three languages and 25 MB and 48 MB for the other two (from 23 to 49 MB across launches for pt-BR). It is shown, but treat it as unmeasured. **Memory for Rust** comes from a separate run of the `spellbench-mem` tool (three runs per language, stable to within 0.1 MB). Its starting figure is taken after the dictionary files are read into memory, so the difference is the engine only. It is not measured inside the window.

### en-US (30 distinct rejected words in the text; 1,685 rejected word occurrences, same count in both engines)

| Measure | Limit | JavaScript | Rust |
|---|---|---|---|
| Correctness check | passes | pass | pass |
| Load, cold | 2 s | 29 ms (pass) | 14 ms (pass) |
| 100,000 words | 2 s | 17 ms (pass) | 37 ms (pass) |
| 100-word paragraph, median | 10 ms | under 0.1 ms (pass) | 0.8 ms (pass) |
| 100-word paragraph, worst of 50 | (for information) | 0.1 ms | 1.2 ms |
| Suggestions, worst case | 200 ms | 2,067 ms (**FAIL**) | 21 ms (pass) |
| Suggestions, median | (for information) | 338 ms | 14 ms |
| Memory added | 200 MB | 0 MB read (unreliable) | 2.3 MB (pass) |

### es-ES (28 distinct rejected words; 1,906 occurrences, same in both)

| Measure | Limit | JavaScript | Rust |
|---|---|---|---|
| Correctness check | passes | pass | pass |
| Load, cold | 2 s | 38 ms (pass) | 13 ms (pass) |
| 100,000 words | 2 s | 37 ms (pass) | 87 ms (pass) |
| 100-word paragraph, median | 10 ms | under 0.1 ms (pass) | 0.9 ms (pass) |
| 100-word paragraph, worst of 50 | (for information) | 0.2 ms | 1.7 ms |
| Suggestions, worst case | 200 ms | 4,340 ms (**FAIL**) | 42 ms (pass) |
| Suggestions, median | (for information) | 169 ms | 13 ms |
| Memory added | 200 MB | 0 MB read (unreliable) | 5.8 MB (pass) |

### fr-FR (25 distinct rejected words; 1,766 occurrences, same in both)

| Measure | Limit | JavaScript (failed the check; does not count) | Rust |
|---|---|---|---|
| Correctness check | passes | **FAIL** | pass |
| Load, cold | 2 s | 54 ms | 19 ms (pass) |
| 100,000 words | 2 s | 73 ms | 137 ms (pass) |
| 100-word paragraph, median | 10 ms | 0.1 ms | 0.9 ms (pass) |
| 100-word paragraph, worst of 50 | (for information) | 0.2 ms | 1.4 ms |
| Suggestions, worst case | 200 ms | 6,659 ms (FAIL) | 92 ms (pass) |
| Suggestions, median | (for information) | 0 ms | 62 ms |
| Memory added | 200 MB | 25 MB read (unreliable) | 5.7 MB (pass) |

### pt-PT (33 distinct rejected words; 2,358 occurrences, same in both)

| Measure | Limit | JavaScript (failed the check; does not count) | Rust (failed the check; see section 4) |
|---|---|---|---|
| Correctness check | passes | **FAIL** | **FAIL** (`pasteis`) |
| Load, cold | 2 s | 25 ms | 10 ms (pass) |
| 100,000 words | 2 s | 24 ms | 65 ms (pass) |
| 100-word paragraph, median | 10 ms | under 0.1 ms | 0.9 ms (pass) |
| 100-word paragraph, worst of 50 | (for information) | 0.1 ms | 1.4 ms |
| Suggestions, worst case | 200 ms | 7,750 ms (FAIL) | 22 ms (pass) |
| Suggestions, median | (for information) | 311 ms | 7.6 ms |
| Memory added | 200 MB | 0 MB read (unreliable) | 2.6 MB (pass) |

### pt-BR (28 distinct rejected words; 2,184 occurrences, same in both)

| Measure | Limit | JavaScript | Rust |
|---|---|---|---|
| Correctness check | passes | pass | pass |
| Load, cold | 2 s | 205 ms (pass) | 62 ms (pass) |
| 100,000 words | 2 s | 101 ms (pass) | 396 ms (pass) |
| 100-word paragraph, median | 10 ms | 0.1 ms (pass) | 1.4 ms (pass) |
| 100-word paragraph, worst of 50 | (for information) | 0.3 ms | 2.7 ms |
| Suggestions, worst case | 200 ms | 4,728 ms (**FAIL**) | 136 ms (pass) |
| Suggestions, median | (for information) | 0.1 ms | 16 ms |
| Memory added | 200 MB | 48 MB read (unreliable) | 22.9 MB (pass) |

Raw result files (one per launch, not committed: `experiments/spellcheck/results/` is ignored): `20261129T180828.json`, `20261129T181144.json`, `20261129T181458.json`. All three agree closely; the largest differences were a few extra milliseconds in some Rust loads.

## 6. Verdict

Under D1's rule, against the thresholds proposed in the plan, pending Gonçalo's confirmation:

1. **JavaScript does not pass.** The suggestions row fails in all five languages (2.1 s to 7.8 s against 0.2 s), and the correctness check fails in French and Portuguese (Portugal). Everything else it does well; the only problem is suggestions.
2. **Rust passes every speed and memory row in all five languages**, and the correctness check in four of five. It fails the Portuguese (Portugal) check on one entry, `pasteis`, which JavaScript also fails and which the dictionary itself allows.
3. **So, read strictly, neither engine passes, and the decision goes back to Gonçalo.**

What the decision needs. The numbers point to Rust: it passes everything except one correctness entry that both engines fail. The open question is that entry. Options for Gonçalo:
- drop `pasteis` from the check, on the grounds that the dictionary's own rule accepts it; or
- keep it and accept that the Portuguese (Portugal) dictionary will let that one misspelling through, or fix it with a small Pulp-side exception list.

Neither option changes the speed result. The rules and the check were not edited after the numbers came in.

### Decision

On 2026-11-29 Gonçalo decided that spell-check runs in Rust (spellbook, reached through a Tauri command). The `pasteis` entry is left as a known limit of the Portuguese (Portugal) dictionary for now; whether to drop it from the check or add a Pulp-side exception is still open. The thresholds themselves are still the ones proposed in the plan.

## 7. Limits of this test

- **Only Windows was measured.** WebKit (the web view on macOS and Linux) was not measured, so the JavaScript timings could be different there. The Rust figures should be close, since Rust does not depend on the web view, apart from the cost of the call.
- **Android was not measured.** Phones are slower and have less memory. If the Android decision (D4) is yes, re-run the benchmark there in Part C; the Rust memory row (largest 23 MB, limit 200 MB) has a lot of room.
- **The text is repeated.** The 100,000-word text is made by repeating a short sample text in shuffled order, so real manuscripts, with more variety, may behave a little differently (more different words to look up).
- **JavaScript suggestions were timed on a sample** (first 25 distinct rejected words, from 25 to 33 available), because typo-js is so slow. The true worst case is at least as bad as shown.
- **JavaScript memory was not measured reliably** (browser heap figures are coarse). It does not change the verdict.
- **Rust memory** is measured in a separate tool, not inside the window. The window's own overhead for the Rust command is small and not counted.
- **Rust load time includes reading the files**; JavaScript load time does not (the files had been fetched already). This favours JavaScript if anything.
- **Suggestions for words typed while writing** were not tested on partial words; only on the words the dictionary rejects in the sample text.
- The Rust side was built in release mode. A debug build would be many times slower; do not judge the app by `cargo run` without `--release`.
- The unaccented-word and one-entry findings above come from the committed check lists written earlier in this plan; they have not been reviewed by a native Portuguese speaker.
