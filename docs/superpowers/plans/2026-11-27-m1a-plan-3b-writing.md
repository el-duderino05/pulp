# Milestone 1a, Plan 3b: Writing — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gonçalo can write in Pulp.

- Opening a document shows it in a real editor, in Write mode (just the text) or Revise mode (tree, toolbar, word count).
- Typing is saved about 2 seconds after he stops, and on switching documents or closing.
- If a save fails, he sees a plain warning and his text stays in Pulp.
- Snapshots are taken every 10 minutes of writing and when a document is closed. He can also save a named snapshot and restore any snapshot.
- Protected blocks Pulp can't edit are shown and kept exactly as they are.
- A new project opens straight into "Chapter 1" with the cursor ready.

**Architecture:**
- The **core already does the hard parts.**
  - `Project::save_body` saves atomically, retries 5 times 200 ms apart (`SAVE_RETRIES`, `RETRY_DELAY`) and keeps the header.
  - `snapshot`, `list_snapshots`, `restore_snapshot` and `thin_history` exist and are tested.
  - 3b adds **no core code**. It adds four Tauri commands, and one call to `thin_history` when a project opens.
- The **editor** is TipTap, configured so its schema matches `pulpSchema` exactly. A test proves the match.
  - Only ProseMirror **JSON** passes between the editor and the converter: `parseBody` → `setContent`, and `getJSON` → `normalizeDoc` → `serializeBody`.
  - The two never share `prosemirror-model` objects.
- **Autosave and the snapshot clock are plain TypeScript classes** in `src/editor/`, outside React. Fake timers test them directly.
- **Write and Revise** are two layouts of the same `Project` screen, around one `<Editor>`. There is one editor instance per open document, recreated on every switch.

**Tech Stack:**
- Tauri 2, React 19, TypeScript, Vitest, jsdom and `mockIPC`, as already in the repository.
- New npm packages, all at one TipTap major (3), pinned exactly at the version current when the task runs.
  - If the current major is not 3, stop and ask, because the extension names below are v3's.
  - The packages:
    - `@tiptap/core`, `@tiptap/react`, `@tiptap/pm`
    - `@tiptap/extension-document`, `-paragraph`, `-text`, `-heading`, `-blockquote`, `-hard-break`
    - `@tiptap/extension-list`, which provides BulletList, OrderedList and ListItem
    - `@tiptap/extension-bold`, `-italic`, `-strike`, `-underline`, `-subscript`, `-superscript`
    - `@tiptap/extensions`, used for UndoRedo only
  - **Not StarterKit.** It brings code, code blocks, links, horizontal rules, a trailing paragraph, and shortcuts that clash with the spec.
- No new Rust dependencies.

**Spec:**
- `docs/specs/2026-11-06-m1a-walking-skeleton.md`
  - §1: the 3b row
  - §3.6: history and thinning
  - §3.9: atomic save and retries
  - §5: out of scope
  - §6: "Done when"
    - closing mid-typing loses at most about 2 s and never corrupts a file
    - he can write in Write and Revise
    - he can restore a snapshot
    - CI is green on Windows, macOS and Linux
- `docs/specs/pulp-master-design.md`
  - §4.9: a failed save retries, then warns, and the text stays in memory
  - §7.1: Write and Revise, switched with Ctrl+E
  - §7.4: the styles
  - §16:
    - autosave about 2 s after typing stops
    - snapshots every 10 minutes of active editing, and on close
    - named snapshots with Ctrl+Shift+S, kept until deleted
  - §18.3: a new project opens into its first document, cursor ready
  - §18.4: shortcuts, and no Ctrl+Alt
- `docs/specs/pulp-markdown.md`
  - §4: elements
  - §8: protected blocks are kept byte for byte
  - §9: `normalizeDoc`
- **Approved mockups** (2026-11-20, approved "as drawn"): https://claude.ai/artifact/KStxt54uWmQRSNN9LJg9sC
  - Screen 5, Editor (Write), and screen 6, Editor (Revise).

## Decisions taken for this plan

Each one is copied into the PR description. Those marked **Confirm** need Gonçalo's yes at plan review.

- **D1. The title is not part of the text.**
  - The `<h1>` above the text is the document's title from its header.
  - It changes only by renaming in the tree. A heading typed in the text does not rename the document.
- **D2. No dimming in Write mode.** **Confirm.**
  - The mockup dims the paragraph before the current one.
  - Master §7.1 says the focus highlight is off by default, and it is an option for later. So 1a draws all text in full ink.
- **D3. Write mode does not switch the computer to full screen in 1a.** **Confirm.**
  - It fills the Pulp window and hides the tree.
  - Master §7.1's "full screen on by default" setting arrives with Settings in a later milestone.
