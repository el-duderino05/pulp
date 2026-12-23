# Milestone 1b, Plan 1: Notes and profiles — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A writer can keep characters, places, items and notes inside a project.

- New projects start with four folders: Manuscript, Characters, Places and Notes.
- *+ Note* and *+ Profile* (Character, Place or Item) make a new item that opens ready to type.
- A profile shows its names (characters only) and one-line fields as a list at the top, then its headed sections.
  - Fields can be added, renamed, reordered and removed.
  - Sections can be added, renamed, moved and removed.
- Notes have light formatting and checklists.
- The tree shows a type icon for every item.

**Architecture:**
- **No new header fields in Rust structs.**
  - `ItemHeader` already accepts `type: note` and `type: profile`, and keeps unknown keys in `extra`.
  - `profileKind`, `names` and `fields` live in `extra`. Small helper functions read them leniently and write them back.
  - So a 1a build keeps reading 1b files, and an odd hand-edited header never makes an item unreadable.
- **Creating items goes through one core function.**
  - `Project::create_item(folder, header, body)` is the old body of `create_document`.
  - `create_document`, `create_note` and `create_profile` call it.
- **The tree and `read_document` carry the item's type** (and the profile's facts), so the interface can show icons and the profile editor.
- **Checklists are a new Pulp Markdown element** (`taskList` / `taskItem`): GFM task-list syntax, with round-trip tests, in the same converter as every other element.
- **The profile editor is the existing editor plus two things:**
  - a `ProfileFacts` React component above the body, with its own autosave;
  - a `ProfileSections` TipTap extension that treats level-2 headings as sections.
- **A small floating formatting bar** is added for every item type, with a button set chosen by type. Pulp had no formatting buttons before, and notes need lists and checklists.

**Tech Stack:**
- Rust `pulp-core` and the `pulp` Tauri crate, React 19, TypeScript, TipTap 3, Vitest with jsdom and `mockIPC`, all as in the repository.
- **No new npm packages and no new Rust crates.**
  - `TaskList` and `TaskItem` come from `@tiptap/extension-list`, which is already installed.
  - Icons come from `@phosphor-icons/react`, also already installed.

**Spec:**
- `docs/specs/2026-12-12-m1b-foundation.md`: §2 (the Plan 1 row and the mockup rule) and §3.1, §3.2 and §3.4.
- **Approved mockups:** `docs/design/m1b-plan1-mockups.html`.
  - Its **Decisions** section binds this plan.
  - The look comes from `DESIGN.md`.
- `docs/specs/pulp-markdown.md` (§7 Lists) gains checklists in Task 4.

## Global Constraints

- **Formats.** `minReader` stays `1`. Profiles never write `kind`; the profile's kind goes under `profileKind`. Notes have no `kind`.
- **Header key names, exactly:**
  - `profileKind`, with values `character`, `place` or `item`;
  - `names`, with sub-keys `first`, `surname`, `full` and `other` (a list);
  - `fields`, a list of `{ label, value }`.
- **Default sections** (spec §3.2):
  - character: About, Backstory, Relevance, Themes, Subtext, Narrative arc, Inspirations, Remarks;
  - place: About, Description, History, Remarks;
  - item: About, Description, Remarks.
- **Default fields:** character: Age, Occupation; place: Location; item: none. Their values start as `""`.
- **New-project folders,** in this order: Manuscript (`manuscript/`), Characters (`characters/`), Places (`places/`), Notes (`notes/`). Existing projects are never changed.
- **Note formatting:** bold, italic, strikethrough, bulleted and numbered lists, headings and checklists.
- **Profile formatting:** bold, italic and lists; sections are level-2 headings. No tables (they come in Plan 4).
- **Checklist syntax:** `- [ ] text` / `- [x] text` (CommonMark task-list syntax). Editor nodes are `taskList` / `taskItem`.
- **Approved decisions** (mockups):
  1. Facts sit as a two-column list at the top of the profile.
  2. The title follows the names until the writer types their own title.
  3. There are four add buttons in a 2×2 grid: Document, Note, Profile, Folder.
  4. Empty sections show "Empty" in grey italics.
  5. Removing a field or section happens at once, with an Undo notice and no confirmation.
- **Design.**
  - Follow `DESIGN.md` and run its §9 checklist on every changed screen.
  - Icons are Phosphor light, 18 px.
  - Touch targets are at least 36 px on desktop and 44 px with `pointer: coarse`.
  - No wax-red button is added.
  - Every interface string comes from `src/i18n/en.ts`.
- **Process.**
  - Test-driven development: write the failing test first and watch it fail.
  - Never weaken a test.
  - Commit with `git commit -s`, ending the message with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
  - Work on branch `m1b-plan1`.
- **CI must stay green** with:
  - `cargo fmt -p pulp-core --check`, `cargo clippy -p pulp-core --all-targets -- -D warnings`, `cargo test -p pulp-core`;
  - the same three for `-p pulp`;
  - `npm run typecheck` and `npm test`.

## Review Focus

1. **A hand-edited or odd profile header.**
   - Examples: `fields` that is not a list, `Age: 34` written as a number, a field with no `value`, `names` written as a plain string.
   - Expected: the profile still opens and shows what it can. Pulp never rewrites or drops those keys. The facts stay read-only until the shape is one Pulp knows.
   - Pinned in Task 2.
2. **Files from other versions.**
   - Examples: a profile with an unknown `profileKind` (a later `contact`), or a 1b file opened by the 1a rules.
   - Expected: the item is found, not reported missing, shows a generic profile icon, and keeps its kind on every save.
   - Pinned in Tasks 1 and 2.
3. **Odd checklists from a file.**
   - Examples: a list that mixes task and plain items, `[X]` in capitals, `- [ ]` with no text, or `- [ ]` typed as text in a document.
   - Expected: the text is kept byte for byte (protected or plain), never turned into something else.
   - Pinned in Task 4.
