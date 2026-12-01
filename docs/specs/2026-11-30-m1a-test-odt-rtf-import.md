<!-- SPDX-License-Identifier: MPL-2.0 -->
# Milestone 1a technical test: ODT and RTF import quality

Date: 2026-11-30. Plan 4, Part B. Status: done. Gonçalo confirmed the thresholds and the ODT reading on 2026-12-01 (see "Verdict").

## Summary in plain language

**The question.** Pulp wants to open `.odt` files (LibreOffice and Word's open format) and `.rtf` files (an older format almost every word processor can save) with its own small readers, with no outside program such as Pandoc. Are the readers good enough, or does a format need the Pandoc add-on?

**What we did.** We wrote one test document containing everything Pulp holds today (three heading levels, bold, italic, underline, strikethrough, subscript, superscript, a line break, a nested bullet list, a numbered list starting at 3, a quote, and Portuguese, Greek, Chinese and Arabic text). It also contained the things Pulp cannot hold yet: a table, a footnote, a picture, a comment, a tracked insertion, a tracked deletion and a text box. Word saved it as `.odt` and `.rtf`. LibreOffice converted the same document to `.odt` and `.rtf`. That gives two files per format. We ran each file through Pulp's reader and compared the result with an answer written by hand beforehand.

**What we found.**
- **Three of the four files came out exactly right**: LibreOffice's `.odt`, LibreOffice's `.rtf` and Word's `.rtf`. Every formatting feature was correct, all non-English text was identical, and every feature Pulp cannot hold yet was named in the import report.
- **Word's `.odt` came out right except for one paragraph, and the cause is Word, not Pulp.** When Word saves as ODT it throws away tracked changes before Pulp ever sees the file: the deleted words are gone and the inserted words are plain text. Pulp cannot report or recover what the file does not contain. In practice, anyone who saves from Word as ODT loses their tracked changes, and the import report in Milestone 1b cannot bring them back.
- **Speed is fine.** A file of about 78,000 words (a little under the 100,000 in the rule) imported in 0.4 to 2.0 seconds. Scaled up to 100,000 words, that estimate is 0.5 to 2.6 seconds, against a limit of 5.
- **The saved text reads back unchanged.** For all four files, writing the result out and reading it in again gave exactly the same text.

**Verdict (thresholds decided 2026-12-01).** RTF passes. ODT passes on what its files actually contain, with the Word tracked-changes loss recorded as a known limitation of Word's export rather than a failure of Pulp's reader. Neither format needs the Pandoc add-on on this evidence. The readers were also hardened against damaged or hostile files (see section 9).

## 1. The question

D2 in the plan judges ODT and RTF separately. A built-in reader is good enough for a format if, on both of its samples (one saved by Word, one by LibreOffice):

- every element in the 1a feature list comes through **carried** (exactly right);
- every feature Pulp cannot hold yet (tables, footnotes, images, comments, tracked changes, text boxes) is named in the import report, so nothing is dropped silently;
- all non-English text survives exactly after NFC normalisation (Portuguese accents, smart quotes, dashes, Greek, Chinese, Arabic);
- the output passes `checkDoc` and round-trips through `serializeBody` and `parseBody` unchanged;
- a 100,000-word file imports in 5 seconds or less.

If a format fails, it moves to the Pandoc add-on. Gonçalo confirmed these thresholds on 2026-12-01. Per D5, text a tracked change deleted is kept, text a tracked change inserted is left out, and each change is listed in the import report.

## 2. The machine and the method

| Item | Value |
|---|---|
| Processor | 12th Gen Intel Core i7-12700KF (12 cores, 20 threads) |
| Memory | 31.8 GB |
| Windows | Windows 11 Home, version 10.0.26200 (build 26200) |
| Node | v26.13.1 (vitest 5.0.5, jsdom) |
| Word | installed, Portuguese interface, driven through COM |
| LibreOffice | installed, driven headless |

How the files were made: `experiments/import/samples/make-samples.ps1` builds `master.docx` in Word, saves `word.odt` and `word.rtf` from Word, and has LibreOffice convert `master.docx` to `lo.odt` and `lo.rtf`. The answer keys are `expected.md` and `expected-report.json`, written by hand from the spec rules. The scoring test is `experiments/import/quality.ondemand.test.ts`. It only runs when `PULP_ONDEMAND=1` is set, so CI never runs it. For each sample it imports the file, builds the Pulp body, compares it block by block with `expected.md`, compares the import report with `expected-report.json` as a set (the importers list items in document order, the key lists the insertion first), and checks the round trip.

Cell words used in the tables below:
- **carried**: exactly as in the answer key.
- **degraded**: kept in a simpler form, and named in the report.
- **lost**: left out, and named in the report.
- **lost (by Word's export, before Pulp sees the file)**: the file itself holds no trace of it.

## 3. ODT results

Samples: `word.odt` (saved by Word) and `lo.odt` (converted by LibreOffice).

### 3.1 The 1a feature list

| Element | word.odt | lo.odt |
|---|---|---|
| Heading 1, 2 and 3 | carried | carried |
| Bold, italic, underline, strike, subscript, superscript, and the combinations | carried | carried |
| Line break inside a paragraph | carried | carried |
| Bullet list nested two deep | carried | carried |
| Numbered list starting at 3 | carried | carried |
| Quote paragraph | carried | carried |
| Portuguese text (accents, smart quotes, em dash) | carried | carried |
| Greek, Chinese and Arabic runs | carried | carried |

### 3.2 What Pulp cannot hold yet (the import report)

| Item | Expected report entry | word.odt | lo.odt |
|---|---|---|---|
| Table (2x2) | degraded: cell text kept as plain paragraphs | degraded, named | degraded, named |
| Footnote | lost | lost, named | lost, named |
| Inline image | lost | lost, named | lost, named |
| Comment | lost | lost, named | lost, named |
| Tracked insertion | lost (text left out) | lost (by Word's export, before Pulp sees the file) | lost, named |
| Tracked deletion | degraded (original text kept) | lost (by Word's export, before Pulp sees the file) | degraded, named |
| Text box | degraded: kept as a plain paragraph | degraded, named | degraded, named |

For `word.odt`, the importer's output differs from the answer key in exactly one block. The key has "Keep this. Deleted words." and the importer produced "Keep this. Inserted words.". That is what the file says: Word wrote the deletion away and wrote the insertion as ordinary text. The importer reported nothing about tracked changes for this file because there is nothing in the file to report.

### 3.3 Other checks

| Check | word.odt | lo.odt |
|---|---|---|
| Non-English text identical after NFC | yes | yes |
| Passes `checkDoc` | yes | yes |
| Round trip (`serializeBody` then `parseBody`) unchanged | yes | yes |

## 4. RTF results

Samples: `word.rtf` (saved by Word) and `lo.rtf` (converted by LibreOffice).

### 4.1 The 1a feature list

| Element | word.rtf | lo.rtf |
|---|---|---|
| Heading 1, 2 and 3 | carried | carried |
| Bold, italic, underline, strike, subscript, superscript, and the combinations | carried | carried |
| Line break inside a paragraph | carried | carried |
| Bullet list nested two deep | carried | carried |
| Numbered list starting at 3 | carried | carried |
| Quote paragraph | carried | carried |
| Portuguese text (accents, smart quotes, em dash) | carried | carried |
| Greek, Chinese and Arabic runs | carried | carried |

### 4.2 What Pulp cannot hold yet (the import report)

| Item | Expected report entry | word.rtf | lo.rtf |
|---|---|---|---|
| Table (2x2) | degraded | degraded, named | degraded, named |
| Footnote | lost | lost, named | lost, named |
| Inline image | lost | lost, named | lost, named |
| Comment | lost | lost, named | lost, named |
| Tracked insertion | lost (text left out) | lost, named | lost, named |
| Tracked deletion | degraded (original text kept) | degraded, named | degraded, named |
| Text box | degraded | degraded, named | degraded, named |

### 4.3 Other checks

| Check | word.rtf | lo.rtf |
|---|---|---|
| Non-English text identical after NFC | yes | yes |
| Passes `checkDoc` | yes | yes |
| Round trip unchanged | yes | yes |

## 5. The 100,000-word timing

The `-Long` option of `make-samples.ps1` repeats the master content (1,024 copies). It does not reach 100,000 words: the generated files hold about 78,000 words as counted from the imported text (whitespace-separated pieces of the Pulp body, which includes a few Markdown marks), and about 81,000 to 89,000 by Word's own count. The table gives measured times for the file actually made, and a straight-line estimate for 100,000 words. The estimate is a scaling, not a measurement.

| File | Size | Import only (ms) | Import plus building the body (ms) | Estimate at 100,000 words (s) | Report items |
|---|---|---|---|---|---|
| long-word.odt | 540 KB | 1,704 | 2,040 | about 2.6 | 5,120 |
| long-lo.odt | 177 KB | 1,067 | 1,323 | about 1.7 | 7,168 |
| long-word.rtf | 19.2 MB | 710 | 953 | about 1.2 | 7,168 |
| long-lo.rtf | 7.7 MB | 428 | 679 | about 0.9 | 7,168 |

Notes: one run per file; the estimate multiplies the "import plus building the body" time by 100,000 / 78,336. The limit is 5 s, so all four are comfortably inside it, with the slowest (Word's ODT) at about half. The times come from Node with jsdom on this PC, not from the Tauri window. The Word ODT file has 2,048 fewer report items than the others because its tracked changes are gone (1,024 copies, two each).

Running `make-samples.ps1 -Long` also checked that the Task 5 change (removing the `soffice` kill) leaves the script working. It ran to the end in about 202 seconds, with no hang or failure. No Word or LibreOffice process was left running afterwards.

## 6. Verdict

Against the thresholds, decided by Gonçalo on 2026-12-01:

**RTF: passes.** Both samples carry every feature, name every item Pulp cannot hold, keep all non-English text exactly, pass `checkDoc`, round-trip unchanged, and import in well under 5 s. The built-in RTF reader is good enough; RTF does not need the Pandoc add-on on this evidence.

**ODT: passes, judged on what the files contain.** The LibreOffice sample matches the answer key exactly. The Word sample matches everywhere except the tracked-change paragraph, where Word's own export had already removed the tracked changes. Pulp's reader did the right thing with the file it was given. Applied literally to the Word ODT sample ("every item named in the report"), the rule would fail ODT, but no reader can name a change that is not in the file. This is a limit of saving from Word as ODT, not of Pulp.

What this means for people: anyone who saves from Word as ODT loses tracked changes before Pulp is involved, and the import report in 1b cannot recover them. Word's RTF sample did keep them (both changes were named). The 1b import message for ODT should say so plainly.

**Known limitation (decided 2026-12-01).** Word's ODT export drops tracked changes, and Pulp's ODT reader cannot get them back. The real fix is DOCX import, which keeps them (master design §15, "Tracked changes in DOCX"); a note there points back here.

## 7. What the 1b import report must name

The report must list each of these, with what happened to it:

| Kind | What Pulp does today |
|---|---|
| Table | degraded: cell text kept as plain paragraphs |
| Footnote | lost (text of the footnote) |
| Image | lost |
| Comment | lost (text of the comment) |
| Tracked insertion | lost (inserted text left out) |
| Tracked deletion | degraded (deleted text kept as ordinary text) |
| Text box | degraded: kept as a plain paragraph |

The report should also carry a general note for ODT files saved by Word: tracked changes may already have been removed by Word.

## 8. Limits of the test

Test scope:
- **Two producers per format.** Only Word and LibreOffice. Files from Google Docs, Pages, WordPad, AbiWord, older Word versions and so on may differ.
- **Windows only.** All samples were made on this PC. Word was in its Portuguese interface (the script uses style constants, not names, for that reason).
- **Only what Word and LibreOffice write today**, from one small master document. The LibreOffice files are converted from Word's `.docx`, not written natively in LibreOffice, so they test LibreOffice's writer but not LibreOffice authoring.
- **Timing** is one run per file, in Node with jsdom, on files of about 78,000 words (repeated content). The 100,000-word figure is an estimate. A real manuscript with more varied formatting could behave differently.
- **No third-party importer was tried.** D7 rules Pandoc out for this plan.
- **Thresholds** are those proposed in the plan, confirmed by Gonçalo on 2026-12-01.

Known limits of the readers themselves (from the Task 5 work); none showed up in these samples, but they will in other files:
- RTF character styles (`\cs`) are not read.
- RTF lists written with `\pntext` are all treated as level 0.
- RTF `\lfolevel` start-number overrides are not read.
- ODT whitespace is not collapsed across nodes.
- ODT tracked deletions that span several paragraphs are joined by a space.
- RTF list nesting counts against the group-depth limit (two levels per list level).

## 9. Damaged and hostile files (added 2026-12-01)

The readers are a test bench, not wired into the app. Before they are, a damaged or deliberately hostile file must be refused quickly with a clear reason, never hang Pulp or eat its memory. These limits were decided by Gonçalo on 2026-12-01. They are all in one file, `experiments/import/limits.ts`, each with a comment saying why:

| Limit | Value | Refused as |
|---|---|---|
| Total unpacked size of one ODT (counted as it comes out, never taken from the zip's own size fields), and largest RTF file | 100 MB | too large |
| Unpacked-to-packed ratio of one zip entry, checked once the entry passes 1 MB | 100 : 1 | too large |
| Entries in one ODT | 10,000 | too large |
| XML nesting depth | 256 | malformed |
| XML elements in one part | 5,000,000 | too large |
| Tracked changes inside tracked changes | 64 deep | malformed tracked changes |
| RTF group nesting (`{` inside `{`) | 256 | malformed |

Every refusal names the limit it hit. A tracked change that refers to itself, loops back, or is used twice is also refused as "malformed tracked changes"; Pulp refuses such a file and does not try to repair it.

**What changed in the readers.**
- ODT: the zip is no longer unpacked in one go on the strength of the sizes it declares. Each entry is unpacked in small pieces, and the count stops at the limits above. Very deep XML is refused before the XML reader sees it, because that reader stalls on it.
- RTF: it did need fixes. `in` (raw binary data, used for pictures) was read as text, so a `{` or `}` inside the data could break the reading. It is now skipped unread, and a `in` longer than the size limit, negative, or running past the end of the file is refused. RTF files over 100 MB are refused. The group-depth limit was already there.

**How it is tested.** `experiments/import/hostile.test.ts` builds each bad file in code: zip bombs (including one whose zip lies about its sizes), too many entries, a cut-off zip, XML 100,000 deep, too many elements, tracked changes that loop or nest 20,000 deep, and RTF with deep groups, huge or lying `in` lengths and unbalanced braces. Each runs in a separate process that is stopped after 20 seconds, so a reader that hangs fails its test instead of hanging the test run. The quality results above were re-run after the change and still pass on the same thresholds.