- **D4. Style shortcuts are in.**
  - Ctrl+1 to Ctrl+6 set Title to Subsection (heading levels 1–6), and Ctrl+0 sets Body (master §18.4).
  - Ctrl+B, Ctrl+I and Ctrl+U set bold, italic and underline.
  - Strikethrough, small caps, subscript and superscript have no shortcut in 1a. Ctrl+Shift+S is the named snapshot.
  - There are no other TipTap shortcuts, and none use Ctrl+Alt, so AltGr on European keyboards types normally.
- **D5. No typing shortcuts.**
  - Typing `# `, `> `, `- ` or `**x**` stays as plain text. It does not become a heading, quote, list or bold.
  - Formatting comes from the shortcuts in D4.
  - Why: a surprise while writing is worse than a missing shortcut, and plain characters are always safe in the file.
- **D6. Protected blocks.** **Confirm.**
  - A protected block shows its original text in a dashed box, with one general line of copy (`editor.raw` below).
  - The mockup's "A table…" wording is replaced, because a protected block is not always a table.
  - The block can be selected and deleted as a whole, like a picture, but not edited inside.
- **D7. Undo covers the open document since it was opened,** across every autosave.
  - Switching documents starts a fresh undo history.
  - Undo across the whole session (master §7.1) needs one editor kept alive per document. That is left for later.
- **D8. Snapshot timing.**
  - "Active editing" is the time between edits, with each gap counted as 60 seconds at most.
  - When it reaches 10 minutes, Pulp saves, takes an automatic snapshot and starts counting again.
  - A "when closed" snapshot is taken when the document is closed (switch, Back to Library, window close). It is taken only if the document was edited since its last snapshot.
- **D9. A save that keeps failing.** **Confirm.**
  - Pulp shows the warning, and tries again every 5 seconds and on every new edit.
  - If he closes the window while a save is failing, the window stays open with a warning.
  - A second close quits anyway. The warning has already said the text is not saved.
- **D10. History is thinned when a project opens** (spec §3.6). This is best effort: a thinning failure never stops the project opening.
- **D11. Not in 3b:**
  - the crash-recovery copy (master §16)
  - deleting snapshots
  - the side panel and comments
  - the focus highlight

## Global Constraints

- Every new `.rs`, `.ts` and `.tsx` file starts with `// SPDX-License-Identifier: MPL-2.0`.
- Every commit uses `git commit -s` and ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **`pulp-core` is not changed.** If a task seems to need a core change, stop and ask.
- **Nothing in the interface touches the disk.** Every save, snapshot and restore is a Tauri command.
- **Never lose work silently.**
  - The pending save is flushed before any of these:
    - a snapshot
    - a restore
    - a document switch
    - Back to Library
    - trashing the open document
    - closing the window
  - A failed save keeps the text in the editor, keeps it marked "not saved", and shows the warning.
  - If the serializer refuses (`UnsupportedContentError`), that counts as a failed save, and nothing is written.