4. **Title-follows-names edge cases.**
   - Examples: the writer typed their own title and then edits the names; the names are all cleared; a name contains `/`.
   - Expected: their own title is never overwritten, the title is never emptied, and the file name stays legal.
   - Pinned in Task 7.
5. **Body and facts saved close together.**
   - Example: removing a section, then a field, then switching items before the 2-second autosave fires.
   - Expected: both saves land, and neither overwrites the other's part of the file.
   - Pinned in Task 2 (core) and Task 7 (flush on leave).

---

### Task 1: Note and profile items in the core, and new-project folders

**Files:**
- Modify: `crates/pulp-core/src/header.rs`, `crates/pulp-core/src/items.rs`, `crates/pulp-core/src/manifest.rs`, `crates/pulp-core/src/project.rs`
- Test: `crates/pulp-core/tests/items.rs`, `crates/pulp-core/tests/header.rs`, `crates/pulp-core/tests/manifest.rs`
- Create: `crates/pulp-core/tests/fixtures/1b-note.md`, `crates/pulp-core/tests/fixtures/1b-profile.md`. These are copied verbatim from spec §3.1 and §3.2 (Ana Ferreira example), with a fixed ULID in place of `01JC…`.

**Interfaces:**
- Produces:
  - `pub enum ProfileKind { Character, Place, Item }` in `header.rs`.
    - `fn as_str(&self) -> &'static str` returns `"character"`, `"place"` or `"item"`.
    - `fn parse(s: &str) -> Option<ProfileKind>`.
    - `fn default_sections(&self) -> &'static [&'static str]`.
    - `fn default_fields(&self) -> &'static [&'static str]`.
  - `ItemHeader::new_note(title: &str) -> ItemHeader`: `type: note`, no `kind`, empty `extra`.
  - `ItemHeader::new_profile(title: &str, kind: ProfileKind) -> ItemHeader`:
    - `type: profile`, no `kind`;
    - `extra` holds, in order, `profileKind` (string) and `fields` (a sequence of `{label, value: ""}` maps from `default_fields`; `[]` for item);
    - no `names` key.
  - `pub fn profile_body(kind: ProfileKind) -> String` in `header.rs`.
  - On `Project<S>` in `items.rs`:
    - `fn create_item(&mut self, folder: &Id, header: ItemHeader, body: &str) -> Result<Id, ProjectError>`, which is the existing `create_document` logic, unchanged;
    - `fn create_note(&mut self, folder: &Id, title: &str) -> Result<Id, ProjectError>`;
    - `fn create_profile(&mut self, folder: &Id, title: &str, kind: ProfileKind) -> Result<Id, ProjectError>`;
    - `create_document` keeps its signature and calls `create_item`.
  - `Manifest::new` builds four top-level folders: (`Manuscript`, `manuscript`), (`Characters`, `characters`), (`Places`, `places`), (`Notes`, `notes`).
  - `PROJECT_DIRS` gains `"characters"` and `"places"`, so its length becomes 8.

- [ ] **Step 1: Write the failing tests**
  - In `tests/header.rs`:
    - `profile_body_lists_default_sections`:
      ```rust
      assert_eq!(profile_body(ProfileKind::Place), "## About\n\n## Description\n\n## History\n\n## Remarks\n");
      assert_eq!(profile_body(ProfileKind::Item), "## About\n\n## Description\n\n## Remarks\n");
      assert!(profile_body(ProfileKind::Character).starts_with("## About\n\n## Backstory\n\n## Relevance\n\n## Themes\n\n## Subtext\n\n## Narrative arc\n\n## Inspirations\n\n## Remarks\n"));
      ```
    - `new_profile_writes_profile_kind_and_fields_never_kind`: render `new_profile("Ana", ProfileKind::Character)`, then check that:
      - the text contains `profileKind: character`;
      - it does not contain a line starting `kind:`;
      - re-parsing gives `extra["fields"]` as a two-entry sequence with labels `Age` and `Occupation`, both values `""`.
    - `one_a_rules_read_1b_fixtures`: `parse_markdown_item` on both fixture files returns `Ok`, with `item_type` `Profile` and `Note`, and keeps `names` and `fields` in `extra`. Re-rendering then re-parsing gives an equal `ItemHeader`.
  - In `tests/items.rs`:
    - `create_profile_writes_sections_and_header`: `create_profile(&ms, "Untitled place", ProfileKind::Place)`.
      - The path is `manuscript/untitled-place.md`.
      - `read_item(...).body == profile_body(ProfileKind::Place)`.
      - The id is in `manifest().item_ids()`.
    - `create_note_is_empty_note`: the header `item_type == ItemType::Note`, `kind == None`, and the body is `""`.
    - `profiles_and_notes_are_found_on_reopen`: create one of each, reopen with `Project::open`, and the report's `missing` and `found` are both empty.
  - In `tests/manifest.rs`:
    - `new_manifest_has_four_folders`: titles are `["Manuscript","Characters","Places","Notes"]` and paths are `["manuscript","characters","places","notes"]`.
    - `create_makes_the_folders_on_disk`: after `Project::create`, both `characters/` and `places/` exist.
    - `open_does_not_add_folders_to_old_projects`: a manifest JSON with only Manuscript, opened, meets all of these:
      - it still has one top-level folder;
      - the manifest file bytes are unchanged;
      - neither `characters/` nor `places/` exists on disk;
      - the report's `recreated` list is empty.
      - Opening re-creates only `HIDDEN_DIRS` (`project.rs`, in `open`). Keep it that way.

