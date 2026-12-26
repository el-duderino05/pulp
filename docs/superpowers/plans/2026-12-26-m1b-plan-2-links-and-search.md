# Milestone 1b, Plan 2: Links and search — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A writer can link any text to an item or a web page, see what links to the open item, search the whole project, and jump to any title, heading or command.

**Architecture:**
- **Links are one new mark** (`link`, with `href`) in the TypeScript converter, which stays the only writer of bodies.
- **`pulp-core` gains a read-only Markdown reader and an in-memory index.** `Project` keeps `content` (what each item says) beside its existing `index` (where each item is). One function brings `content` up to date after every change. Search and "Links here" only read `content`.
- **The interface joins two sources by item ID:** the tree (titles, types, folders, what exists) and the index (names, headings, matches, links). Matches come back as text plus a position in that text, never as file offsets, because the writer may have typed since.

**Tech Stack:** Rust `pulp-core` and `pulp` (Tauri 2), React 19, TypeScript, TipTap 3.35 / ProseMirror, markdown-it 15, Vitest, fast-check. New Rust crates, in `pulp-core` only: `pulldown-cmark = { version = "0.13.6", default-features = false }` (named by the spec) and `unicode-segmentation = "1.13.3"` (sentence boundaries). **No new npm packages:** do not add `@tiptap/extension-link`; its autolink and paste rules are what Pulp avoids.

**Spec:** `docs/specs/2026-12-12-m1b-foundation.md` §2 (Plan 2 row), §3.3, §4, §5, §6. **Approved mockups:** `docs/design/m1b-plan2-mockups.html`; its **Decisions** bind this plan. Look: `DESIGN.md`. Format: `docs/specs/pulp-markdown.md`, extended in Task 1.

## Global Constraints

- **Formats.** `minReader` stays `1`: an older Pulp shows a paragraph with a link as a protected block. The index is never written to disk. "Recently opened" and the panel's open state go in `device.json`, never in the project.
- **Internal link:** `[text](pulp:<ULID>)`, full ID, to an **item** only. **Web link:** `https:`, `http:`, `mailto:` only. Any other address is protected content and is never opened. Autolinks, reference links and links with a title stay protected.
- **Broken link:** the ID is not a live item (deleted, in the trash, file missing, never existed). Pulp never removes one by itself.
- **Approved decisions:**
  1. Search takes the tree's place while open; ✕ or Escape brings the tree back; a magnifying glass sits beside the project's name.
  2. The side panel shows one thing at a time: Links here, or the followed item's preview with a back arrow.
  3. Clicking a link shows a card: *Show beside, Change, Unlink* (web: *Open in browser, Change, Unlink*; broken: the explanation, *Change, Unlink*). It goes away on typing. Ctrl+K in a link opens the same card; Tab moves through its buttons.
  4. Web links are made in the Ctrl+K box by typing or pasting the address.
  5. No match: *New character / New place / New item / New note “X”*.
  6. Links are teal in Revise, plain ink with a faint underline in Write.
  7. An item made from the list goes to its usual folder and does not open.
  8. In Write mode, search slides over from the left and the side panel from the right; the text does not move; Escape puts them away.