- **Opening a document never writes it.** Only a real edit marks a document "not saved".
- **No conversion on the keystroke path.** `getJSON`, `normalizeDoc` and `serializeBody` run inside the debounced save, never on each keystroke (carry-over from PR #4).
- **Shortcuts are limited to:**
  - those in D4
  - Ctrl+E and Ctrl+Shift+S, through the command registry
  - Ctrl+Z, and Ctrl+Shift+Z or Ctrl+Y, for undo and redo
  - None of them uses Ctrl+Alt (master §18.4).
- **Accessibility:**
  - The editor has `role="textbox"`, `aria-multiline="true"` and `aria-label` set to the document title.
  - Save status is in a `role="status"` element. The save warning is in a `role="alert"` banner.
  - The mode switch is a real button group, with `aria-label="Mode (Ctrl+E)"` and `aria-pressed`.
  - Dialogs trap focus and close on Esc.
  - Targets are at least 36 px, and primary buttons at least 44 px.
- **Look** (from mockups 5 and 6, with the colours from Plan 3a):
  - **Write:**
    - ground `#F7F5F0`
    - top-bar text 13 px, `#5E5A53`
    - a centred 640 px column in Gelasio 20 px / 1.75, ink `#1F1D1A`
    - caret `#2F5D62`
    - no tree
  - **Revise:**
    - the 3a navigation, 280 px wide
    - a toolbar with the mode group and the buttons "Save a snapshot…" and "Snapshots" (min-height 40 px, border `#B9B3A7`, radius 8 px)
    - a 620 px column in Gelasio 18 px / 1.7, with the title at 30 px, weight 600
    - a footer with the word count on the left and the status on the right
  - **Protected block:**
    - dashed `#B9B3A7` border, background `#EFECE5`
    - the label in Inter 13 px, `#3D3A35`
    - the original text in a monospace font, with its whitespace kept
- **Exact copy.** New keys in `src/i18n/en.ts`:

  | Key | Text |
  |---|---|
  | `editor.saved` | Saved |
  | `editor.saving` | Saving… |
  | `editor.unsaved` | Not saved yet |
  | `editor.saveFailed` | Pulp couldn't save your latest changes. {reason} Your text is safe in Pulp while it stays open, and Pulp will keep trying. |
  | `editor.closeBlocked` | Your latest changes aren't saved yet. Close again to quit anyway, or wait for Pulp to save them. |
  | `editor.words` | {n} words |
  | `editor.word` | 1 word |
  | `editor.raw` | Pulp can't edit this part yet. It is kept exactly as it is, and you can edit it in another app. |
  | `editor.toRevise` | Revise (Ctrl+E) |
  | `editor.toWrite` | Write (Ctrl+E) |
  | `editor.mode` | Mode (Ctrl+E) |
  | `editor.write` | Write |
  | `editor.revise` | Revise |
  | `snapshot.save` | Save a snapshot… |
  | `snapshot.list` | Snapshots |
  | `snapshot.nameLabel` | Name this snapshot |
  | `snapshot.namePlaceholder` | For example: Before the big rewrite |
  | `snapshot.confirm` | Save snapshot |
  | `snapshot.saved` | Snapshot saved. |
  | `snapshot.empty` | No snapshots of this document yet. |
  | `snapshot.timer` | Automatic |
  | `snapshot.close` | When closed |
  | `snapshot.operation` | Before a change |
  | `snapshot.restore` | Restore |
  | `snapshot.restored` | Restored. The text from before restoring was kept as a snapshot. |

  - Cancel buttons reuse the existing `common.cancel` key.
  - `{reason}` is `friendlyMessage(error)` from 3a.
  - `{n}` is formatted with thousands separators, so 1284 becomes "1,284".

## Review Focus

1. **AltGr on a Portuguese keyboard.**
   - Windows reports AltGr as Ctrl+Alt. AltGr+2 (`@`) and AltGr+7 (`{`) must type their character, with no change of style.
   - Ctrl+Shift+S must open the snapshot dialog, not toggle strikethrough.
   - Pinned in Task 2 (`no shortcut fires on Ctrl+Alt`, `Ctrl+Shift+S is not taken by the editor`).
2. **A late save lands in the wrong place.**
   - A save still pending when he switches documents or restores a snapshot must not write the old text over the restored text.
   - It must not write into the other document either.
   - Pinned in Task 4 (`save targets the document it was edited in`) and Task 6 (`restore flushes first and the old text is not saved over it`).
3. **Opening a document without typing writes the file.**
   - Possible causes: `setContent` emitting an update, a trailing paragraph, or tidying of blank lines.
   - Pinned in Task 5 (`opening and closing without typing makes no save call`).
4. **An edit made while a save is in flight is lost**, and "Saved" is shown anyway.
   - Pinned in Task 4 (`edit during save stays not saved and is saved next`).
5. **A failed save followed by a switch or close throws the text away.**
   - Pinned in Task 4 (`failure keeps dirty and retries`) and Task 8 (`switch with a failing save keeps the editor`, `close with a failing save is blocked once`).

---

## File Structure

```
pulp/
├── package.json                               + TipTap packages (Task 2)
├── vitest.config.ts                           + setup file for editor and screen tests (Task 2)
├── src-tauri/
│   ├── capabilities/default.json              + core:window:allow-destroy (Task 8)
│   └── src/
│       ├── lib.rs                             + 4 handlers (Task 1)
│       └── project_cmds.rs                    save_document, snapshot commands, thinning on open (Task 1)
└── src/
    ├── app/core.ts                            + saveDocument, takeSnapshot, listSnapshots, restoreSnapshot (Task 1)
    ├── i18n/en.ts                             + editor.* and snapshot.* (Tasks 3–8)
    ├── theme.css                              + editor, protected block, Write/Revise layouts (Tasks 3, 5, 7)
    ├── test/setup-dom.ts                      jsdom stubs ProseMirror needs (Task 2)
    ├── editor/
    │   ├── extensions.ts / extensions.test.ts pulpExtensions(), SmallCaps, RawBlock (Tasks 2, 3)
    │   ├── RawBlockView.tsx                   protected block display (Task 3)
    │   ├── autosave.ts / autosave.test.ts     Autosaver (Task 4)
    │   ├── Editor.tsx / Editor.test.tsx       <Editor> (Task 5)
    │   ├── snapshotClock.ts / .test.ts        SnapshotClock (Task 6)
    │   ├── SnapshotDialogs.tsx / .test.tsx    name and list dialogs (Task 6)
    │   └── words.ts / words.test.ts           countWords (Task 7)
    └── screens/
        ├── Project.tsx / Project.test.tsx     editor wired in, modes, lifecycle (Tasks 5–8)
        └── Library.tsx                        passes fresh on a new project (Task 8)
```

---

### Task 1: Backend: save, snapshot, list and restore commands, and thinning on open

**Files:**
- Modify: `src-tauri/src/project_cmds.rs`, `src-tauri/src/lib.rs`, `src/app/core.ts`

**Interfaces:**
- Consumes:
  - `Project::save_body(&mut self, &Id, &str)`
  - `snapshot(HistoryTarget, SnapshotReason) -> Id`
  - `list_snapshots(&HistoryTarget) -> Vec<SnapshotInfo>`
  - `restore_snapshot(&HistoryTarget, &Id)`
  - `thin_history(DateTime<Utc>)`
  - from 3a: `run`, `with_project`, `test_state`
- Produces (Rust). Each command has a testable `*_with(state, …)`, as in 3a.
  - `save_document(project: String, id: Id, body: String) -> Result<(), AppError>`
  - `take_snapshot(project: String, id: Id, kind: SnapshotKind) -> Result<Id, AppError>`
    - `SnapshotKind` is `#[serde(tag = "kind", rename_all = "camelCase")] enum SnapshotKind { Timer, Close, Named { name: String } }`.
    - `Named` with a name that is blank after trimming gives `ErrorCode::Invalid`.
    - The interface never makes Operation snapshots.
  - `list_snapshots(project: String, id: Id) -> Result<Vec<SnapshotRow>, AppError>`
    - `SnapshotRow` is `#[serde(rename_all = "camelCase")] struct SnapshotRow { id: String, taken_at: String /* RFC 3339 */, reason: &'static str /* "timer" | "close" | "named" | "operation" */, name: Option<String> }`.
  - `restore_snapshot(project: String, id: Id, snapshot: Id) -> Result<(), AppError>`
  - In `open_project_with`, a newly opened session calls `thin_history(Utc::now())` and ignores any error (D10).
- Produces (TS, in `core.ts`):
  - `saveDocument(project, id, body): Promise<void>`
  - `takeSnapshot(project, id, kind: { kind: 'timer' } | { kind: 'close' } | { kind: 'named'; name: string }): Promise<string>`
  - `listSnapshots(project, id): Promise<SnapshotRow[]>`
  - `restoreSnapshot(project, id, snapshot): Promise<void>`
  - `type SnapshotRow = { id: string; takenAt: string; reason: 'timer' | 'close' | 'named' | 'operation'; name: string | null }`

- [ ] **Step 1: Write the failing Rust tests** in the `project_cmds.rs` tests module:
  - `save_document_writes_body_and_keeps_header`: save `"Hello\n"`. Then `read_document` returns body `"Hello\n"` and the same title.
  - `save_document_unknown_id_is_not_found`
  - `named_snapshot_lists_with_name`: take `Named { name: "Draft 1" }`. The list has one row, with `reason == "named"` and `name == Some("Draft 1")`.
  - `blank_snapshot_name_is_invalid`: `"   "` gives `ErrorCode::Invalid`, and no snapshot is listed.
  - `restore_puts_text_back_and_keeps_current_as_snapshot`: save A, take a snapshot, save B, then restore. The body is A, and the list has 2 rows. The newest one is `"timer"`.
  - `open_project_thins_old_history`:
    - Set up a project with two timer snapshots of one item, taken through `Project::snapshot`.
    - Backdate both to 40 days ago, in the same ISO week, by editing `takenAt` in their metadata files.
    - After `open_project_with`, one remains.
- [ ] **Step 2:** Run `cargo test -p pulp`. Expected: FAIL, because the functions don't exist yet.
- [ ] **Step 3: Implement** the four commands, the DTOs and the thinning call. Register the handlers in `lib.rs`, and add the TS wrappers and types to `core.ts`.
- [ ] **Step 4:** Run `cargo test --workspace && npm run typecheck`. Expected: pass.
- [ ] **Step 5: Commit:** `feat(app): save, snapshot and restore commands; thin history on open`

### Task 2: TipTap extensions that match `pulpSchema`

**Files:**
- Modify: `package.json`, `vitest.config.ts` (a setup file for tests under `src/editor` and `src/screens`)
- Create: `src/editor/extensions.ts`, `src/editor/extensions.test.ts`, `src/test/setup-dom.ts`

**Interfaces:**
- Consumes: `pulpSchema`, `MARK_ORDER` and `parseBody` from `src/markdown`
- Produces:
  - `pulpExtensions(): Extensions`: the full list, with marks in the order bold, italic, strike, underline, smallCaps, subscript, superscript
  - `SmallCaps`: a custom Mark named `smallCaps`
  - `RawBlock`: a custom Node named `rawBlock`
    - group block, atom, `selectable: true`, `draggable: false`
    - attr `markdown`: a string, default `''`
    - Task 3 adds its node view.
- Overrides needed to match `pulpSchema`:
  - `blockquote` content `paragraph+`
  - `heading` content `text*`, marks `_`, levels 1–6
  - `listItem` content `paragraph (paragraph | bulletList | orderedList)*`
  - `orderedList` attr `start` with default 1, and no `type` attr
  - Mark `excludes`:
    - `strike` excludes `subscript strike`
    - `subscript` excludes `superscript strike subscript`
    - `superscript` excludes `subscript superscript`
  - No attrs that `pulpSchema` lacks, such as `textAlign` or a list `type`.
- Shortcuts are exactly those in D4:
  - Heading: `Mod-1`…`Mod-6`. Paragraph: `Mod-0`.
  - Bold, Italic and Underline keep their defaults.
  - Every other default shortcut is removed:
    - Strike `Mod-Shift-s`
    - Heading and Paragraph `Mod-Alt-*`
    - list and blockquote `Mod-Shift-7/8/b`
    - subscript and superscript `Mod-,` and `Mod-.`
  - The list extension keeps its Enter, Tab and Shift-Tab item handling.
- No extension adds input rules or paste rules (D5), and the editor is created with `enableInputRules: false, enablePasteRules: false`.

- [ ] **Step 1: Install** the packages (Tech Stack), pinned exactly. Run `npm ls prosemirror-model`, then record in the PR description which copies exist, and that only JSON passes between them.
- [ ] **Step 2: Write the failing tests:**
  - `schema matches pulpSchema`: build `getSchema(pulpExtensions())` and compare every node and mark with `pulpSchema`:
    - the sets of node and mark names are equal
    - for each node: `spec.content`, `spec.group`, `spec.marks`, `isAtom`, `isInline`, and the attr names with their defaults
    - for each mark: the attr names, and its `excludes`, compared as sets of names
    - the mark ranks follow `MARK_ORDER`
  - `JSON round trip`: for every fixture in `src/markdown/fixtures/`, `Node.fromJSON(tiptapSchema, parseBody(md)).toJSON()` deep-equals `parseBody(md)`.
  - `no shortcut fires on Ctrl+Alt`: in a mounted editor (a `@tiptap/core` `Editor` on a jsdom element), dispatch keydown `{ key: '2', ctrlKey: true, altKey: true }` and `{ key: '7', ctrlKey: true, altKey: true }`. The document is unchanged, and neither event is `defaultPrevented`.
  - `Ctrl+Shift+S is not taken by the editor`: the keydown is not `defaultPrevented`, and no mark is added.
  - `Ctrl+2 makes a Heading level 2; Ctrl+0 makes Body`
  - `typing "# " stays text`: type `#`, then feed `' '` through `view.someProp('handleTextInput', f => f(view, from, to, ' '))`. The first node stays a paragraph.
- [ ] **Step 3:** Run `npm test -- src/editor`. Expected: FAIL.
- [ ] **Step 4: Implement** `extensions.ts` with `.extend({...})` and `.configure({...})` overrides. In `setup-dom.ts`, stub the browser features ProseMirror needs in jsdom, each returning empty values:
  - `Range.prototype.getClientRects`
  - `getBoundingClientRect`
  - `document.elementFromPoint`
- [ ] **Step 5:** Run `npm run typecheck && npm test`. Expected: pass.
- [ ] **Step 6: Commit:** `feat(editor): TipTap extensions matching pulpSchema`

### Task 3: Protected blocks are shown and kept byte for byte

**Files:**
- Create: `src/editor/RawBlockView.tsx`
- Modify:
  - `src/editor/extensions.ts` (`RawBlock.addNodeView` returns `ReactNodeViewRenderer(RawBlockView)`)
  - `src/theme.css`
  - `src/i18n/en.ts`
- Test: `src/editor/extensions.test.ts`

**Interfaces:**
- Produces: `<RawBlockView>`, a `NodeViewWrapper` with `contentEditable={false}`. It shows `t('editor.raw')`, and the `markdown` attribute as text inside a `<pre>`, never as HTML.

- [ ] **Step 1: Write the failing tests:**
  - `raw block shows its text and the notice`: a body with a table renders the table's source characters inside `<pre>`, together with the exact `editor.raw` text.
  - `raw block survives an edit elsewhere`:
    - Load the foreign-block fixtures and insert text in the first paragraph.
    - Run `serializeBody(normalizeDoc(editor.getJSON()))`.
    - Every raw block's `markdown` appears unchanged in the output.
  - `raw block text is not editable`: putting the cursor inside the `<pre>` and typing leaves the node's `markdown` unchanged.
  - `raw block HTML is shown literally`: a raw block containing `<script>x</script>` renders those characters as text.
- [ ] **Step 2:** Run `npm test -- src/editor`. Expected: FAIL.
- [ ] **Step 3: Implement** the node view and its styles (see Look in Global Constraints).
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5: Commit:** `feat(editor): protected blocks shown read-only and kept exactly`

### Task 4: Autosave

**Files:**
- Create: `src/editor/autosave.ts`, `src/editor/autosave.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type SaveState = 'saved' | 'unsaved' | 'saving' | 'failed';
  class Autosaver {
    constructor(opts: {
      save: (body: string) => Promise<void>; // bound to one project + document id at construction
      serialize: () => string;                // throws UnsupportedContentError when it can't
      onState: (s: SaveState, error?: unknown) => void;
      delayMs?: number;                       // default 2000
      retryMs?: number;                       // default 5000
    });
    edited(): void;            // marks unsaved, restarts the debounce
    flush(): Promise<boolean>; // saves now if unsaved or failed; true when everything is saved
    get dirty(): boolean;
    dispose(): void;           // cancels timers; never saves
  }
  ```
- There is one `Autosaver` per open document. Its document id is fixed when it is made, so a late save can never reach another document.
- An edit counter guards "Saved":
  - A save that finishes reports `saved` only if no edit came in after it started.
  - Otherwise the state stays `unsaved`, and another save is scheduled.
- At most one save is in flight at a time. `flush()` waits for it, then saves again if needed.

- [ ] **Step 1: Write the failing tests** (Vitest fake timers):
  - `saves 2 s after the last edit, once`: edits at 0, 1000 and 1500 ms give one `save`, at 3500 ms.
  - `serialize runs only when saving`: `serialize` is not called on `edited()`.
  - `save targets the document it was edited in`: two Autosavers with different `save` spies. Edit A, then `flush()` A and dispose it. B's spy is never called with A's text.
  - `edit during save stays not saved and is saved next`:
    - `save` resolves after 500 ms, and an edit arrives 200 ms into it.
    - After the first save the state is `unsaved`, and a second save follows with the new text.
  - `failure keeps dirty and retries`:
    - `save` rejects once with `{ code: 'Locked' }`.
    - `onState('failed', err)` fires, and `dirty` stays true.
    - The next try, at +5000 ms, succeeds and gives `saved`.
  - `serializer refusal is a failure and nothing is written`: `serialize` throws `UnsupportedContentError`. `save` is not called, and the state is `failed`.
  - `flush saves immediately and resolves true; resolves false while failing`
  - `dispose never saves`
- [ ] **Step 2:** Run `npm test -- autosave`. Expected: FAIL.
- [ ] **Step 3: Implement** `Autosaver`.
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5: Commit:** `feat(editor): debounced autosave with retry and flush`

### Task 5: The editor component, wired into the project screen

**Files:**
- Create: `src/editor/Editor.tsx`, `src/editor/Editor.test.tsx`
- Modify:
  - `src/screens/Project.tsx` (replace the placeholder pane)
  - `src/screens/Project.test.tsx`
  - `src/theme.css`

**Interfaces:**
- Consumes: `pulpExtensions`, `Autosaver`, `parseBody`, `normalizeDoc`, `serializeBody`, `saveDocument`, `readDocument`
- Produces:
  ```ts
  type EditorHandle = { flush(): Promise<boolean>; focus(): void; dirty(): boolean };
  <Editor
    project={string} id={string} doc={DocumentView}
    onState={(s: SaveState, error?: unknown) => void}
    onEdited={() => void}                    // for the snapshot clock (Task 6)
    onWords={(n: number) => void}            // for the word count (Task 7)
    onReady={(e: TiptapEditor) => void}      // optional; tests drive the editor through it
    ref={Ref<EditorHandle>} />
  ```
- `Project.tsx` renders `<Editor key={openId} …>`, so each document gets its own editor and its own undo history (D7).
  - Before `open(id)` replaces the document, it calls `editorRef.current.flush()`.
- Loading uses `useEditor({ extensions: pulpExtensions(), content: parseBody(doc.body), enableInputRules: false, enablePasteRules: false })`. The initial content emits no update, so the document does not start out "not saved".
- Only an `onUpdate` with `transaction.docChanged` calls `autosaver.edited()`.
- `serialize` is `serializeBody(normalizeDoc(editor.getJSON()))`.
- The title `<h1>` shows `doc.title` (D1).
- The editor element gets the attributes listed under Accessibility in Global Constraints.

- [ ] **Step 1: Write the failing tests:**
  - `shows the body as editable text`: Chapter 1's body paragraphs are inside `role="textbox"`.
  - `opening and closing without typing makes no save call`: open Chapter 1, switch to Chapter 2 and back, then unmount. `mockIPC` records no `save_document`.
  - `typing saves after 2 s with the canonical body`:
    - Through `onReady`, run `editor.commands.insertContent('Hi')` at the end, then advance 2000 ms.
    - `save_document` is called once, with `serializeBody(normalizeDoc(json))`.
  - `switching documents flushes first`: edit, then open Chapter 2 straight away. Chapter 1's `save_document` resolves before Chapter 2's `read_document` is called.
  - `body markup is never HTML`: a body `<b>x</b>` shows those characters literally. The converter escapes them.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npm run typecheck && npm test`. Expected: pass. Update the 3a `Project.test.tsx` expectations that asserted the placeholder text.
- [ ] **Step 5: Commit:** `feat(editor): editor opens and autosaves documents`

### Task 6: Snapshots: automatic, when closed, named, list and restore

**Files:**
- Create:
  - `src/editor/snapshotClock.ts`, `src/editor/snapshotClock.test.ts`
  - `src/editor/SnapshotDialogs.tsx`, `src/editor/SnapshotDialogs.test.tsx`
- Modify: `src/screens/Project.tsx`, `src/screens/Project.test.tsx`, `src/i18n/en.ts`

**Interfaces:**
- Produces:
  ```ts
  class SnapshotClock {           // D8; time from an injected now(): number (ms)
    constructor(opts: { onDue: () => void; now?: () => number; activeMs?: number /* 600_000 */; gapCapMs?: number /* 60_000 */ });
    edited(): void;               // adds min(now - lastEdit, gapCap) to active time; fires onDue at activeMs and resets
    get editedSinceSnapshot(): boolean;
    snapshotTaken(): void;        // clears editedSinceSnapshot
  }
  <NameSnapshotDialog onSave={(name: string) => void} onCancel />   // Save is disabled while the name is blank
  <SnapshotList rows={SnapshotRow[]} onRestore={(id: string) => void} onClose />
  ```
- Each list row shows `formatWhen(takenAt)`, and either its name or `snapshot.timer`, `snapshot.close` or `snapshot.operation`.
  - Rows are newest first, as the core returns them.
- Commands registered in `Project.tsx`:
  - `snapshot.save`, Ctrl+Shift+S: flush, then open the name dialog. Saving calls `takeSnapshot({kind:'named', name})`, then shows `snapshot.saved`.
  - `snapshot.list`: flush, call `listSnapshots`, then open the list.
- **Automatic:** `onDue` runs `flush()`, then `takeSnapshot({kind:'timer'})`, then `snapshotTaken()`.
  - If `flush()` returns false, the snapshot is skipped. The save warning is already showing.
- **When closed:** on a document switch and on Back to Library, after `flush()`, call `takeSnapshot({kind:'close'})` if `editedSinceSnapshot`. Window close is in Task 8.
- **Restore**, in this order:
  1. `flush()`
  2. `restoreSnapshot`
  3. `readDocument`
  4. remount the editor with the restored body, using a new `key` revision
  5. show `snapshot.restored`

- [ ] **Step 1: Write the failing tests:**
  - `clock fires after 10 min of active editing`: 20 edits, 30 s apart, fire `onDue` once.
  - `long pauses count at most 60 s`: 9 edits, 1 hour apart, do not fire it.
  - `named snapshot: Ctrl+Shift+S opens the dialog; blank is refused; Enter saves with the trimmed name`
  - `snapshot list shows names and kinds, newest first`
  - `restore flushes first and the old text is not saved over it`:
    - Edit, open the list, then Restore.
    - The IPC calls come in the order `save_document`, `restore_snapshot`, `read_document`.
    - No `save_document` with the pre-restore text comes after them.
  - `close snapshot on switch only after edits`: switching with no edits makes no `take_snapshot`. Switching after an edit makes one, `{kind:'close'}`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npm run typecheck && npm test`. Expected: pass.
- [ ] **Step 5: Commit:** `feat(editor): automatic, close and named snapshots with restore`

### Task 7: Write and Revise modes, word count and save status

**Files:**
- Create: `src/editor/words.ts`, `src/editor/words.test.ts`
- Modify: `src/screens/Project.tsx`, `src/screens/Project.test.tsx`, `src/theme.css`, `src/i18n/en.ts`

**Interfaces:**
- Produces:
  - `countWords(doc: PulpDoc): number`
    - It counts the `isWordLike` segments that `Intl.Segmenter('en', { granularity: 'word' })` finds in text nodes.
    - Raw blocks are not counted.
    - The editor calls it at most once every 500 ms, on a debounce, never on each keystroke.
  - `mode: 'write' | 'revise'` in Project state. It defaults to `'revise'` when a project opens. The command `editor.toggleMode` switches it, with Ctrl+E.
- **Write** layout (mockup 5):
  - no navigation, toolbar or footer
  - the top bar reads `{title} · {n words} · {status}`, with the link-button `editor.toRevise`
- **Revise** layout (mockup 6): the 3a navigation, the toolbar (mode group, `snapshot.save`, `snapshot.list`), the editor, and the footer (word count left, `role="status"` right).
- Status text:

  | State | Status shows | Also |
  |---|---|---|
  | `saved` | `editor.saved` | clears the warning banner |
  | `saving` | `editor.saving` | |
  | `unsaved` | `editor.unsaved` | |
  | `failed` | `editor.unsaved` | shows the `editor.saveFailed` banner (`role="alert"`) |

- [ ] **Step 1: Write the failing tests:**
  - `countWords`:
    - `"Olá, mundo! Isto é o Pulp."` gives 6
    - `"don't stop"` gives 2
    - an empty document gives 0
    - a raw block's text is not counted
  - Word count copy: 1284 gives `1,284 words`, and 1 gives `1 word`.
  - `Ctrl+E switches mode and keeps the cursor and text`: the text and the selection are unchanged after the switch.
  - `Write hides the tree; Revise shows it`
  - `save failure shows the banner and Not saved yet; success clears it`:
    - `save_document` rejects once with `Locked`.
    - The banner shows `editor.saveFailed`, with `error.Locked` as the reason.
    - It clears after the retry succeeds.
  - `mode buttons expose aria-pressed`
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** to match mockups 5 and 6, with D2 (no dimming) and D3 (no full screen).
- [ ] **Step 4:** Run `npm run typecheck && npm test`. Expected: pass.
- [ ] **Step 5: Commit:** `feat(editor): Write and Revise modes with word count and save status`

### Task 8: Lifecycle: new-project cursor, Back, trash, window close, and a check on Windows

**Files:**
- Modify:
  - `src/screens/Project.tsx`, `src/screens/Project.test.tsx`
  - `src/screens/Library.tsx`
  - `src-tauri/capabilities/default.json`
  - `src/i18n/en.ts`

**Interfaces:**
- Consumes: `getCurrentWindow().onCloseRequested` from `@tauri-apps/api/window`, `EditorHandle` and `SnapshotClock`
- Produces: a `fresh?: boolean` prop on `<Project>`. `Library.tsx` sets it for a project just made with `createProject`.

**Behaviour:**
- **New project** (`fresh`): the editor for `firstDocument` is focused, with the cursor at the end (master §18.3).
  - An existing project opens with Chapter 1 shown but not focused, as in 3a.
- **Back to Library** (`nav.library`): flush, take the "when closed" snapshot if edited, then call `closeProject`.
  - If `flush()` returns false, stay on the screen with the warning.
- **Trashing the open document:** flush first, then trash, then clear the pane.
  - A failed flush stops the trash, and the warning stays.
- **Switching documents with a failing save:** stay on the current document.
  - The warning stays, and the tree selection goes back to the open document.
- **Closing the window:** `onCloseRequested` calls `preventDefault()`, flushes, takes the "when closed" snapshot if edited, then calls `getCurrentWindow().destroy()`.
  - If the flush returns false, and this is the first close since the failure, show `editor.closeBlocked` and stay open.
  - A second close quits (D9).
  - Add `core:window:allow-destroy` to the capability file.

- [ ] **Step 1: Write the failing tests** (mock `@tauri-apps/api/window` with `vi.mock`):
  - `new project focuses the editor`: `document.activeElement` is inside the editor's `role="textbox"`.
  - `existing project does not steal focus`
  - `switch with a failing save keeps the editor`: `save_document` rejects. Clicking Chapter 2 leaves Chapter 1 open with its edited text, and Chapter 2 gets no `read_document`.
  - `back flushes, snapshots, then closes`: the IPC calls come in the order `save_document`, `take_snapshot {kind:'close'}`, `close_project`.
  - `close with a failing save is blocked once`: the first close request shows `editor.closeBlocked`, and `destroy` is not called. The second close calls `destroy`.
  - `close after a good save destroys the window after the snapshot`
  - `capability allows destroy`: the test reads `src-tauri/capabilities/default.json`, which contains `core:window:allow-destroy`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.**
  - Run `npm run typecheck && npm test && cargo test --workspace`. Expected: all pass.
  - Push the branch, and check that CI is green on Windows, macOS and Linux. The workflow already runs `npm test` and `cargo test` on all three.
  - Then run `npm run tauri dev` on Windows and walk through the "Done when" items 3b covers:
    1. Create a project. It opens on Chapter 1 with the cursor blinking. Type a paragraph.
    2. Wait 2 s. "Saved" shows, and the `.md` file in Explorer has the text.
    3. Make a word bold and a line a heading with Ctrl+2, then type `@` and `{` with AltGr. Nothing unexpected happens.
    4. Press Ctrl+E to go to Write and back. The text and the cursor are kept.
    5. Save a named snapshot, change the text, open Snapshots and Restore.
       - The old text is back.
       - The list has an "Automatic" entry from before the restore.
    6. Open a file containing a table, copied from `src/markdown/fixtures/`.
       - The table shows in the dashed box.
       - After editing a paragraph, the table's bytes in the file are unchanged.
    7. Type, then end Pulp from Task Manager within 1 s. Reopen it.
       - The file opens and is intact.
       - At most the last ~2 s of typing are missing.
    8. Close the window normally straight after typing, then reopen it.
       - Nothing is lost.
       - Snapshots shows "When closed".
  - Record the result in the ledger.
- [ ] **Step 5: Commit:** `feat(editor): focus on new projects and save before every close`

---

## Handoff to Milestone 1b

- **Undo across the whole session (D7)** needs an editor kept alive per document. Revisit it when the side panel and tabs arrive.
- **Not built yet:**
  - the crash-recovery copy (master §16)
  - deleting snapshots
  - the focus highlight (D2)
  - the full-screen setting (D3)
- **Typing shortcuts (D5)** can come back as an option once Settings exist.