- [ ] **Step 2: Run them and see them fail**
  - Run: `cargo test -p pulp-core`
  - Expected: compile errors (`ProfileKind`, `profile_body` and `create_profile` don't exist) and, once it compiles, the folder-count failures.

- [ ] **Step 3: Implement.**
  - `profile_body` joins `"## {name}"` with `"\n\n"` and ends with `"\n"`.
  - The fixtures' `fields` use YAML flow maps exactly as in the spec.

- [ ] **Step 4: Run the tests and see them pass**
  - Run: `cargo test -p pulp-core && cargo clippy -p pulp-core --all-targets -- -D warnings && cargo fmt -p pulp-core --check`
  - Expected: all pass.
  - Existing tests that count folders or `PROJECT_DIRS` are updated only where they assert the old count.

- [ ] **Step 5: Commit**
  - `git commit -s -m "feat(core): note and profile items, Characters/Places/Notes in new projects"`

---

### Task 2: Profile facts and typed tree nodes in the core

**Files:**
- Create: `crates/pulp-core/src/profile.rs`, and add `pub mod profile;` to `lib.rs`
- Modify: `crates/pulp-core/src/tree.rs`
- Test: `crates/pulp-core/tests/profile.rs` (new), `crates/pulp-core/tests/items.rs`

**Interfaces:**
- Consumes: `ProfileKind`, `create_profile` and `create_note` from Task 1.
- Produces, in `profile.rs` (all `Serialize` + `Deserialize`, `#[serde(rename_all = "camelCase")]`):
  - `pub struct ProfileNames`:
    - `first`, `surname` and `full` are each `Option<String>`;
    - `other` is `Vec<String>` with `#[serde(default)]`.
  - `pub struct ProfileField { pub label: String, pub value: String }`.
  - `pub struct ProfileFacts`:
    - `names: Option<ProfileNames>`;
    - `fields: Vec<ProfileField>`;
    - `editable: bool`.
  - `pub fn profile_facts(header: &ItemHeader) -> ProfileFacts`, a lenient reader:
    - scalars (string, number, bool) become strings;
    - `other` may be a list of scalars or one scalar;
    - a missing `fields` gives `[]`;
    - `editable` is false when `names` is present but not a mapping, or when `fields` is present but is not a sequence of mappings.
  - `pub fn set_profile_facts(header: &mut ItemHeader, names: Option<&ProfileNames>, fields: &[ProfileField])`:
    - **Names:** merges into the existing `names` mapping and keeps its unknown sub-keys. An empty or whitespace value removes that sub-key; an empty `other` removes `other`. If the mapping ends up empty, `names` is removed. A new `names` key is inserted just before `fields` (`shift_insert`), or appended if there is no `fields`.
    - **Fields:** replaced as a sequence of `{label, value}`. Rows where both label and value are empty after trimming are dropped.
  - `Project::save_profile_facts(&mut self, id: &Id, names: Option<&ProfileNames>, fields: &[ProfileField]) -> Result<(), ProjectError>`:
    - reads the item verified, as `save_body` does;
    - refuses with `ProjectError::Header(HeaderError::Invalid("profile facts are not in a form Pulp can edit".into()))` when the item is not a profile or the facts are not editable;
    - writes atomically and keeps the body.
- Produces, in `tree.rs`:
  - `TreeNode` gains three fields, each `#[serde(skip_serializing_if = "Option::is_none")]`:
    - `item_type: Option<ItemType>`, set for readable items and `None` for folders and missing items;
    - `profile_kind: Option<String>`, the raw `profileKind` string, for profiles only;
    - `role: Option<FolderRole>`.
  - `pub enum FolderRole { Manuscript, Characters, Places, Notes }` (camelCase). It is set only on top-level folders whose `path` is exactly `manuscript`, `characters`, `places` or `notes`.

- [ ] **Step 1: Write the failing tests** in `tests/profile.rs`
  - `reads_spec_example`: the Task 1 profile fixture gives:
    - names `first: Ana`, `surname: Ferreira`, `full: Ana Margarida Ferreira`, `other: ["Aninhas"]`;
    - fields `Age=34` and `Occupation=Lighthouse keeper`;
    - `editable: true`.
  - `numbers_and_missing_values_become_text`: `fields: [{label: Age, value: 34}, {label: Eyes}]` reads as `Age="34"` and `Eyes=""`, editable.
  - `odd_shapes_are_read_only`: each of `fields: Age 34`, `fields: [Age]` and `names: Ana` gives `editable == false`, and `save_profile_facts` returns `Err` and leaves the file bytes unchanged.
  - `unknown_name_keys_survive`: with `names: {first: Ana, nickname: Nina}`, after `set_profile_facts` with first `Ana`, surname `Reis`, the result has `nickname: Nina`, and the key order is `first, nickname, surname`.
  - `clearing_all_names_removes_the_key`: setting all names to empty removes `names` from `extra`.
  - `unknown_profile_kind_is_kept`: a header with `profileKind: contact` survives `save_profile_facts` and `save_body`, and `profile_kind` in the tree is `"contact"`.
  - `facts_and_body_saves_keep_each_other` (Review Focus 5):
    - `save_profile_facts(..., fields=[Age=34])`, then `save_body(id, "## About\n\nText.\n")`, then `save_profile_facts(..., fields=[Age=35])`;
    - the final file has `Age` `35` and the body `## About\n\nText.\n`.
  - `tree_carries_types_and_roles`: a new project with one note in Notes and a character in Characters has:
    - folder roles `manuscript`, `characters`, `places`, `notes`;
    - the note node with `item_type == Some(ItemType::Note)`;
    - the character node with `profile_kind == Some("character")`;
    - a nested folder under Characters with `role == None`.

- [ ] **Step 2: Run them and see them fail**
  - Run: `cargo test -p pulp-core --test profile`
  - Expected: compile errors.

- [ ] **Step 3: Implement** `profile.rs`, `save_profile_facts` (in `items.rs`, next to `save_body`) and the tree fields.

- [ ] **Step 4: Run all core checks and see them pass**
  - Run: `cargo test -p pulp-core && cargo clippy -p pulp-core --all-targets -- -D warnings && cargo fmt -p pulp-core --check`
  - Expected: all pass.

- [ ] **Step 5: Commit**
  - `git commit -s -m "feat(core): profile facts read leniently and saved without touching the body; typed tree nodes"`

---

### Task 3: Tauri commands and TypeScript bindings

**Files:**
- Modify: `src-tauri/src/project_cmds.rs`, `src-tauri/src/lib.rs` (register the commands), `src/app/core.ts`
- Test: the tests module in `src-tauri/src/project_cmds.rs`, and `src/app/core.test.ts` (create it if missing, or add to an existing core-binding test)

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces, in Rust (each with a `*_with(state, ...)` function, as the existing commands have):
  - `create_note(project: String, folder: Id, title: String) -> Result<Id, AppError>`;
  - `create_profile(project: String, folder: Id, title: String, profile_kind: String) -> Result<Id, AppError>`. An unknown kind gives `ErrorCode::Invalid`, which already exists;
  - `save_profile_facts(project: String, id: Id, names: Option<ProfileNames>, fields: Vec<ProfileField>) -> Result<(), AppError>`;
  - `DocumentView` gains these camelCase fields:
    - `item_type: ItemType`;
    - `profile_kind: Option<String>`, with skip-if-none;
    - `facts: Option<ProfileFacts>`, set for profiles only, with skip-if-none.
- Produces, in TypeScript (`src/app/core.ts`):
  ```ts
  export type ItemType = 'document' | 'note' | 'profile';
  export type ProfileKind = 'character' | 'place' | 'item';
  export type FolderRole = 'manuscript' | 'characters' | 'places' | 'notes';
  export type ProfileNames = { first?: string | null; surname?: string | null; full?: string | null; other: string[] };
  export type ProfileField = { label: string; value: string };
  export type ProfileFacts = { names: ProfileNames | null; fields: ProfileField[]; editable: boolean };
  // TreeNode gains: itemType?: ItemType; profileKind?: string; role?: FolderRole;
  // DocumentView gains: itemType?: ItemType (absent means 'document'); profileKind?: string; facts?: ProfileFacts;
  export const createNote = (project: string, folder: string, title: string) => invoke<string>('create_note', { project, folder, title });
  export const createProfile = (project: string, folder: string, title: string, profileKind: ProfileKind) =>
    invoke<string>('create_profile', { project, folder, title, profileKind });
  export const saveProfileFacts = (project: string, id: string, names: ProfileNames | null, fields: ProfileField[]) =>
    invoke<void>('save_profile_facts', { project, id, names, fields });
  ```

- [ ] **Step 1: Write the failing tests** in `project_cmds.rs` tests
  - `create_project_has_four_folders`: titles `["Manuscript","Characters","Places","Notes"]`; the first document is still Chapter 1.
  - `profile_round_trip_through_commands`:
    - `create_profile_with(.., "Untitled character", "character")`;
    - `read_document` returns `itemType` `"profile"`, `profileKind` `"character"`, and facts fields `Age` and `Occupation`;
    - `save_profile_facts_with` with names first `Ana`, then `read_document`, shows it.
  - `unknown_kind_is_refused`: `create_profile_with(.., "x", "dragon")` gives an `Err` with the invalid code, and no file is created.
  - `document_view_json_shape`: `serde_json::to_value` of a document's view is exactly `{"title":..,"body":..,"itemType":"document"}`.
  - Update the existing exact-JSON tree test so it expects `"role":"manuscript"` on the Manuscript folder and `"itemType":"document"` on documents.

- [ ] **Step 2: Run them and see them fail**
  - Run: `cargo test -p pulp`
  - Expected: compile errors, then assertion failures.

- [ ] **Step 3: Implement the commands, register them, and add the TypeScript bindings.**
  - TS check: `src/app/core.test.ts` asserts with `mockIPC` that `createProfile('p','f','T','place')` sends `create_profile` with `{project:'p',folder:'f',title:'T',profileKind:'place'}`.

- [ ] **Step 4: Run everything and see it pass**
  - Run: `cargo test -p pulp && cargo clippy -p pulp --all-targets -- -D warnings && cargo fmt -p pulp --check && npm run typecheck && npm test`
  - Expected: all pass.

- [ ] **Step 5: Commit**
  - `git commit -s -m "feat: commands to create notes and profiles and save profile facts"`

---

### Task 4: Checklists in Pulp Markdown and the editor

**Files:**
- Modify: `src/markdown/model.ts`, `schema.ts`, `parse.ts`, `serialize.ts`, `normalize.ts`, `cases.ts` (round-trip cases), `src/editor/extensions.ts`, `docs/specs/pulp-markdown.md`
- Test: `src/markdown/roundtrip.test.ts` (it uses `cases.ts`), `src/markdown/preserve.test.ts`, `src/markdown/parse.test.ts`, `src/editor/extensions.test.ts` (the existing schema-equality test)

**Interfaces:**
- Produces:
  - **Schema nodes:**
    - `taskList`: `{ group: 'block', content: 'taskItem+' }`;
    - `taskItem`: `{ attrs: { checked: { default: false } }, content: 'paragraph (paragraph | bulletList | orderedList | taskList)*' }`;
    - `listItem` content becomes `'paragraph (paragraph | bulletList | orderedList | taskList)*'`.
  - **Editor:** `TaskList` and `TaskItem` from `@tiptap/extension-list`, extended with the same `content`, `nested: true` and `noRules`. Each checkbox gets a label: "Done" or "Not done" (i18n `checklist.done` / `checklist.notDone`), followed by the item's text. Use TaskItem's `a11y.checkboxLabel` option if this TipTap version has it, otherwise a small node-view tweak.
  - **Shortcut:** `Mod-Enter` toggles `checked` on the task item holding the cursor.
    - It acts **only** inside a task item and returns `false` everywhere else.
    - It is registered with a higher priority than `HardBreak`, whose own `Mod-Enter` (a line break) must keep working outside checklists.
- **Read rule** (`parse.ts`):
  - A `bullet_list` becomes `taskList` only when **every** item's first inline token `content` starts with `[ ] ` or `[x] ` (lowercase `x`, one space, then at least one character).
  - The marker is removed from that paragraph's text, and `checked` is set from it.
  - Any other bullet list stays `bulletList`. The existing exact-write-back rule then keeps mixed lists, `[X]` and empty `- [ ]` byte for byte as protected blocks.
- **Write rule** (`serialize.ts`):
  - Items are written as `- [ ] ` / `- [x] `, with continuation indent 2.
  - The loose and tight rule is the same as for bullet lists.
  - For run alternation, `taskList` counts as the same kind as `bulletList`. So a bullet list directly followed by a task list writes the second with `*`, and vice versa.

- [ ] **Step 1: Write the failing tests**
  - Round-trip cases in `cases.ts` (`doc` ↔ `md` exact):
    - `'checklist'`: `taskList(taskItem(false,'Buy rope'), taskItem(true,'Ask Dona Rosa'))` ↔ `'- [ ] Buy rope\n- [x] Ask Dona Rosa\n'`;
    - `'checklist after bullets'`: `bulletList(item('a'))`, then `taskList(taskItem(false,'b'))` ↔ `'- a\n\n* [ ] b\n'`;
    - `'nested checklist'`: `taskItem(false, p('Trip'), taskList(taskItem(true,'Tickets')))` ↔ `'- [ ] Trip\n  - [x] Tickets\n'`;
    - `'bracket text stays text'`: `bulletList(item('[ ] not a task'))` ↔ `'- \\[ \\] not a task\n'`.
  - Preserve tests (each source reads back unchanged and contains a `rawBlock`):
    - `'- [ ] a\n- b\n'` (mixed);
    - `'- [X] a\n'` (capital X);
    - `'- [ ]\n'` (empty task).
  - Schema equality: the existing test in `extensions.test.ts` must still pass once both sides have the new nodes. Watch it fail after changing only one side.
  - Editor tests (in `extensions.test.ts`, with a headless editor):
    - `Mod-Enter` with the cursor in `Buy rope` sets `checked` to `true`;
    - `Mod-Enter` in an ordinary paragraph still inserts a `hardBreak`.

- [ ] **Step 2: Run them and see them fail**
  - Run: `npx vitest run src/markdown src/editor/extensions.test.ts`
  - Expected: the new cases fail.

- [ ] **Step 3: Implement**, including `normalize.ts`'s list of allowed node types.
  - Update `pulp-markdown.md`:
    - remove "checklists" from the §1 not-yet list;
    - add a **Checklists** bullet to §7 stating the read and write rules above, with one example.

- [ ] **Step 4: Run them and see them pass**
  - Run: `npm run typecheck && npm test`
  - Expected: all pass, including the property-based round-trip tests. Extend `arbitrary.ts` to generate `taskList` too.

- [ ] **Step 5: Commit**
  - `git commit -s -m "feat(markdown): checklists (- [ ] / - [x]) as taskList and taskItem"`

---

### Task 5: The floating formatting bar

**Files:**
- Create: `src/editor/FormatBar.tsx`, `src/editor/FormatBar.test.tsx`
- Modify: `src/editor/Editor.tsx` (render the bar inside the sheet), `src/editor/extensions.ts` (list shortcuts), `src/components/Icons.tsx`, `src/i18n/en.ts`, `src/theme.css`

**Interfaces:**
- Consumes: `taskList` from Task 4; `ItemType` from Task 3.
- Produces:
  - `export const FORMAT_SETS: Record<ItemType, FormatAction[]>` in `FormatBar.tsx`, with:
    ```ts
    type FormatAction = 'bold' | 'italic' | 'underline' | 'strike' | 'heading' | 'bulletList' | 'orderedList' | 'taskList';
    // document: bold, italic, underline, strike, heading, bulletList, orderedList
    // note:     bold, italic, strike, heading, bulletList, orderedList, taskList
    // profile:  bold, italic, bulletList, orderedList
    ```
  - `export default function FormatBar({ editor, itemType }: { editor: Editor; itemType: ItemType })`.
- **Behaviour:**
  - The bar shows while the editor has focus and a non-empty text selection. It sits 8 px above the selection's start (`editor.view.coordsAtPos(from)`, relative to the sheet) and hides otherwise.
  - It is a `role="toolbar"` with `aria-label` from `format.toolbar`. Each button has an `aria-label` and a `title` that includes its shortcut, and uses `aria-pressed` for marks.
  - `Alt+F10` moves focus into the bar, the arrow keys move between buttons, and `Escape` returns focus to the text with the selection kept.
  - `heading` toggles level 2.
- **Shortcuts** (`extensions.ts`; the lists previously had none):
  - `Mod-Shift-8` for the bulleted list, `Mod-Shift-7` for the numbered list, `Mod-Shift-9` for the checklist;
  - `Mod-Shift-x` for strikethrough.
- **Icons**, Phosphor light: `TextB`, `TextItalic`, `TextUnderline`, `TextStrikethrough`, `TextHTwo`, `ListBullets` (reuse `ListIcon`), `ListNumbers`, `ListChecks`.
- **i18n keys:**
  - `format.toolbar` "Formatting"
  - `format.bold` "Bold", `format.italic` "Italic", `format.underline` "Underline", `format.strike` "Strikethrough"
  - `format.heading` "Heading", `format.bulletList` "Bulleted list", `format.orderedList` "Numbered list", `format.taskList` "Checklist"

- [ ] **Step 1: Write the failing tests** in `FormatBar.test.tsx`
  - `shows the note set over a selection`: after selecting text in a note, the toolbar's buttons (by accessible name) are, in order: Bold, Italic, Strikethrough, Heading, Bulleted list, Numbered list, Checklist.
  - `profile set has no heading or checklist`.
  - `hidden without a selection`.
  - `checklist button turns the paragraph into a task item`: afterwards `editor.getJSON()` holds `taskList`.
  - `Alt+F10 focuses the first button and Escape returns to the text`.
  - `Mod-Shift-8 makes a bulleted list` (in `extensions.test.ts`).
  - Keyboard layouts (master §18.4: defaults are tested on Portuguese, Spanish, French, German and Polish layouts):
    - `list shortcuts work when Shift+digit types punctuation`: dispatch `keydown` with `ctrlKey`, `shiftKey`, `key: '('` and `keyCode: 56`, as a German, Spanish or Portuguese keyboard sends for Ctrl+Shift+8. A bulleted list is made.
    - The same for `key: '/'`, `keyCode: 55` (numbered list) and `key: ')'`, `keyCode: 57` (checklist).
    - Do this through ProseMirror's keyCode fallback, or match on `keyCode` if that fallback doesn't cover it.
    - French has digits on Shift, and Polish is like US, so `key: '8'` is tested too.
    - `Mod-Shift-x`, `Alt+Arrow` and `Alt+F10` use letters, arrows and function keys, which every listed layout sends the same way, so they need no layout test.
    - None of these shortcuts use Ctrl+Alt (AltGr).
  - Design rules: call `expectDesignRules` (from `src/test/designRules`) on the rendered bar.

- [ ] **Step 2: Run them and see them fail**
  - Run: `npx vitest run src/editor`

- [ ] **Step 3: Implement.**
  - Style the bar as `DESIGN.md` §6.1 describes: ink background, desk-coloured icons, 3 px corners, and the sheet shadow.
  - Buttons are at least 36 × 36, or 44 with `pointer: coarse`.
  - No movement with reduced motion; otherwise a 120 ms fade.

- [ ] **Step 4: Run all tests and see them pass**
  - Run: `npm run typecheck && npm test`

- [ ] **Step 5: Commit**
  - `git commit -s -m "feat(editor): floating formatting bar with per-type buttons and list shortcuts"`

---

### Task 6: Making notes and profiles; type icons; an editable title on the sheet

**Files:**
- Create: `src/screens/newItems.ts`, `src/screens/newItems.test.ts`, `src/editor/TitleField.tsx`, `src/editor/TitleField.test.tsx`
- Modify:
  - `src/screens/Project.tsx` (add grid, Profile menu, commands, context-menu actions, open after create);
  - `src/components/Tree.tsx` (type icons, new folder actions);
  - `src/components/ContextMenu.tsx` (optional `initial` index), `src/components/Icons.tsx`;
  - `src/editor/Editor.tsx` (replace the `<h1>` with `TitleField`; new prop `onRename`);
  - `src/i18n/en.ts`, `src/theme.css`.
- Test: `src/screens/Project.test.tsx`, `src/components/Tree.test.tsx` (create it if there is none)

**Interfaces:**
- Consumes: `createNote`, `createProfile`, `TreeNode.itemType`, `profileKind` and `role` from Task 3.
- Produces:
  - In `newItems.ts`:
    ```ts
    export type NewKind = 'note' | 'character' | 'place' | 'item';
    /** The folder a new item goes in: the selected folder, or the selected item's folder;
     *  else the top-level folder with the matching role (notes / characters / places);
     *  else the first top-level folder. */
    export function targetFolder(tree: TreeNode[], selectedId: string | null, kind: NewKind): string | null;
    /** The profile kind highlighted in the + Profile menu: from the nearest top-level ancestor's role. */
    export function preselectedKind(tree: TreeNode[], selectedId: string | null): ProfileKind; // characters→character, places→place, else character
    ```
  - `TitleField({ title, onCommit, focusOnMount }: { title: string; onCommit: (t: string) => Promise<void>; focusOnMount?: boolean })`:
    - one line, Gelasio 600 28 px, `aria-label` `editor.title`;
    - `Enter` commits and moves the cursor into the body;
    - `Escape` restores the old title;
    - blur commits;
    - a blank title restores the old one;
    - `focusOnMount` focuses it with all text selected.
  - `Editor` prop `onRename: (title: string) => Promise<void>`. `Project` implements it as `renameNode`, then refresh the tree, then update `doc.title`.
  - Commands, each creating in `targetFolder` and then opening the new item:
    - `project.newNote` (label `command.newNote`);
    - `project.newCharacter`, `project.newPlace`, `project.newItem`.
  - `TreeAction` gains `'newNote' | 'newCharacter' | 'newPlace' | 'newItem'`. They appear in the context menu of **folders**, after Rename.
  - **Add grid:**
    - `.project-add` becomes a 2 × 2 grid: Document, Note / Profile ▾, Folder.
    - Profile opens a menu (`role="menu"`) of Character, Place and Item with `preselectedKind` focused. Up and Down move, Enter makes the item, Escape closes and returns focus to the button.
  - **After creating a note or profile:**
    - it is selected in the tree and opened;
    - a character focuses the First name field (Task 7 supplies it; until then, the title);
    - other kinds focus the `TitleField` with the text selected.
    - Documents and folders keep today's inline tree rename.
  - **New titles** come from `untitled.note` "Untitled note", `untitled.character` "Untitled character", `untitled.place` "Untitled place" and `untitled.item` "Untitled item".
  - **Type icons in the tree:**
    - document: `FileText`; note: `Note`; character: `User`; place: `MapPin`; item: `Cube`; a profile of unknown kind: `User`;
    - same colour rule as today's document icon (muted, teal when selected).
  - **i18n keys:**
    - `project.newNote` "Note", `project.newProfile` "Profile"
    - `command.newNote` "New note", `command.newCharacter` "New character", `command.newPlace` "New place", `command.newItem` "New item"
    - `profile.kind.character` "Character", `profile.kind.place` "Place", `profile.kind.item` "Item", `note.kind` "Note"
    - `editor.title` "Title"
    - the four `untitled.*` keys above
  - A small kind line above the title on notes and profiles: the type icon and its word, in 13 px muted text, as in the mockups.

- [ ] **Step 1: Write the failing tests**
  - In `newItems.test.ts`:
    - `note goes to Notes when nothing is selected`;
    - `character goes to the selected folder`;
    - `place with a chapter selected goes to the chapter's folder`;
    - `falls back to the first folder when there is no matching role` (a tree with no roles, as in old projects);
    - `preselects place inside a nested folder of Places`.
  - In `Project.test.tsx`:
    - `+ Profile opens the kind menu with Character focused inside Characters; Enter sends create_profile with profileKind 'character' and title 'Untitled character', then read_document for the new id`;
    - `Escape closes the menu and focus returns to the Profile button`;
    - `+ Note sends create_note to the notes folder and focuses the title with its text selected`;
    - `title field: Enter commits rename_node; a blank title sends nothing and restores the old title`;
    - `folder context menu offers New note, New character, New place, New item`.
  - In `Tree.test.tsx`: `each item type shows its icon` (assert by `data-icon` attributes that `Icons.tsx` sets, for example `data-icon="user"`).

- [ ] **Step 2: Run them and see them fail**
  - Run: `npx vitest run src/screens src/components src/editor/TitleField.test.tsx`

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run everything and see it pass**
  - Run: `npm run typecheck && npm test`

- [ ] **Step 5: Commit**
  - `git commit -s -m "feat(ui): + Note and + Profile, type icons, editable sheet title"`

---

### Task 7: The profile facts editor

**Files:**
- Create: `src/editor/ProfileFacts.tsx`, `src/editor/ProfileFacts.test.tsx`, `src/editor/profileTitle.ts`, `src/editor/profileTitle.test.ts`, `src/components/UndoNotice.tsx`, `src/components/UndoNotice.test.tsx`
- Modify: `src/editor/Editor.tsx` (render `ProfileFacts` between the title and the body for profiles; `flush` and `dirty` cover both savers), `src/screens/Project.tsx` (title follows names), `src/i18n/en.ts`, `src/theme.css`, `src/components/Icons.tsx`

**Interfaces:**
- Consumes: `saveProfileFacts` and the `ProfileFacts` types (Task 3); `Autosaver` (`src/editor/autosave.ts`); `TitleField` and `onRename` (Task 6).
- Produces:
  - In `profileTitle.ts`:
    ```ts
    /** Full name if given, otherwise first name and surname joined by a space; '' when none. Trimmed. */
    export function titleFromNames(n: ProfileNames | null): string;
    /** The title to set after the names change, or null to leave it.
     *  Follows when current === titleFromNames(before), or titleFromNames(before) === '' and current === untitled.
     *  Never returns ''. */
    export function nextTitle(current: string, before: ProfileNames | null, after: ProfileNames | null, untitled: string): string | null;
    ```
  - `ProfileFacts({ project, id, kind, facts, onNames, onRemoved, focusFirstName })`:
    - **kind:** the profile kind string.
    - **onNames:** `(before: ProfileNames | null, after: ProfileNames | null) => void`, called after a successful facts save that changed the names.
    - **onRemoved:** `(undo: () => void) => void`, called when a field is removed, so `Editor` can show the notice.
    - **Names group** (characters only): First name, Surname, Full name, and Other names as removable tags plus an "Add a name…" input (Enter adds; Backspace on the empty input removes the last tag).
    - **Details group:** one row per field.
      - Label and value are inline inputs.
      - Each row has a grip (`aria-label` `profile.dragField`, HTML5 drag to reorder) and a remove button (`profile.removeField`).
      - `Alt+ArrowUp` / `Alt+ArrowDown` in a row move it.
      - Under the rows: "Add field". It adds a row with the label input focused. Enter moves to the value. Escape on a row whose label and value are both empty removes it.
    - **Saving:** its own `Autosaver`. `serialize` is the JSON of `{names, fields}`; `save` calls `saveProfileFacts`. It uses the same 2-second debounce and save-error handling as the body.
    - **Read-only:** when `facts.editable` is false, it shows the values as plain text with the `profile.factsReadOnly` note, and never saves.
    - **Layout:** a two-column grid (label 132 px, value), as in the mockups. At `max-width: 720px` each label stacks above its value.
  - `UndoNotice({ message, onUndo, onClose })`:
    - `role="status"`, with an "Undo" button (`common.undo`);
    - closes after 8 s, on Undo, or when `onClose` is called. `Editor` calls `onClose` on the next edit.
    - Placed at the bottom centre of the sheet area.
  - **Title follows names**, in `Project`:
    - `onNames(before, after)` computes `nextTitle(doc.title, before, after, t('untitled.character'))`;
    - when it is not null, it calls the same rename path as `TitleField`.
  - **i18n keys:**
    - `profile.names` "Names", `profile.details` "Details"
    - `profile.first` "First name", `profile.surname` "Surname", `profile.full` "Full name", `profile.other` "Other names"
    - `profile.addName` "Add a name…", `profile.removeName` "Remove {name}"
    - `profile.addField` "Add field", `profile.fieldLabel` "Field name", `profile.fieldValue` "Value"
    - `profile.removeField` "Remove field {label}", `profile.dragField` "Drag to reorder {label}"
    - `profile.fieldRemoved` "Field removed", `common.undo` "Undo"
    - `profile.factsReadOnly` "These details are kept as they are. Pulp can't edit them because they aren't written in a form it knows."

- [ ] **Step 1: Write the failing tests**
  - In `profileTitle.test.ts` (Review Focus 4):
    - `follows the derived title`: `nextTitle('Ana Ferreira', {first:'Ana',surname:'Ferreira',other:[]}, {first:'Ana',surname:'Reis',other:[]}, 'Untitled character') === 'Ana Reis'`;
    - `full name wins`;
    - `starts following from the untitled title`;
    - `keeps a title the writer typed`: `nextTitle('The keeper', before, after, …) === null`;
    - `never empties the title`: when `after` is all empty, the result is `null`;
    - `a slash in a name is passed through` (the core's file-name rule makes it legal; checked in the Project test below).
  - In `ProfileFacts.test.tsx`:
    - `character shows names and details groups; place shows only details`;
    - `typing a value autosaves after 2 s with the full fields list` (fake timers; asserts the `save_profile_facts` args);
    - `Add field focuses a new label; Enter moves to value; Escape on an empty row removes it without saving`;
    - `Alt+ArrowDown moves Occupation below Pronunciation and saves the new order`;
    - `remove field calls onRemoved; its undo restores the row at the same place`;
    - `read-only facts show the note and never call save_profile_facts`;
    - `expectDesignRules` on the rendered facts.
  - In `Project.test.tsx`:
    - `editing the first name of an untitled character renames it`: `rename_node` is sent with `'Ana'` after the facts save;
    - `switching items flushes pending facts and body saves` (Review Focus 5): edit a value and the body, select another item, then assert `save_profile_facts` and `save_document` were both sent before `read_document` for the new id.

- [ ] **Step 2: Run them and see them fail**
  - Run: `npx vitest run src/editor src/screens src/components/UndoNotice.test.tsx`

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run everything and see it pass**
  - Run: `npm run typecheck && npm test`

- [ ] **Step 5: Commit**
  - `git commit -s -m "feat(ui): profile names and fields editor with autosave, reorder and undo"`

---

### Task 8: Profile sections in the editor

**Files:**
- Create: `src/editor/sections.ts`, `src/editor/sections.test.ts`
- Modify: `src/editor/Editor.tsx` (add the extension for profiles, prune on save, the section menu, the undo notice), `src/i18n/en.ts`, `src/theme.css`, `src/components/Icons.tsx`

**Interfaces:**
- Consumes: `UndoNotice` (Task 7), `ContextMenu`.
- Produces, in `sections.ts`:
  ```ts
  /** Level-2 headings and the blocks up to the next level-2 heading or the end. Text before the first is not a section. */
  export function sectionRanges(doc: ProseMirrorNode): { from: number; to: number; title: string }[];
  /** Removes an empty paragraph that is the only block in a section, so untouched sections save as just their heading. */
  export function pruneEmptySections(doc: PulpDoc): PulpDoc;
  export const ProfileSections: Extension; // TipTap extension, profiles only
  ```
- **`ProfileSections`:**
  - **Commands:**
    - `moveSection(index, by: -1 | 1)`;
    - `removeSection(index)`;
    - `addSection(title)`: appends `## title` and selects the heading text;
    - `fillSection(index)`: inserts an empty paragraph after an empty section's heading and puts the cursor there.
  - **Keys:** `Alt-ArrowUp` / `Alt-ArrowDown` move the section holding the cursor; nothing happens before the first heading.
  - **Decorations:**
    - before each level-2 heading, a "…" button (`aria-label` `profile.sectionActions` with `{title}`) that calls the `onSectionMenu(index, rect)` option;
    - after the heading of a section with no blocks, an "Empty" button (grey italic, `profile.empty`) that runs `fillSection`.
- **`Editor`** shows `ContextMenu` at that rect with four entries:
  - **Rename** puts the cursor at the end of the heading with its text selected;
  - **Move up** and **Move down** are disabled at the ends;
  - **Remove section** (trash icon) removes it and shows `UndoNotice` "Section removed". Undo runs the editor's `undo`.
- Below the body, "Add section" (`profile.addSection`) adds "New section" (`profile.newSection`).
- For profiles, the body autosave serializes `pruneEmptySections(normalizeDoc(...))`.
- **i18n keys:**
  - `profile.sectionActions` "Section actions: {title}", `profile.renameSection` "Rename"
  - `profile.sectionUp` "Move up", `profile.sectionDown` "Move down", `profile.removeSection` "Remove section"
  - `profile.sectionRemoved` "Section removed", `profile.addSection` "Add section", `profile.newSection` "New section"
  - `profile.empty` "Empty"

- [ ] **Step 1: Write the failing tests** in `sections.test.ts`, using a headless editor with `parseBody` content
  - `ranges of the place default body`: four sections with titles About, Description, History and Remarks.
  - `text before the first heading is not a section and is never moved`.
  - `moveSection(1, -1) on "## A\n\nx\n\n## B\n\ny\n" gives "## B\n\ny\n\n## A\n\nx\n"` (compare `serializeBody` output).
  - `removeSection takes the heading and its blocks; undo brings them back`.
  - `Alt-ArrowUp in the first section does nothing`.
  - `pruneEmptySections`: the doc for `## A`, an empty paragraph, then `## B` serializes as `"## A\n\n## B\n"`, while a non-empty paragraph is kept.
  - `fillSection then typing "Hi" saves "## About\n\nHi\n\n## Description\n…"`.
- In `Editor.test.tsx`:
  - `the section menu lists Rename, Move up (disabled for the first), Move down, Remove section`;
  - `Remove section shows the notice; Undo restores; the notice closes on the next edit`;
  - `Add section appends "New section" with its text selected`.

- [ ] **Step 2: Run them and see them fail**
  - Run: `npx vitest run src/editor`

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run everything and see it pass**
  - Run: `npm run typecheck && npm test`

- [ ] **Step 5: Commit**
  - `git commit -s -m "feat(editor): profile sections — move, remove with undo, add, empty placeholder"`

---

### Task 9: Documentation and the always-tested list

**Files:**
- Create: `docs/user-guide-notes.md`, the start of the user guide notes, one section per milestone plan
- Modify: `docs/specs/pulp-master-design.md` §21

- [ ] **Step 1: Write `docs/user-guide-notes.md`**, with a "Notes and profiles (1b)" section in plain language:
  - making notes and profiles;
  - fields and sections, and reordering them with Alt+↑/↓;
  - Undo after removing;
  - checklists (Ctrl+Shift+9, Ctrl+Enter to tick);
  - the formatting bar (Alt+F10);
  - **known limit:** extra keys inside a single field entry are not kept when that profile's fields are edited.

- [ ] **Step 2: Add to the §21 "Always tested" list** one bullet: "**Notes and profiles:** profile facts are read leniently and saved without touching the body; checklists round-trip; a 1a build reads 1b notes and profiles."

- [ ] **Step 3: Run the full suite one last time**
  - Run: all CI commands from Global Constraints.
  - Expected: all pass.

- [ ] **Step 4: Run the DESIGN.md §9 checklist** on the note editor, the profile editor and the tree, in Light, Dark and high contrast, through `npm run tauri dev`.
  - Record the result in the commit message body.

- [ ] **Step 5: Commit**
  - `git commit -s -m "docs: user guide notes and always-tested list for notes and profiles"`