- **Performance:** the generated 300,000-word, 500-document project opens in under 3 s and searches in under 1 s; the test fails only by a clear margin (2×).
- **Design:** `DESIGN.md` and its §9 checklist on every changed screen; Phosphor light icons, 18 px; targets 36 px, 44 px with `pointer: coarse`; no new wax-red button; ochre plus icon for broken links; every string in `src/i18n/en.ts`.
- **Accessibility:** everything works by keyboard alone with visible focus; every list announces its count.
- **Process:** failing test first; never weaken a test; `git commit -s` ending with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`; branch `m1b-plan2`. Do not commit `.claude/`, `HANDOFF.md` or `HANDOFF-design.md`.
- **CI stays green:** `cargo fmt -p <crate> --check`, `cargo clippy -p <crate> --all-targets -- -D warnings`, `cargo test` for `pulp-core` and `pulp`; `npm run typecheck`, `npm test`, `npm run build`.

## Review Focus

1. **Real web addresses:** accents (`…/wiki/Olá`), brackets (`…/Mercury_(planet)`), `?a=1&copy=2`, `~ana`. Expected: the address is kept exactly, and the paragraph stays editable. Pinned in Task 1.
2. **AltGr keyboards:** typing `\` or `[[` on Portuguese, Spanish, French or German layouts. Expected: `\` never toggles the panel, `[[` opens the list, and Ctrl+\ still has a key that works. Pinned in Tasks 7 and 10.
3. **Typing while a new item is being made, or the making fails.** Expected: the link lands on the right words; on failure the text stays as typed. Pinned in Task 7.
4. **Results that are out of date:** the writer edits a paragraph, then clicks an older result for it. Expected: the item opens without a wrong selection, and nothing breaks. Pinned in Task 8.
5. **Text pasted or dropped from a website or Word** with `file:`, `javascript:` or relative addresses. Expected: the words arrive, the unsafe address does not, saving still works, and no link ever opens inside Pulp. Pinned in Tasks 1 and 6.

## File Structure

| File | Responsibility |
|---|---|
| `src/markdown/href.ts` | Which addresses are links, and how one is written |
| `src/markdown/{model,schema,normalize,parse,serialize}.ts` | The `link` mark in the converter |
| `src/markdown/agreement.ts` + `agreement.test.ts` | Extracts text, headings and links; keeps the shared fixture fresh |
| `crates/pulp-core/src/reader.rs` | Body → blocks of plain text, headings, links, source ranges |
| `crates/pulp-core/src/content.rs` | `IndexedItem`, building it, keeping it current |
| `crates/pulp-core/src/search.rs` | Query, matching, sentences, ranking, links to an item |
| `src-tauri/src/index_cmds.rs` | Tauri commands for the above and for device memory |
| `src/app/fuzzy.ts` | Fuzzy title matching for the picker and the switcher |
| `src/editor/links.ts` | Link mark, `LinkHost`, clicks, keys, broken-link display, drop |
| `src/editor/LinkCard.tsx`, `linkPicker.ts`, `LinkPicker.tsx` | The card; the picker's state; the picker's list |
| `src/editor/findPlace.ts` | Finds a match in the open text |
| `src/screens/{SidePanel,ItemPreview,SearchPane,QuickSwitcher}.tsx` | One screen part each |
| `src/screens/useEntries.ts` | Joins tree and index entries and supplies choices, so `Project.tsx` (670 lines) gains only wiring |

---

### Task 1: Links in Pulp Markdown

**Files:**
- Create: `src/markdown/href.ts`, `src/markdown/href.test.ts`, `src/editor/links.ts` (the mark only)
- Modify: `src/markdown/{model,schema,normalize,parse,serialize,index,cases,arbitrary,test-builders}.ts`, `src/editor/extensions.ts`, `docs/specs/pulp-markdown.md`
- Test: `src/markdown/{preserve,normalize,schema}.test.ts`, `src/editor/extensions.test.ts`

**Interfaces — Produces:**
- `href.ts`: `itemIdOf(href: string): string | null` (`/^pulp:([0-7][0-9A-HJKMNP-TV-Z]{25})$/`); `cleanHref(raw: string): string | null`; `writeHref(href: string): string`.
- `MARK_ORDER` becomes `bold, italic, strike, underline, smallCaps, link, subscript, superscript`.
- `PulpMark = { type: Exclude<PulpMarkName, 'link'> } | { type: 'link'; attrs: { href: string } }`.
- `links.ts`: `export const LinkMark` (TipTap mark `link`, attr `href`, `inclusive: false`, `parseHTML` on `a[href]` with `getAttrs` returning `false` when `cleanHref` is null; renders `<a href draggable="false">`). The mark carries its own small plugin that prevents `click` and `auxclick` on links, so no editor or preview can ever navigate away from Pulp.
- `test-builders.ts`: `lk(text: string, href: string, ...marks: PulpMarkName[]): PulpNode`.

- [ ] **Step 1: Write the failing tests** (`ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'`)
  - `href.test.ts`:
    ```ts
    expect(cleanHref(`pulp:${ID}`)).toBe(`pulp:${ID}`);
    for (const bad of ['pulp:123', 'pulp:', 'file:///x', 'javascript:alert(1)', 'data:text/html,x', '/wiki/x', 'ftp://a', 'tel:1', 'https://', ''])
      expect(cleanHref(bad)).toBeNull();
    expect(cleanHref(' https://e.org/a b<c>\\ ')).toBe('https://e.org/a%20b%3Cc%3E%5C');
    expect(cleanHref('https://pt.wikipedia.org/wiki/Olá')).toBe('https://pt.wikipedia.org/wiki/Olá');
    expect(writeHref('https://e.org/x_(y)')).toBe('https://e.org/x_(y)');
    expect(writeHref('https://e.org/x)y')).toBe('https://e.org/x\\)y');
    expect(writeHref('https://e.org/?a=1&b=2')).toBe('https://e.org/?a=1&b=2');
    expect(writeHref('https://e.org/?a&copy;')).toBe('https://e.org/?a\\&copy;');
    ```
  - `cases.ts` gains these canonical cases (doc ↔ Markdown):
    | Name | Markdown |
    |---|---|
    | item link | `[Ana](pulp:ID) left.` |
    | web and mail links | `[a](https://e.org/~ana/x_(y)?a=1&b=2) [m](mailto:a@e.org)` |
    | accented address | `[a](https://pt.wikipedia.org/wiki/Olá)` |
    | escaped link text | `[\[x\] \* y](pulp:ID)` |
    | link inside bold | `**a [b](pulp:ID) c**` |
    | wholly bold link | `**[b](pulp:ID)**` |
    | partly bold link | `[a **b** c](pulp:ID)` |
    | bold ending inside a link | `**a** [**b** c](pulp:ID)` |
    | underlined link | `[[a](pulp:ID)]{.underline}` |
    | subscript in a link | `[H~2~O](pulp:ID)` |
    | neighbours with different addresses | `[a](pulp:ID)[b](https://e.org)` |
    | link over a line break | `[a](pulp:ID)\` newline `[b](pulp:ID)` |
    | links in a heading, a quote, a list and a checklist | one block each |
  - `preserve.test.ts`, each kept byte for byte as one raw block: `[a](file:///x)`, `[a](javascript:x)`, `[a](/wiki/x)`, `[a](pulp:123)`, `[a](https://e.org "t")`, `[a](<https://e.org>)`, `<https://e.org>`, `[](https://e.org)`; and `[a][r]` with `[r]: https://e.org`, which keeps its text as raw blocks.
  - `normalize.test.ts`:
    - `keeps neighbouring links with different addresses apart` (two text nodes, two hrefs);
    - `a link does not cover spaces at its edges`;
    - `a bad address loses the link and keeps the words`: `normalizeDoc` of a `link` with `href: 'file:///x'`, with `href: null` and with no `attrs` returns plain text and **does not throw** (a throw here would stop autosave).
  - `arbitrary.ts`: text nodes carry a link about one time in five, with an href from `pulp:ID`, a second ULID, `https://e.org/x_(y)`, `https://e.org/a)b`, `https://e.org/?a&copy;`, `https://e.org/Olá~^_*`. `arbMarkdown` fragments gain `[a](pulp:ID)` and `](https://e.org)`.
  - `extensions.test.ts`: the schema parity tests need no edit and must fail once `pulpSchema` has the mark; add `pasted HTML keeps web links and drops unsafe ones`: `<a href="https://e.org">a</a> <a href="file:///x">b</a>` → `a` linked, `b` plain. Add `a link never navigates by itself`: in a **non-editable** editor built with only `pulpExtensions()`, `click` and `auxclick` on a web link are `defaultPrevented`.

- [ ] **Step 2: Run and see them fail.** `npx vitest run src/markdown src/editor/extensions.test.ts` → failures for `href.ts` and for every new case.

- [ ] **Step 3: Implement.**
  - `parse.ts`: set `md.normalizeLink = (u) => u`. markdown-it would otherwise rewrite `Olá` as `Ol%C3%A1`, so the paragraph would no longer match its source and would become protected. A `link_open` with a `title`, or whose `cleanHref(href) !== href`, throws `Unsupported`.
  - `cleanHref`: trim, NFC, percent-encode whitespace, control characters, `<`, `>`, `"` and `\`; then accept only an `itemIdOf` match or `/^(https?:\/\/|mailto:)\S/i`.
  - `writeHref`: backslash every `(` and `)` when they do not balance; backslash an `&` that starts a character reference.
  - `normalize.ts`: a unit keeps its `href` beside its marks. The merge key, `markList`, and `trimMark`'s idea of "the same range" all include it.
  - `serialize.ts`: opener `[`, closer `](${writeHref(href)})`, both `fixed` pieces. **Nesting is decided per link**, because no fixed order can write both `**a [b](u) c**` and `[a **b** c](u)`. For each run of characters with one href:
    ```
    outside = marks present on every character of the run, except subscript and superscript
    order for the run = MARK_ORDER ∩ outside, then link, then the remaining marks in MARK_ORDER
    ```
    `closeWhile` and the opening loop use that order in place of `rank`. A mark that is not in `outside` but is open when the link starts is closed first and reopened inside.
  - `schema.ts`: `link: { attrs: { href: { validate: 'string' } }, inclusive: false }`; `checkDoc` throws a `RangeError` when `cleanHref(href) !== href`.
  - `extensions.ts`: `LinkMark` between `SmallCaps` and `Subscript`.
  - `pulp-markdown.md`: links leave the "later milestones" list; §4 gains the two rows and the nesting rule; a new subsection defines allowed addresses and how they are written; §8 lists what stays protected.

- [ ] **Step 4: Run and pass.** `npm test && npm run typecheck`. The property tests must pass at their existing run counts.
- [ ] **Step 5: Commit** — `feat: links in Pulp Markdown`.

---

### Task 2: The Rust reader, proven against the TypeScript one

**Files:**
- Create: `crates/pulp-core/src/reader.rs`, `crates/pulp-core/tests/reader.rs`, `crates/pulp-core/tests/fixtures/agreement.json` (generated), `src/markdown/agreement.ts`, `src/markdown/agreement.test.ts`
- Modify: `crates/pulp-core/Cargo.toml`, `crates/pulp-core/src/lib.rs`, `.gitattributes` (`crates/pulp-core/tests/fixtures/agreement.json text eol=lf`)

**Interfaces — Produces:**
```rust
pub enum BlockKind { Paragraph, Heading(u8), Other }          // Other: code, HTML, table cells, link definitions
pub struct Run { pub text: Range<usize>, pub source: Range<usize> }  // byte ranges in Block::text and in the body
pub struct Block { pub kind: BlockKind, pub text: String, pub runs: Vec<Run>, pub source: Range<usize> }
pub enum LinkTarget { Item(Id), Web(String) }
pub struct LinkRef { pub target: LinkTarget, pub block: usize, pub text: Range<usize> }
pub struct BodyText { pub blocks: Vec<Block>, pub links: Vec<LinkRef> }
pub fn read_body(body: &str) -> BodyText   // body as `parse_markdown_item` returns it: LF and NFC
```
All derive `Debug, Clone, PartialEq`. TypeScript: `agreementRow(md: string): Row`, where `Row = { md: string; blocks: ({ text: string; level: number | null; links: { href: string; text: string }[] } | { protected: string })[] }`.

- [ ] **Step 1: Write the TypeScript side and its test.**
  - `agreementRow` walks `parseBody(md)`. Paragraphs and headings give text (a hard break is `\n`), level, and links (neighbouring text nodes with one href are one link). A raw block gives `{ protected: markdown }`: what is protected depends on the serializer, so Rust is not asked to know it. `md === ''` gives no blocks.
  - `agreement.test.ts` builds rows from every `CANONICAL_CASES` entry, every file in `fixtures/`, each of `FOREIGN_BLOCKS`, every body in `preserve.test.ts` and `unclosed.test.ts` (move those strings into exported arrays), 1,000 `serializeBody` of `fc.sample(arbDoc, { seed: 1 })` and 500 `fc.sample(arbMarkdown, { seed: 1 })`. It expects the parsed `agreement.json` to equal the rows. `UPDATE_AGREEMENT=1` rewrites the file instead.
- [ ] **Step 2: Write the failing Rust tests** in `tests/reader.rs`.
  - `agrees_with_the_typescript_reader`: for each row, walk both lists in order. An unprotected block must match exactly on NFC text, heading level, link addresses and link texts. For a protected one, find its source in `md` from the current position; the Rust blocks whose `source.start` lies inside it are consumed, and there must be at least one if the source has a letter. No Rust block may be left over.
  - `runs_point_at_their_source`: for `a \*b\* [c](pulp:ID) &#110;`, the runs join up to the block's text, and each run's source slice, unescaped, is its text.
  - `finds_links_in_protected_text`: a table cell, a quote containing a list, and `[a][r]` with `[r]: pulp:ID` each give one `LinkTarget::Item`.
  - `ignores_other_addresses`: `file:`, `javascript:`, relative and `pulp:123` give no link, and their text is still there.
  - `definitions_code_and_html_are_searchable`: `[r]: https://e.org/tides`, a fenced block and `<div>lamp</div>` each give an `Other` block containing the words.
- [ ] **Step 3: Run and see them fail.** `cargo test -p pulp-core --test reader` → does not compile.
- [ ] **Step 4: Implement `read_body`.**
  - Options: `ENABLE_STRIKETHROUGH | ENABLE_TASKLISTS | ENABLE_TABLES`. **Not** `ENABLE_SUBSCRIPT` or `ENABLE_SUPERSCRIPT`: pulldown-cmark does not read them inside words, so `H~2~O` and `x^2^` come back as plain text.
  - Collect each block's characters with their source ranges, then remove Pulp's own markers in one pass over the whole block, because pulldown-cmark splits them across events. A trial of this method on 2026-12-26 (before links existed) matched all 1,993 generated and hand-written bodies that had no protected block:
    ```
    plain(c) = the event's text equals its source slice, and c is not the first character of an
               event preceded by an odd number of backslashes, and c is not in code or HTML
    1. spans:  push every plain '['; at a plain ']' pop its '['; if plain "{.underline}" or
               "{.smallcaps}" follows, drop '[', ']' and the suffix
    2. for '~', then for '^': a plain marker pairs with the next plain one if no plain whitespace
               lies between them; drop both
    ```
  - A `Shortcut` link followed by one of those suffixes is a span, not a link: drop the suffix.
  - A tight list item has no paragraph event: any inline event, **including a hard break**, starts its block; a nested list ends it. A block that is `&nbsp;` alone has empty text.
  - Link definitions come from `reference_definitions()` as `Other` blocks holding their source; sort blocks by `source.start` and renumber `LinkRef::block`.
- [ ] **Step 5: Run and pass.** `UPDATE_AGREEMENT=1 npx vitest run src/markdown/agreement.test.ts`, then `npm test` and `cargo test -p pulp-core`. If the two readers disagree, fix the Rust reader; never drop a row.
- [ ] **Step 6: Commit** — `feat(core): a read-only Pulp Markdown reader`.

---

### Task 3: The index, always current

**Files:**
- Create: `crates/pulp-core/src/content.rs`, `crates/pulp-core/tests/content.rs`
- Modify: `crates/pulp-core/src/{project,items,trash,history,tree,lib}.rs`, `src-tauri/src/project_cmds.rs` (`describe`, `view_of`)

**Interfaces:**
- Consumes: `read_body`, `profile_facts`.
- Produces:
  ```rust
  pub struct IndexedItem { pub title: String, pub item_type: ItemType, pub profile_kind: Option<String>,
                           pub names: Vec<String>, pub fields: Vec<ProfileField>, pub body: BodyText }
  impl IndexedItem { pub fn new(item: &ItemFile) -> IndexedItem }
  // on Project<S>
  pub fn content(&self, id: &Id) -> Option<&IndexedItem>;
  pub fn opened_tree(&self) -> Vec<TreeNode>;               // from the index, reads no file
  pub(crate) fn sync_content(&mut self, touched: &[Id]);    // never fails
  ```
  - `names`, in order and without repeats or blanks: `full`, `first surname`, `first`, `surname`, each of `other`.
  - Paths stay in the existing `index`; `content` is keyed by ID only, so a move or folder rename changes nothing in it.

- [ ] **Step 1: Write the failing tests** in `tests/content.rs`.
  - `stays_equal_to_a_fresh_open`: a helper compares `content` for every ID with that of `Project::open` on the same folder. Call it after **each** of: create document, note and profile; `save_body`; `save_profile_facts`; `rename_item`; `rename_folder`; `move_item`; `trash_item`; `restore_from_trash`; `trash_folder` and its restore; `restore_snapshot`; `begin_operation` + `save_body` + `undo_operation`; `delete_from_trash`; `empty_trash`.
  - `a_failed_change_leaves_the_index_as_it_was`: with a `Storage` wrapper that fails the manifest write, `create_note` and `trash_item` return `Err` and `content` is unchanged.
  - `a_failed_undo_leaves_the_index_matching_the_files`: make `undo_operation` fail on its second item; after its rollback, `content` equals a fresh open.
  - `opening_reads_no_item_twice`: a wrapper counts `read` calls per path; after `Project::open` and `opened_tree()`, every item file was read once.
  - `a_copy_given_a_new_id_is_indexed_under_it`: two different files with one ID; after opening, both IDs have content, and the copy's title ends in ` (copy)`. This repaired file may be read again.
  - `opened_tree_matches_tree`: equal on a project holding a nested folder, a profile, a missing item and an unknown `profileKind`.
- [ ] **Step 2: Run and see them fail.** `cargo test -p pulp-core --test content` → does not compile.
- [ ] **Step 3: Implement.**
  - `scan` keeps its signature. A crate-private `scan_items` returns `Vec<(ScannedItem, ItemFile)>` from the one read; `scan` maps over it. `open` builds `content` from those files by path after `reconcile`, reading again only where the file's ID differs from the index's.
  - `sync_content`: drop entries not in `index`; read those in `touched` or absent; an unreadable file has no entry.
  - Checked on 2026-12-26: Step 1 lists every public method that changes an item. `create_folder`, `reorder`, `snapshot` and `thin_history` change none.
  - Call it as the **last step on success** of each method listed in Step 1, with the changed IDs, and with `&[]` at the end of the crate-private `restore`. The rollback of a failed `undo_operation` calls it with the group's IDs, because the steps already undone have updated the index.
  - `describe` uses `opened_tree()` only for a project that has just been opened, and `title_of` reads the index first. `tree()` and the reopened-session path keep reading files: `unreadable_header_uses_file_stem` pins that, and must pass unedited.
- [ ] **Step 4: Run and pass.** `cargo test --workspace`.
- [ ] **Step 5: Commit** — `feat(core): an in-memory index kept current with every change`.

---

### Task 4: Search and Links here in the core

**Files:** Create `crates/pulp-core/src/search.rs`, `crates/pulp-core/tests/search.rs`, `crates/pulp-core/tests/performance.rs`; modify `crates/pulp-core/src/{lib,content}.rs`.

**Interfaces — Produces** (all `Serialize`, camelCase; every position is in **UTF-16 units**, because JavaScript uses it):
```rust
pub struct Place { pub block: String, pub nth: usize, pub start: usize, pub end: usize }
    // the nth (from 0) block of the item with exactly this text, and the range in it
pub enum HitKind { Detail, Heading, Body }
pub struct Hit { pub kind: HitKind, pub text: String, pub marks: Vec<(usize, usize)>, pub place: Option<Place> }
pub struct ItemHits { pub id: Id, pub title_marks: Vec<(usize, usize)>, pub hit_count: usize, pub hits: Vec<Hit> }
pub struct Entry { pub id: Id, pub names: Vec<String>, pub headings: Vec<Place> }   // start = end = 0
// on Project<S>
pub fn search(&self, query: &str) -> Vec<ItemHits>;                       // the best 2 hits per item
pub fn search_item(&self, query: &str, id: &Id) -> Option<ItemHits>;      // every hit
pub fn links_to(&self, id: &Id) -> Vec<ItemHits>;                         // tree order; every sentence
pub fn entries(&self) -> Vec<Entry>;                                      // tree order
```

- [ ] **Step 1: Write the failing tests.**
  - `all_words_in_any_order_and_any_part`: `ines ferry` finds an item with `Inês` in the title and `ferry` in the body; not one with only `ferry`. `ferr` finds `ferry`.
  - `folds_case_accents_and_quotes`: `CAPITULO` finds `Capítulo`; `don't` finds `don’t`; `ΟΔΟΣ` finds `οδός`; searching `가` in a text with `각` does not panic.
  - `a_phrase_must_be_together`: `"last ferry"` and `“last ferry”` match `the last ferry left`, not `the ferry was last`; an unclosed quote runs to the end of the query.
  - `finds_words_split_by_formatting`: `ferry` finds `fer**ry**`, and `H2O` finds `H~2~O`.
  - `ranks_titles_names_headings_then_text`: four items with `lamp` in one place each come back in that order.
  - `best_sentences_first`: of three matching sentences, the one with both words is first; `hits.len() == 2`, `hit_count == 3`, and `search_item` returns 3.
  - `marks_are_utf16`: in `😀 Inês left.`, the mark for `ines` is `(3, 7)`, both in `text` and in `place`.
  - `equal_blocks_are_told_apart`: a match in the second of two identical paragraphs has `nth == 1`.
  - `details_show_label_and_value`: `pilot` gives a `Detail` hit with text `Occupation: Harbour pilot, once` and `place: None`.
  - `empty_or_blank_queries_find_nothing`: `""`, `"  "` and `"\"\""`.
  - `links_to_groups_by_sentence`: one item with two sentences linking to the target, one of them twice → one `ItemHits`, `hit_count == 2`, two marks in the double one; each `place` covers the first link's text. A link in a protected table counts. An item in the trash does not appear.
  - `titles_like_mr_do_not_end_a_sentence`: the sentence for a link in `Then Mr. Reis left.` is the whole sentence. Cover `Mr. Mrs. Ms. Dr. St. Prof. Sr. Sra. Dra.`.
  - `performance.rs`: generate 500 documents of 600 words, each with a heading and a link to another. Time `Project::open` + `opened_tree()`, and `search` for a common word, a rare word, one letter and a two-word phrase. Print the times; assert opening under 6 s and each search under 2 s (twice the targets of 3 s and 1 s). `cargo test` builds without optimisation: if that alone breaks a limit, set `opt-level = 2` for `pulp-core` under `[profile.test.package.pulp-core]` and for its dependencies; never raise the limits.
- [ ] **Step 2: Run and see them fail.** `cargo test -p pulp-core --test search --test performance` → does not compile.
- [ ] **Step 3: Implement.**
  - Fold one character at a time so positions map back: NFD, drop U+0300–U+036F, lowercase, `ς`→`σ`, curly quotes to straight, any whitespace to a space. Parse quotes in the query **before** folding. Keep each block's folded text in `IndexedItem` (private); build a position map only for blocks that match, and widen a match to whole characters.
  - Sentences: `split_sentence_bounds`, joining a piece that ends in one of those titles to the next; trim the ends.
  - Sort key: distinct query words found in the title, then in details, headings and body, each descending; then tree order.
- [ ] **Step 4: Run and pass**, and note the printed times in the commit message.
- [ ] **Step 5: Commit** — `feat(core): project search and links to an item`.

---

### Task 5: Commands and device memory

**Files:** Create `src-tauri/src/index_cmds.rs`; modify `src-tauri/src/{lib,device}.rs`, `src/app/core.ts`, `src/app/core.test.ts`.

**Interfaces — Produces:**
- `DeviceConfig` gains `panel_open: BTreeMap<String, bool>` and `recent_items: BTreeMap<String, Vec<String>>` (newest first, no repeats, at most 20).
- Commands, each with a testable `*_with(state, …)` like those in `project_cmds.rs`, and their `core.ts` functions:
  ```ts
  type Place = { block: string; nth: number; start: number; end: number };
  type Hit = { kind: 'detail' | 'heading' | 'body'; text: string; marks: [number, number][]; place: Place | null };
  type ItemHits = { id: string; titleMarks: [number, number][]; hitCount: number; hits: Hit[] };
  type Entry = { id: string; names: string[]; headings: Place[] };
  projectEntries(project): Promise<Entry[]>;            searchProject(project, query): Promise<ItemHits[]>;
  searchItem(project, query, id): Promise<ItemHits | null>;   linksTo(project, id): Promise<ItemHits[]>;
  projectView(project): Promise<{ panelOpen: boolean; recent: string[] }>;
  noteOpened(project, id): Promise<void>;               setPanelOpen(project, open): Promise<void>;
  ```

- [ ] **Step 1: Write the failing tests.**
  - `device.rs`: `old_files_load_without_the_new_keys` (JSON with only today's keys keeps them and defaults the rest); `new_keys_round_trip`.
  - `index_cmds.rs`: `recent_items_are_newest_first_without_repeats` (open a, b, a → `[a, b]`; 25 items → 20); `panel_state_is_per_project`; `nothing_is_written_in_the_project` (the project folder's bytes are unchanged after `note_opened` and `set_panel_open`); `search_uses_the_saved_text` (`save_document_with`, then `search_project_with` finds the new word); `json_matches_core_ts` (serialise one `ItemHits` and compare with the exact camelCase JSON).
  - `core.test.ts`: each function calls its command with these argument names.
- [ ] **Step 2: Run and see them fail.** `cargo test -p pulp` and `npx vitest run src/app/core.test.ts`.
- [ ] **Step 3: Implement** and register the seven commands in `lib.rs`.
- [ ] **Step 4: Run and pass.** `cargo test --workspace && npm test`.
- [ ] **Step 5: Commit** — `feat: index commands and per-device memory`.

---

### Task 6: Links in the text, and their card

**Files:**
- Modify: `src/editor/{links.ts,extensions.ts,Editor.tsx}`, `src/screens/Project.tsx`, `src/components/Icons.tsx`, `src/theme.css`, `src/i18n/en.ts`
- Create: `src/editor/LinkCard.tsx`, `src/screens/useEntries.ts`
- Test: `src/editor/links.test.tsx`, `src/screens/Project.test.tsx`

**Interfaces — Produces:**
```ts
export type LinkChoice = { id: string; title: string; folder: string; itemType?: ItemType; profileKind?: string };
export type LinkHost = {
  find(id: string): LinkChoice | null;                 // null means the link is broken
  show(id: string): void;                              // opens the item for now; Task 8 makes it the side panel
  openWeb(href: string): void;                         // openUrl from @tauri-apps/plugin-opener
};                                                     // Task 7 adds choices, load and create
export function linkAt(state: EditorState): { from: number; to: number; href: string } | null;
    // the cursor from the link's start up to, not at, its end; or a selection inside the link
export const PulpLinks: (host: () => LinkHost) => Extension;   // clicks, keys, broken display, drop
```
- `Editor` gains the prop `links: LinkHost`. `EditorHandle` gains `link(): void` (Ctrl+K; in this task it acts only inside a link) and `linksChanged(): void`, called when the tree changes.
- `useEntries(project, tree)` returns `{ entries: Map<string, Entry>, load(): Promise<void>, find }`. `find` returns null for folders, missing items and unknown IDs.
- Command `editor.link`, label `command.link`, shortcut `Ctrl+K`, enabled when an item is open.
- Strings: `link.showBeside` “Show beside”, `link.show` “Show”, `link.openWeb` “Open in browser”, `link.change` “Change”, `link.unlink` “Unlink”, `link.webPage` “Web page”, `link.inFolder` “{word} · in {folder}”, `link.broken` “This link leads nowhere”, `link.brokenWhy` “Its item was deleted or is in the trash. If you restore it, the link works again.”, `link.card` “Link”, `command.link` “Link…”.

- [ ] **Step 1: Write the failing tests.**
  - `a plain click places the cursor and shows the card`: title, “Character · in Characters”, and its buttons; typing removes the card.
  - `Ctrl+click and Ctrl+Enter follow`: `show` gets the ID and no card appears. A web link calls `openWeb` with the exact address.
  - `Ctrl+Enter in a checklist`: in a link it follows and the box stays as it was; elsewhere in the item it ticks.
  - `the webview never follows a link itself`: `click` and `auxclick` on the `<a>` are `defaultPrevented`, with and without Ctrl, for item, web and broken links.
  - `Ctrl+K in a link opens the card with the first button focused`; Tab reaches each button; Escape closes it and returns focus to the text. This is the keyboard way to a broken link's explanation (spec §3.3), so the card's text is its `aria-describedby`.
  - `Unlink keeps the words`: the link is gone, other formatting stays, one undo brings it back.
  - `a broken link says so`: class `link-broken`, an icon at its end, the explanation as its `title` and in the card, no “Show beside”; following it opens the card. After `linksChanged()` with a host that finds the ID, it is a normal link, and the text was never changed (no update event, nothing saved).
  - `a web address dropped on the text becomes a link`: `dataTransfer` with only `text/uri-list` inserts the address as linked text at the drop point; with `text/html` the page's own words are linked; a `file:` address inserts nothing; a drag from inside the editor still moves text.
  - `a locked editor shows no card`.
  - `Project.test.tsx`: `moving the target to the trash shows the link as broken, and restoring mends it`.
- [ ] **Step 2: Run and see them fail.** `npx vitest run src/editor/links.test.tsx`.
- [ ] **Step 3: Implement.**
  - One plugin holds the card's range (cleared by any document change or when the cursor leaves it) and the decorations: an inline class for broken links, and one end-of-range widget for the broken or web icon, so a partly bold link shows a single icon. The widget is `aria-hidden` and not editable.
  - `Mod-Enter` at priority 102, above `ChecklistKeys` (101).
  - The card reuses `place` from `FormatBar.tsx` and stays inside the sheet. The format bar shows only for a selection, so the two never meet. *Change* is added with the picker in Task 7.
  - CSS: teal with an underline in Revise; `.project-write` uses ink with a hairline underline; broken is a dashed ochre underline. New icons: `LinkBreak`, `ArrowUpRight`.
  - Run `expectDesignRules` on the card in each of its three forms.
- [ ] **Step 4: Run and pass.** `npm test && npm run typecheck`.
- [ ] **Step 5: Commit** — `feat: links in the text with a card`.

---

### Task 7: The link picker

**Files:** Create `src/app/fuzzy.ts` + `fuzzy.test.ts`, `src/editor/linkPicker.ts`, `src/editor/LinkPicker.tsx`, `src/editor/linkPicker.test.tsx`; modify `src/editor/{Editor.tsx,LinkCard.tsx,links.ts}`, `src/screens/{Project.tsx,useEntries.ts}`, `src/theme.css`, `src/i18n/en.ts`.

**Interfaces:**
- Consumes: `LinkHost`, `linkAt`, `cleanHref`, `targetFolder`, `projectView().recent`, `noteOpened`.
- Produces:
  - `fuzzyMatch(query: string, text: string): { score: number; marks: [number, number][] } | null`.
  - `LinkHost` gains `choices(query: string): LinkChoice[]`, `load(): Promise<void>` (re-reads names and headings) and `create(kind: NewKind, title: string): Promise<string | null>`.
  - `pickerKey: PluginKey<PickerState | null>`, with `PickerState = { mode: 'brackets' | 'box'; from: number; to: number; query: string }`; `openBox(view: EditorView, range?: { from: number; to: number }): void`.

- [ ] **Step 1: Write the failing tests.**
  - `fuzzy.test.ts`: accents and case ignored (`ines` ~ `Inês Santana`); letters in order but apart match (`anfer` ~ `Ana Ferreira`); the start of the text beats the start of a word, which beats the inside of a word, which beats scattered letters; `xyz` → null; the empty query matches everything equally.
  - `linkPicker.test.tsx`:
    - `[[ opens the list and typing filters it`; ↑ ↓ move, Enter replaces `[[an` with `Ana Ferreira` linked, and the next typed letter is not part of the link.
    - `matches other names`: an entry with `names: ['Nana']` is found by `nan` and inserted under its title.
    - `Escape leaves [[an as typed`, and typing on does not reopen it. Moving the cursor away, a new line, `]]` or more than 60 characters also close it.
    - `works however the brackets arrive`: AltGr+[ (keydown with `ctrlKey` and `altKey`) and a composed insertion (a transaction, no `handleTextInput`) both open it; pasting `[[`, undoing to `[[` and loading a document with `[[` do not.
    - `Ctrl+K with text selected links those words`, keeping text and formatting. With nothing selected it inserts the title. Before typing it shows recently opened items, without the open one.
    - `a web address in the box`: `https://tides.example/1987` and `www.tides.example` (stored with `https://`) offer “Link to this web page”; `file:///x` does not; in `[[` mode it is not offered.
    - `nothing by that name`: four rows in the order character, place, item, note. Choosing one calls `create` with the trimmed name.
    - `typing goes on while the item is made`: with `create` pending, insert text before and after; when it resolves, the link replaces exactly `[[Rui`. When it returns null, the text is untouched and the list closes.
    - `Change` opens the box on the link, keeps its words and replaces only the address.
    - `announces its count` (`role="status"`), and the editor carries `aria-activedescendant` for the chosen row while the list is open.
  - `Project.test.tsx`: `an item made from the list goes to its usual folder and does not open`: with a chapter open and another folder selected, *New character* calls `create_profile` with the Characters folder, the tree refreshes, and the chapter stays open with its unsaved text. A failure shows the error banner.
- [ ] **Step 2: Run and see them fail.** `npx vitest run src/app/fuzzy.test.ts src/editor/linkPicker.test.tsx src/screens/Project.test.tsx`.
- [ ] **Step 3: Implement.**
  - Detect `[[` in the plugin's `apply`: a document change, not paste or undo/redo, after which the two characters before the cursor are `[[` and were not before.
  - In `brackets` mode the query is the document's own text and the plugin's `handleKeyDown` takes ↑ ↓ Enter Escape; in `box` mode the list has its own input.
  - While `create` runs, the range is kept in plugin state and mapped through every transaction; the insertion is one undo step.
  - `choices(query)`: the best score over title and names, at most 8, ties in tree order; the empty query gives the recently opened items. Call `load()` when the list opens.
  - `create` in `Project.tsx` is **not** `createItem`, which saves, leaves and opens. It runs through `act`, uses `targetFolder(tree, openId, kind)` (never the selected folder), refreshes, and returns the ID. It returns null if another action is running or it fails.
  - `Project.tsx` calls `noteOpened` after each successful `open`; a failure there is ignored.
  - Strings: `picker.label` “Link to”, `picker.none` “No item called “{name}”. Make one and link to it:”, `picker.newCharacter` “New character “{name}””, likewise `picker.newPlace`, `picker.newItem`, `picker.newNote`, `picker.web` “Link to this web page”, `picker.keys` “↑ ↓ choose · Enter link · Esc close”, `list.count` “{n} results”, `list.one` “1 result”.
- [ ] **Step 4: Run and pass** with `npm test`, including `expectDesignRules` on the list, the empty state and the web row.
- [ ] **Step 5: Commit** — `feat: link picker`.

---

### Task 8: The side panel, and jumping to a match

**Files:** Create `src/editor/findPlace.ts` + `findPlace.test.ts`, `src/screens/SidePanel.tsx`, `src/screens/ItemPreview.tsx`, `src/screens/SidePanel.test.tsx`; modify `src/editor/Editor.tsx`, `src/screens/Project.tsx`, `src/theme.css`, `src/i18n/en.ts`.

**Interfaces — Produces:**
- `findPlace(doc: Node, place: Place): Selection | null`.
- `EditorHandle.select(place: Place): boolean`; `open(id, focusTitle?, place?)` in `Project.tsx`.
- `<SidePanel project itemId itemType preview version find onOpen onPreview onBack onClose openWeb />`, where `preview: string | null` is the followed item, `version: number` rises after each save and refresh, `onPreview: (id: string) => void` and `onOpen: (id: string, place: Place | null) => void`.
- Command `panel.toggle`, label `panel.name` “Side panel”, shortcut `Ctrl+\`.

- [ ] **Step 1: Write the failing tests.**
  - `findPlace.test.ts`: selects UTF-16 `start..end` in the nth block with that text (hard breaks count as `\n`, both sides compared in NFC); works across bold and links; when no editable block has that text, the first protected block whose Markdown contains every word of it is selected; `start === end` puts the cursor there; **an edited paragraph gives null** when no protected block matches; too large an `nth` falls back to the last equal block.
  - `SidePanel.test.tsx`:
    - lists items with their type word and sentences, the link's words marked; the heading is “Links here · 2”, and “Mentioned in · 3” on a profile; the count is announced;
    - empty: “No links here yet.” and “Type [[ in any text to link to this page.”;
    - choosing a sentence calls `onOpen(id, place)`; it reloads when `version` rises, and a slow earlier answer never replaces a newer one;
    - `preview`: title, type, facts and body, read-only; *Open* and a back arrow; inside it a click on an item link previews that item and a web link calls `openWeb`, with `click` and `auxclick` always `defaultPrevented`; a preview whose item disappears goes back to the list;
    - a failed load shows the friendly message inside the panel.
  - `Project.test.tsx`: following a link opens the panel on the preview with unsaved typing intact; Ctrl+\ toggles it and calls `set_panel_open`; a project reopens with its remembered state; choosing a sentence opens the item with those words selected; choosing one in the item already open does not reload it; after the paragraph was edited, the item opens with no selection and no error.
- [ ] **Step 2: Run and see them fail.** `npx vitest run src/editor/findPlace.test.ts src/screens`.
- [ ] **Step 3: Implement.**
  - `ItemPreview` uses a non-editable editor with `pulpExtensions()`, `parseBody` and the broken-link display.
  - `host.show` now sets the preview and opens the panel. Flush the open editor before loading either view, so the index has the latest text.
  - 320 px wide, on `--panel`, with a toolbar button (the mirrored sidebar icon) that has `aria-expanded`. Opening another item returns the panel to Links here.
  - Strings: `panel.linksHere` “Links here”, `panel.mentionedIn` “Mentioned in”, `panel.count` “{name} · {n}”, `panel.empty` and `panel.emptyHow` (the two lines above), `panel.preview` “Preview”, `panel.open` “Open”, `panel.back` “Back to {name}”, `panel.close` “Close the side panel”.
- [ ] **Step 4: Run and pass** with `npm test`, including `expectDesignRules` on both views.
- [ ] **Step 5: Commit** — `feat: side panel with links here and preview`.

---

### Task 9: Project search

**Files:** Create `src/screens/SearchPane.tsx`, `src/screens/SearchPane.test.tsx`; modify `src/screens/Project.tsx`, `src/components/Icons.tsx`, `src/theme.css`, `src/i18n/en.ts`.

**Interfaces:**
- Consumes: `searchProject`, `searchItem`, `open(id, false, place)`, `useEntries().find`.
- Produces: `<SearchPane project find beforeSearch onOpen onClose />` with `beforeSearch: () => Promise<unknown>` (flushes the editor); command `search.open`, label `search.label`, shortcut `Ctrl+Shift+F`.

- [ ] **Step 1: Write the failing tests.**
  - Typing `ines ferry` searches once, 200 ms after the last key and after `beforeSearch`; a slow earlier answer is ignored; Enter searches at once.
  - Results show the marked title, folder and best two sentences, then “Show 2 more”, which loads the rest with `search_item`.
  - Filters *All, Documents, Profiles, Notes* are one-choice buttons with `aria-pressed`; “Found in {n} items” counts the filtered items and is announced; one item reads “Found in 1 item”.
  - None: “Nothing found for “lantern”.” and “Try fewer words, or part of a word.”
  - Choosing a sentence opens the item with the match selected and the list stays; choosing a title opens the item. ↓ from the box enters the results, and ↑ ↓ move through them.
  - Escape and ✕ bring the tree back and return focus to where it was. Ctrl+Shift+F while open selects the query.
  - The tree keeps its folded folders and scroll position while hidden. A sentence containing `<b>` shows as text.
- [ ] **Step 2: Run and see them fail.** `npx vitest run src/screens/SearchPane.test.tsx src/screens/Project.test.tsx`.
- [ ] **Step 3: Implement.** Hide the tree with `hidden` instead of unmounting it. The magnifying glass goes beside the project's name. Strings: `search.label` “Search the project”, `search.found`, `search.foundOne`, `search.none`, `search.noneHow` (texts above), `search.more` “Show {n} more”, `search.all` “All”, `search.documents` “Documents”, `search.profiles` “Profiles”, `search.notes` “Notes”, `search.close` “Close search”.
- [ ] **Step 4: Run and pass** with `npm test`, including `expectDesignRules`.
- [ ] **Step 5: Commit** — `feat: project search`.

---

### Task 10: Quick switcher, command names and keyboard layouts

**Files:** Create `src/screens/QuickSwitcher.tsx`, `src/screens/QuickSwitcher.test.tsx`; modify `src/app/commands.ts`, `src/app/commands.test.ts`, `src/screens/Project.tsx`, `src/theme.css`, `src/i18n/en.ts`.

**Interfaces:**
- Consumes: `fuzzyMatch`, `Entry.headings`, `projectView().recent`, `listCommands`, `runCommand`.
- Produces: `Command` gains `code?: string`, a physical key that also counts, with the same Ctrl and Shift and **never with Alt**. Command `switcher.open`, label `switcher.label` “Go to a title or heading”, shortcut `Ctrl+O`.

- [ ] **Step 1: Write the failing tests.**
  - `commands.test.ts`, `Ctrl+\ on five layouts` (`panel.toggle` has `code: 'Backslash'`):
    | Layout | Event | Toggles? |
    |---|---|---|
    | PT | Ctrl, `\`, `Backquote` | yes |
    | PT, ES, FR, DE | Ctrl, `~` / `ç` / `*` / `#`, `Backslash` | yes |
    | PL | Ctrl, `\`, `Backslash` | yes, once |
    | ES, FR, DE typing `\` | Ctrl+Alt, `\`, `Backquote` / `Digit8` / `Minus` | **no** |
    | any | Ctrl+Alt, `Backslash` | no |

    Also: Ctrl+K, Ctrl+O and Ctrl+Shift+F match on all five by `key`, and no two commands share a shortcut.
  - `QuickSwitcher.test.tsx`:
    - empty shows “Recently opened”, newest first, without the open item and without items that no longer exist;
    - `fer` lists titles and headings, a heading row reading “heading in Vila do Cais”; at most 20 rows; count announced;
    - Enter opens; a heading opens its item at that heading;
    - `>` lists enabled commands with their shortcuts, `> s` filters them, the switcher itself is not listed, and running one closes the box first;
    - a command that fails shows its message in the banner; Escape returns focus to the text at the same cursor.
  - `command names read well`: no listed label contains `Ctrl+` or `‹`.
- [ ] **Step 2: Run and see them fail.** `npx vitest run src/app/commands.test.ts src/screens/QuickSwitcher.test.tsx`.
- [ ] **Step 3: Implement.** A modal dialog with one input and a listbox. Give `editor.toggleMode` the label `command.toggleMode` “Switch between Write and Revise” and `nav.library` the label `command.library` “Back to the Library”; the old strings stay where the buttons use them. Strings: `switcher.recent` “Recently opened”, `switcher.headingIn` “heading in {title}”, `switcher.keys` “↑ ↓ choose · Enter open · > for commands · Esc close”.
- [ ] **Step 4: Run and pass** with `npm test`, including `expectDesignRules`.
- [ ] **Step 5: Commit** — `feat: quick switcher`.

---

### Task 11: Write mode, narrow windows and phones

**Files:** Create `src/components/Drawer.tsx`; modify `src/screens/{Project,SidePanel,SearchPane}.tsx`, `src/editor/LinkCard.tsx`, `src/theme.css`; test `src/screens/Project.test.tsx`.

- [ ] **Step 1: Write the failing tests.**
  - `in Write mode search and the panel lie over the page`: both carry the class `over`, and `.project-main` keeps its class. Escape closes only the topmost: menu or card, then search or panel. Leaving Write mode puts them back in place without losing the query.
  - `a remembered open panel does not appear by itself in Write mode or a narrow window`.
  - `in a narrow window` (matchMedia mocked) the panel is a drawer with a scrim, like the tree's; focus moves in and returns to its button; opening one drawer closes the other; search and panel icons are in the top bar.
  - `on a phone` the card's first button reads “Show”, and choosing a result closes the full-screen pane so the text is visible.
- [ ] **Step 2: Run and see them fail.** `npx vitest run src/screens/Project.test.tsx`.
- [ ] **Step 3: Implement.** Move the tree drawer's scrim, focus and Escape code into `Drawer` (`{ label: string; side: 'left' | 'right'; onClose: () => void; children }`) and use it for all three; the existing drawer tests must pass unedited. Slides use `var(--slow) var(--ease)` and stop under `prefers-reduced-motion`. Below 480 px, panel and search fill the screen and the card's three buttons share one row.
- [ ] **Step 4: Run and pass** with `npm test`.
- [ ] **Step 5: Commit** — `feat: links and search in Write mode and on small screens`.

---

### Task 12: Guide, always-tested list and a check in the real app

**Files:** Modify `docs/user-guide-notes.md`, `docs/specs/pulp-master-design.md` (§21), `docs/specs/pulp-markdown.md` (only if a rule changed on the way).

- [ ] **Step 1: User guide.** Add “Links and search (1b)”: making a link, web links, what a broken link means, the side panel, search and its quotes, the quick switcher, and all shortcuts, with the Ctrl+\ key on Portuguese, Spanish, French and German keyboards. Known limits: search shows changes made in another app after the project is reopened; a link's words do not follow a renamed title yet.
- [ ] **Step 2: Always-tested list.** Add: *Links and index: links round-trip; the two readers agree; the index equals a fresh open after every kind of change; addresses other than web, mail and Pulp's own are never opened.*
- [ ] **Step 3: Check in the running app**, with an app identity and a Library of its own, so Gonçalo's real projects are never touched. Confirm each and record what was seen:
  1. `[[`, Ctrl+K on selected words, a web link, and an item made from the list.
  2. Trash the target, see the broken link, restore it, see it mended.
  3. Drag a link from a browser onto the text; paste from a web page.
  4. Ctrl+click on a web link opens the system browser, and Pulp stays where it was.
  5. Search, step through results, edit a paragraph, then choose its old result.
  6. Every new part in Paper, Sepia and Dark, in Write mode, at 900 px and phone width; `DESIGN.md` §9 for each.
  7. The whole flow by keyboard alone.
- [ ] **Step 4: Run everything** in the CI list under Global Constraints, clippy included.
- [ ] **Step 5: Commit** — `docs: guide and test list for links and search`.
- [ ] **Step 6: Ask Gonçalo before pushing or opening a pull request.** The plan is done when CI is green on Windows, macOS and Ubuntu.

**Not in this plan** (spec §7 and later plans): replace and rename from profile (Plan 3); the setting that turns `[[` off (Plan 4); archived labels (Plan 4); links to headings; editing in the panel; "Appears in".
