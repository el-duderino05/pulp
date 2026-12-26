# Milestone 1b — Foundation: Detailed Spec

**Status:** Approved by the owner (2026-12-12) · **Date:** 2026-12-12 · **Parent:** `docs/specs/pulp-master-design.md` (v8.1), §25 row 1b · **Follows:** `docs/specs/2026-11-06-m1a-walking-skeleton.md`

Goal: Pulp becomes an everyday tool. A writer can keep characters, places and notes beside the manuscript, link them from the text, and find anything again. After that come find & replace, writing comfort, files in and out, safety against sync and crashes, and works.

This spec only adds what the master spec leaves open for 1b: the order of delivery, the decisions taken with the owner, exact file formats and the split into plans. Where it is silent, the master spec and the 1a spec govern. Carried over from 1a, and not part of 1b: decision D4, the Android phone run (`docs/android-phone-test.md`).

---

## 1. Why this order

The owner, writing in Pulp after 1a, misses **search and links** most. Links are used from a chapter to characters, places, notes *and* other chapters, and search is for finding all of those. So profiles and notes must arrive together with links and search. Everything else in the 1b row follows, ordered so that each plan leaves something usable and builds on the one before.

Decided with the owner (2026-12-12):

- First slice: notes, profiles, links with "Links here", search and the quick switcher.
- Then, in order: find & replace with rename from profile; writing comfort; files in and out; safety; works.
- Keyboard navigation, screen-reader labels and translation-ready text are part of every plan's "done", never a separate plan.
- The search and link index is kept **in memory**, built when a project opens and updated on every save (§4). Nothing new is written to disk. A saved per-device index (master §4.6) remains a later upgrade, if very large projects or Library-wide search need it.

---

## 2. Delivery: seven plans

| Plan | Delivers | Depends on |
|---|---|---|
| **1. Notes and profiles** | Note and profile item types end to end: headers (§3.1–3.2), Pulp Markdown checklists, the note and profile editors, "+ Note" and "+ Profile" in the tree, type icons, new-project folders (§3.4) | 1a |
| **2. Links and search** | Pulp Markdown links (§3.3), the project index (§4), `[[` and Ctrl+K link picker, the side panel (Ctrl+\\) with linked item and "Links here", broken-link display, project search (Ctrl+Shift+F, search part only), quick switcher (Ctrl+O, items, headings and `>` commands) | Plan 1 |
| **3. Find & replace and renaming** | The **find, review, replace** mechanism and the **text anchor** (master §4.7) in `pulp-core`; project-wide find & replace (whole word, match case) as an operation group with "Undo replace"; rename from profile (master §9) with Certain / Likely / Ambiguous groups and the optional "turn mentions into links" step | Plan 2 |
| **4. Writing comfort** | Spell-check in the editor on the Rust engine chosen in 1a; bundled dictionaries (EN, ES, FR, PT-PT, PT-BR, each licence checked); personal (Library) and project dictionaries, with profile names added to the project dictionary automatically; spell-check language per project and per document; tables (rows, columns, header row; prose documents, profiles and notes); themes Light / Sepia / Dark plus high contrast; a Settings screen (Ctrl+,) for device and Library settings; **Archived** status (hidden from the tree by default, toggle to show); **Private** flag, and contact and source profiles (Private by default, with the one-time notice); storage indicator; long-document suggestion past ~50,000 words | Plan 1 (Plan 3 for dictionary-aware rename) |
| **5. Files in and out** | Assets: `assets/`, `.meta.json` companions, copy / move / ask setting, large-file warning and image shrinking, image viewer, "Used in" and "Unused assets", asset details (alt text, caption, credit and licence, focal point), images in text, profile portraits. Add files (drag or right-click) for Markdown, TXT, DOCX, ODT, RTF, HTML → document, note or asset, with "remember for this file type", split on import (operation group), sanitising, import report. Export item (Markdown, TXT, DOCX; `pulp:` links become plain text). New project from folder, including making files written in other Markdown styles editable (Pulp Markdown §10) | Plans 1–2 |
| **6. Safety** | Crash recovery (recovery copy in per-device app data, offered back on next start); detection of files changed outside Pulp, with reload; the **conflict screen** (keep mine / keep theirs / keep both, loser to history) for outside changes and sync conflicted copies (1a already reports them); presence markers (refresh about once a minute, warn on another device's recent marker, never lock); header re-identification from a per-device index of known paths; manifest rebuild from item headers; folders renamed or moved outside Pulp reconnected; security rules (master §20: least-privilege Tauri permissions scoped to the Library and open projects, external links always in the system browser) | Plan 2 (index), Plan 5 (sanitising) |
| **7. Works** | The manifest `work` object on top-level folders, "Add work" (blank work with a chosen default document kind; work templates come in Milestone 2), work folders shown with their own icon, per-work word counts | Plan 1 |

- Plans 4 and 7 depend only on Plan 1, so either can run alongside Plans 2–3 if useful. Plan 5 is the largest and may be split into 5a (assets, images) and 5b (add files, export, new project from folder) when its step-by-step plan is written.
- As in 1a, before any plan with new screens is written step by step, simple mockups of those screens are approved by the owner: the note and profile editors (Plan 1); the link picker, side panel, search and quick switcher (Plan 2); the review screen (Plan 3); Settings (Plan 4); add-files and asset screens (Plan 5); the conflict screen (Plan 6).
- Each plan ends with green tests on Windows, macOS and Linux in CI, and updates the user guide notes and the always-tested list (master §21) for what it adds.

---

## 3. File formats (format version 1, additive changes only)

Every addition below is additive: `minReader` stays 1. A 1a build (for example on a second device that hasn't updated) must still open notes and profiles and keep what it doesn't understand. This works because 1a accepts `type: note` and `type: profile` and preserves unknown header keys. It does **not** accept unknown values of `kind` (a strict list in `header.rs`), so profiles store their kind under a new key, `profileKind`, and never use `kind`. Plan 1 includes a test that a profile and a note written by 1b are found, not reported missing, by the 1a header rules.

### 3.1 Note

```yaml
---
format: 1
minReader: 1
id: 01JC…
type: note
title: Harbour research
labels: []
synopsis: ""
created: 2026-12-12T10:00:00Z
---
```

No `kind`. The body is Pulp Markdown with light formatting (bold, italic, strikethrough, bulleted and numbered lists, headings), **checklists** and links. A checklist item is `- [ ] text` or `- [x] text` (CommonMark task-list syntax), editor nodes `taskList` / `taskItem`, clickable in the editor.

### 3.2 Profile

```yaml
---
format: 1
minReader: 1
id: 01JC…
type: profile
profileKind: character # character | place | item (Plan 1); contact | source (Plan 4)
title: Ana Ferreira
names:                 # characters only, all optional
  first: Ana
  surname: Ferreira
  full: Ana Margarida Ferreira
  other: [Aninhas]
fields:                # one-line fields, in display order
  - { label: Age, value: "34" }
  - { label: Occupation, value: Lighthouse keeper }
labels: []
synopsis: ""
created: 2026-12-12T10:00:00Z
---
## About

## Backstory
```

- The **title** is what the tree, links and search show. For a new character it defaults to the full name if given, otherwise first name plus surname.
- **Headed sections** are level-2 headings in the body. They can be added, renamed, reordered and removed. Text before the first heading is allowed and kept.
- **Default sections** for a new profile:
  - character: About, Backstory, Relevance, Themes, Subtext, Narrative arc, Inspirations, Remarks (master §9);
  - place: About, Description, History, Remarks;
  - item: About, Description, Remarks.
- **Default one-line fields:** character: Age, Occupation; place: Location; item: none. Fields can be added, renamed, reordered and removed.
- Profiles allow limited formatting (bold, italic, lists), links and (from Plan 5) images. No tables until Plan 4.
- `portrait: assets/<file>` is added in Plan 5.

### 3.3 Links

- **Internal link:** `[link text](pulp:<ULID>)`, full ID (master §4.3). It points to an **item**, never to a folder or heading. Editor mark: `link` with `href`.
- **Web link:** `[text](https://…)`, `http:` and `mailto:` also accepted. Opened in the system browser, never inside Pulp. Any other scheme (for example `file:` or `javascript:`) is kept untouched as protected content (Pulp Markdown §8) and never opened.
- Link text is whatever the writer typed or picked. When the target's title changes, the link keeps working (by ID); the text only changes through rename from profile (Plan 3).
- **Broken link:** the ID is not a live item in this project (deleted, in the trash, or never existed). Shown with a distinct underline and an icon (not colour alone), with the explanation on hover and focus. Never removed. A link to a trashed item reconnects when the item is restored.
- Pulp Markdown's definition (`docs/specs/pulp-markdown.md`) gains links, web links and checklists in Plans 1–2, with round-trip tests for each, including links inside other marks and link text with escaped characters. Autolinks (`<https://…>`) and reference-style links stay protected content.

### 3.4 New projects

From Plan 1, `create_project` adds three tree folders after Manuscript: **Characters** (`characters/`), **Places** (`places/`) and **Notes** (`notes/`, which already exists on disk). Existing projects are never changed: their owner adds folders as they like. Notes and profiles can live in any folder. "+ Profile" offers character, place or item; inside Characters or Places the matching kind is pre-selected. Decided by Gonçalo on 2026-12-24: unless the writer has selected a folder, a new note or profile goes to its own folder (notes and Item profiles to Notes, characters to Characters, places to Places), or to the open item's subfolder inside it. In a project without that folder it goes beside the open item, or else in the first folder.

### 3.5 Settings files

Device settings (theme, high contrast, link trigger) live in per-device app data as `device.json`; Library settings (personal dictionary, asset copy/move default, "remember for this file type") go in `library.json`'s `settings` object; the project dictionary and spell-check language go in the manifest's `settings` object. Formats are fixed in the plan that first uses them, following master §19.

### 3.6 Keeping what other apps wrote

Decided by Gonçalo on 2026-12-25:

- **Blocks that were never closed** (built, 2026-12-26): when a writer types after a block that was never closed (a code block or hidden comment from another app), Pulp adds the missing closing mark, so the new text stays editable. Files nobody types in that place stay untouched.
  - Details chosen while building, not part of the decision above:
    - The mark is added only when the file is written (Pulp Markdown §8), so undoing the typing also takes the mark away.
    - Empty lines alone don't count as typing: they are not saved after such a block, and the block stays as it was.
    - Moving a section after such a block, or adding one there, closes it too. Plan 1 refused both; that refusal is gone.
- **Headers on a text-only save** (built 2026-12-26): when only the text of an item changes, saving leaves the header exactly as it was written, including comments, quoting, unquoted numbers, line endings and accents. The text itself is still saved as NFC with LF line endings. Title and details edits still rewrite the header, and so does giving a copied file its own ID.

---

## 4. The project index (Plan 2)

An in-memory index per open project, owned by `pulp-core` (search is a core function, master §4.7) and exposed through Tauri commands.

- **The core reads bodies, but never writes them.** Until now the core treated bodies as opaque text (1a spec §2). The index, find-review-replace and the text anchor need to understand them, so `pulp-core` gains a **read-only Pulp Markdown reader** in Rust, built on `pulldown-cmark` with source offsets. It extracts plain text, headings, links and the source range of every text run. The TypeScript converter stays the only writer of bodies.
  - **Agreement test:** every Pulp Markdown fixture and round-trip case is run through both readers, and their extracted text, headings and links must be identical. Any Pandoc extension the Rust reader handles differently (for example single-tilde subscript versus strikethrough) is resolved by that test, not by guesswork.
  - **Protected content** (Pulp Markdown §8): links inside it count for "Links here" and its text is searchable, but replace and rename **never edit it**. They report how many matches they skipped there.
  - Replacements edit only the source ranges of text runs, never Markdown syntax or link targets.
- **Built during the open scan.** 1a's `scan` already reads every item file to find its header; the index is filled from the same read, so opening reads no file twice.
- **Per item:** ID, type, kind, title, path, profile names and fields, headings (text and position), the body as plain searchable text (Markdown syntax removed, link text kept), and outgoing links (target ID, link text, the sentence around it).
- **Kept current** on every save, create, rename, move, trash, restore and snapshot restore made through Pulp. Files changed outside Pulp are re-indexed when Plan 6's change detection sees them; until Plan 6, on the next project open.
- **Search:**
  - an item matches when **all** query words appear somewhere in it, in any order; words in quotes must appear together as a phrase;
  - case-insensitive and accent-insensitive ("capitulo" finds "Capítulo"), on NFC text;
  - each result lists the sentences that contain query words, the sentences containing the most query words first;
  - matches in titles rank first, then profile names and fields, then headings, then body text;
  - results grouped by item, each match shown with its sentence;
  - filters by type: documents, profiles, notes (later plans add assets and more);
  - archived items are included, labelled (from Plan 4).
- **Links here:** every item whose outgoing links point to the current item, each with its sentence. For profiles this list is labelled **Mentioned in** (master §5). "Appears in" needs Featuring and arrives with it (Milestone 2).
- **Performance** (master §21): the 300,000-word, 500-document test project (generated in a test) opens in under 3 seconds and searches in under 1 second on CI-class hardware. These are checked by an automated test that fails if exceeded by a clear margin.
- The index never writes to disk. If a later need for a saved index appears, it lives in per-device app data, never in the project.

---

## 5. Screens (Plan 2; final look and the eight decisions of 2026-12-26 in `docs/design/m1b-plan2-mockups.html`)

- **Link picker:** typing `[[` (or pressing Ctrl+K) opens a list under the cursor, filtered as the writer types (fuzzy match on title, profile names and nicknames), showing each item's type icon and folder. Enter inserts a link whose text is the picked title, or the selected text if text was selected. Escape closes it and leaves `[[` as typed. If nothing matches, the list offers "New character", "New place", "New item" and "New note" with that name, which creates the item in its usual folder and links to it without opening it (decided by Gonçalo on 2026-12-26). The `[[` trigger is a device setting (Settings screen in Plan 4), because `[` needs AltGr on Portuguese, Spanish, French and German keyboards (master §18.4). Ctrl+K always works.
- **Following a link:** Ctrl+click or Ctrl+Enter on a link opens the target in the side panel. A plain click just places the cursor, so editing link text stays easy.
- **Side panel (Ctrl+\\):** shows the current item's "Links here" (or "Mentioned in"), and, after following a link, the linked item as a **read-only preview** with an "Open" button that opens it in the main editor. Editing in the panel waits for split view (Milestone 4).
- **Search (Ctrl+Shift+F):** a project search pane with the query box, type filters and grouped results. Choosing a result opens the item with the match selected. Replace is added to this same pane in Plan 3.
- **Quick switcher (Ctrl+O):** fuzzy search over item titles and headings, most recently opened first when empty. Typing `>` first lists commands from the command registry. Comments and flags join it in Milestone 2.

---

## 6. Rules that apply to every plan

- Follow `CLAUDE.md`: read the specs first, `pulp-core` stays UI-free with all I/O through `Storage`, tests first, `git commit -s`, never weaken a test.
- **Keyboard and screen readers:** every new control can be reached and used with the keyboard alone, has a visible focus, and has a screen-reader label. Lists (search results, picker, Links here) are announced with their count.
- **Translation-ready:** all new interface text goes in `src/i18n/en.ts`. Portuguese translation itself is Milestone 2.
- **Language-independent counting:** word counts use `Intl.Segmenter` (already the case in 1a) in every new place that counts.
- **Disk disagreements:** new item types follow every 1a reconcile rule (found, missing, duplicate IDs, conflicted copies) exactly like documents.
- **Operation groups** for every multi-file change (replace, rename, split on import, conflict resolution), with "Undo …" in one step.

---

## 7. Out of scope for 1b

Featuring, POV, story dates, plotlines and "Appears in" (Milestone 2); comments, flags, Shelf (Milestone 2); templates and content packs beyond the built-in themes and dictionaries (Milestone 2); the Inbox and quick capture; boards; variants; editing in the side panel; links to headings; links between projects; interface translation to Portuguese; the full `.pulp` merge (Milestone 5); Android beyond the carried-over D4 run.

---

## 8. Done when

- Gonçalo can, on Windows: add notes and character, place and item profiles; link to them from a chapter with `[[` or Ctrl+K; see "Mentioned in" on a profile; find anything with search or Ctrl+O; replace a word across the project and undo it; rename a character everywhere with review; write with spell-check and tables in the theme he likes; add a Word file and a picture; export a chapter; and get his text back after a crash.
- A project changed on two devices through a sync service shows the conflict screen instead of losing either version.
- The performance targets in §4 pass in CI.
- CI is green on Windows, macOS and Linux, and the always-tested list (master §21) covers everything 1b adds.

---

## 9. Calls made without the owner (reviewed at approval)

Taken without the owner, open to change on review:

- New projects get Characters, Places and Notes folders; existing projects are left alone (§3.4).
- Default sections and fields for place and item profiles (§3.2).
- Following a link opens a read-only preview in the side panel, not an editable copy (§5).
- Ctrl+click or Ctrl+Enter follows a link; a plain click edits (§5).
- Search is accent-insensitive by default; an item matches when all query words are in it; quotes make a phrase (§4).
- The core gets its own read-only Markdown reader, kept in step with the editor's by an agreement test, and never edits protected content (§4).
- Profiles store their kind as `profileKind`, so 1a builds can still open them (§3).
- Contact and source profiles wait for the Private flag in Plan 4, so they are never created without it.
- The text anchor is built and tested in Plan 3, although its first users (comments, Shelf) arrive in Milestone 2, because the 1b row lists it among the shared mechanisms.
- "Add work" creates a blank work in 1b; work templates arrive with the Template Library (Milestone 2).
