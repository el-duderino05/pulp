# Restyle the existing screens to DESIGN.md: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every screen that exists today (Setup, Locate Library, Library, Library trash, Project, Project trash, dialogs and menus) looks and behaves as `DESIGN.md` describes, in Light, Sepia and Dark, before Milestone 1b adds new screens.

**Architecture:** A restyle, not new features. The design lives in CSS tokens (`src/theme.css`) and a small set of shared classes and components. A theme module picks Light or Dark from the system. Tests check what can be checked automatically: colour contrast computed from the CSS itself, the theme choice, and a shared "design rules" check run on every screen (at most one main button, errors with an icon, destructive buttons outlined with an icon). The final look is checked by eye by Gonçalo in the running app.

**Tech Stack:** React 19, TypeScript, Vitest + Testing Library (jsdom), plain CSS. New packages: `@fontsource/atkinson-hyperlegible` 5.3.1 (OFL-1.1), `@phosphor-icons/react` 2.1.10 (MIT). Removed: `@fontsource/inter`.

**Spec:** `DESIGN.md` (appearance and layout), `docs/specs/pulp-master-design.md` §18 (behaviour). Read both.

## Global Constraints

- `CLAUDE.md` rules apply: tests first and watched failing, `git commit -s`, never weaken a test, plain-language reports to Gonçalo.
- Token values are copied exactly from `DESIGN.md` §2.2 and §2.3. Never adjust a DESIGN.md colour to make a test pass: stop and report instead.
- Fonts: Atkinson Hyperlegible for the interface; Gelasio for screen titles and writing. Interface 14 px (labels 13, minimum 12). Writing 18 px, line height 1.6, column about 66 characters (`max-width: 66ch`). Titles Gelasio 600 at 28 (screen), 22 (section), 17 (card).
- Corners: 3 px buttons, inputs, cards; 2 px the sheet; 4 px dialogs; pill shape only for tags.
- Spacing only from the 4 px grid: 4, 8, 12, 16, 24, 32, 48.
- Touch targets: at least 36 px, 44 px under `@media (pointer: coarse)`.
- Icons: Phosphor, weight `light`, 18 px in the interface, always `aria-hidden` next to a visible or screen-reader label.
- Movement: 120–200 ms, ease-out, opacity and translate only. `prefers-reduced-motion: reduce` turns every transition and animation off.
- No border lines between areas where a change of shade does the job; hairlines only inside lists and tables.
- Every new interface string goes in `src/i18n/en.ts`.
- Out of scope: the formatting bar over selected text, the side panel, Comment / Flag / Rewrite / Shelf tools, a Settings screen, project colours and per-project word counts on the Library books, phone layout (DESIGN.md §6.4, needed with Android in Milestone 5). Each arrives with the feature that needs it.

## Review Focus

1. **A dialog opened over a screen** (confirm delete over Project trash): the page underneath still shows its own main button. The rule "one wax-red button" is per layer: the dialog may have one, and the covered page keeps its own. Task 3's rules check counts within the topmost layer only.
2. **The system switches between light and dark while Pulp is open** (Windows night mode at sunset): the theme follows at once, with no reload. Task 2 tests it.
3. **No system preference at all** (some Linux desktops, jsdom): Light, never a crash because `matchMedia` is missing. Task 2 tests it.
4. **Accented and other-alphabet titles** ("Capítulo 1 — A Chegada", Polish, Vietnamese) in the tree, titles and writing: no fallback-font holes. Task 1 imports every Fontsource subset (latin, latin-ext, and vietnamese for Gelasio), and Task 9's walkthrough includes such a title.
5. **Keyboard-only use after the restyle:** every restyled control keeps a visible teal focus ring on every theme, including icon-only buttons in the slim bar. Task 3 keeps one global `:focus-visible` rule and Task 7's tests reach the icon buttons by their labels.

---

## File structure

| File | Responsibility |
|---|---|
| `src/theme.css` | Tokens for Light, Sepia, Dark and high contrast; grain; motion; shared classes; per-screen layout |
| `src/app/theme.ts` (new) | Decide and apply the theme; follow system changes |
| `src/app/theme.test.ts` (new) | Theme choice tests |
| `src/app/contrast.test.ts` (new) | Reads `theme.css`, checks every colour pair |
| `src/test/designRules.ts` (new) | `expectDesignRules(root)`: the automatic part of DESIGN.md §9 |
| `src/components/Icons.tsx` | Same exported names, now Phosphor light icons |
| `src/components/*.tsx`, `src/screens/*.tsx`, `src/editor/SnapshotDialogs.tsx` | Class names and markup for the new look |
| `THIRD-PARTY-NOTICES.md` (new) | Licences of bundled fonts and icons |
| `DESIGN.md` | High-contrast values added to §2.2 (Task 2) |

---

### Task 1: Fonts and icons

**Files:**
- Modify: `package.json`, `package-lock.json`, `src/main.tsx`, `src/components/Icons.tsx`
- Create: `THIRD-PARTY-NOTICES.md`, `src/components/Icons.test.tsx`

**Interfaces:**
- Produces: `Icons.tsx` keeps its current exports (`FolderIcon`, `DocumentIcon`, `LockIcon`, `TrashIcon`, `PlusIcon`) with props `{ size?: number; color?: string }`, default `size` 18, and adds `WarningIcon`, `InfoIcon`, `CloudIcon`, `CameraIcon` (save snapshot), `ClockIcon` (snapshots list), `SidebarIcon` (tree drawer), `ListIcon`, `BooksIcon`, `XIcon`. Each renders a Phosphor icon with `weight="light"` and `aria-hidden="true"`.

- [ ] **Step 1: Write the failing test** `src/components/Icons.test.tsx`:
  - `renders every icon as a light-weight hidden svg at 18 px`: for each exported icon, render it; the `svg` has `aria-hidden="true"`, `width="18"`, and differs from the old hand-drawn markup (the old ones use `viewBox="0 0 16 16"`; Phosphor uses `0 0 256 256`).
  - `size prop overrides the default`: `<TrashIcon size={24} />` gives `width="24"`.
- [ ] **Step 2:** `npx vitest run src/components/Icons.test.tsx` — FAIL (`viewBox` is `0 0 16 16`, new icons missing).
- [ ] **Step 3:** `npm install @fontsource/atkinson-hyperlegible@5.3.1 @phosphor-icons/react@2.1.10 --save-exact && npm uninstall @fontsource/inter`. Rewrite `Icons.tsx` over Phosphor (`Folder`, `FileText`, `Lock`, `Trash`, `Plus`, `WarningCircle`, `Info`, `Cloud`, `Camera`, `ClockCounterClockwise`, `SidebarSimple`, `ListBullets`, `Books`, `X`), each with `weight="light"`, `aria-hidden`. In `src/main.tsx` replace the Inter imports with `@fontsource/atkinson-hyperlegible/400.css`, `400-italic.css`, `700.css`, and Gelasio `400.css`, `400-italic.css`, `600.css`, `700.css` (700 stays for bold inside writing). These index files include every subset with `unicode-range`, so accented Latin and Vietnamese work offline.
- [ ] **Step 4:** Write `THIRD-PARTY-NOTICES.md`: Atkinson Hyperlegible (Braille Institute, SIL OFL 1.1), Gelasio (Eben Sorkin, SIL OFL 1.1), Phosphor Icons (MIT), each with its source URL and the full licence text copied from the package's `LICENSE` file in `node_modules`.
- [ ] **Step 5:** `npx vitest run && npm run typecheck` — all PASS.
- [ ] **Step 6: Commit** `feat(ui): Atkinson Hyperlegible, Gelasio 600 and Phosphor light icons`.

### Task 2: Tokens, themes, grain and motion

**Files:**
- Modify: `src/theme.css` (token block and base rules only), `src/main.tsx`, `DESIGN.md` §2.2
- Create: `src/app/theme.ts`, `src/app/theme.test.ts`, `src/app/contrast.test.ts`

**Interfaces:**
- Produces:
  - `type Theme = 'light' | 'sepia' | 'dark'`
  - `chooseTheme(saved: Theme | null, systemDark: boolean | null): Theme` — saved wins; otherwise dark when the system says dark; otherwise light.
  - `startTheme(root?: HTMLElement): () => void` — sets `data-theme` on `<html>` from `chooseTheme(null, …)`, listens for `prefers-color-scheme` changes and updates it; returns the unsubscribe. With no `window.matchMedia` it sets `light` and returns a no-op. (`saved` stays `null` until the Settings screen, 1b Plan 4.)
  - CSS tokens on `:root, [data-theme="light"]`, `[data-theme="sepia"]`, `[data-theme="dark"]`, exactly DESIGN.md §2.2: `--desk --panel --sheet --ink --muted --hairline --teal --teal-tint --wax --on-wax --ochre --ochre-tint --flag --flag-tint`, and pigments `--pig-ochre --pig-rust --pig-rose --pig-sage --pig-moss --pig-slate --pig-plum --pig-umber` (§2.3; Sepia uses Light values). Fonts `--font-ui: "Atkinson Hyperlegible", system-ui, sans-serif; --font-doc: "Gelasio", Georgia, serif`.
  - High contrast: `@media (prefers-contrast: more)` overrides per theme (and the same block under `[data-contrast="more"]` for the later Settings toggle), with these values, which reach 7:1 on every text pair:

    | Token | Light | Sepia | Dark |
    |---|---|---|---|
    | `--sheet` | `#FFFFFF` | `#FBF4E4` | `#1A1816` |
    | `--desk` / `--panel` | unchanged | unchanged | `#121010` / `#161412` |
    | `--ink` | `#000000` | `#000000` | `#FFFFFF` |
    | `--muted` | `#3A352E` | `#3A2F22` | `#D8D0C4` |
    | `--teal` | `#1C3E42` | `#1B3B3E` | `#A9D4D2` |
    | `--wax` / `--on-wax` | unchanged / `#FFFFFF` | unchanged / `#FFFFFF` | `#7A2620` / `#FFFFFF` |
    | `--ochre` / `--ochre-tint` | `#4F3406` / unchanged | `#4A3107` / unchanged | `#F0C77A` / `#2E2618` |
    | `--flag` | `#8A1A14` | `#701410` | `#FFADA5` |

  - Old tokens removed: `--ground --card --border --input-border --accent --accent-tint --danger --notice-bg --notice-text --badge-bg --badge-text`. Every use in `theme.css` is moved to the new ones (`--ground`→`--desk`, `--card`→`--sheet`, `--border`/`--input-border`→`--hairline`, `--accent`→`--teal`, `--accent-tint`→`--teal-tint`, `--danger`→`--ochre` for errors). Hard-coded colours in `theme.css` (`#fff`, `#ece8e0`, `#c9a49e`, `#8fa7c0`, `#3d3a35`, `#2F5D62`, the scrim and shadow) become tokens or `rgb(from var(--ink) r g b / …)` mixes.
  - Grain: one SVG `feTurbulence` noise as a data URI in `--grain`, used as `background-image` on `.desk`, `.panel` and (fainter, via a second `--grain-sheet` at lower opacity) `.sheet`; removed under `prefers-contrast: more`, `[data-contrast="more"]` and `[data-grain="off"]`.
  - Motion: `--ease: cubic-bezier(0.2, 0, 0, 1)`, `--fast: 120ms`, `--slow: 200ms`; `@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition: none !important; animation: none !important; } }`.

- [ ] **Step 1: Write the failing tests.**
  - `theme.test.ts`: `chooseTheme(null, null)` is `light`; `chooseTheme(null, true)` is `dark`; `chooseTheme(null, false)` is `light`; `chooseTheme('sepia', true)` is `sepia`. `startTheme` with a fake `matchMedia` reporting dark sets `data-theme="dark"`, and firing its `change` listener with `matches: false` sets `light`. `startTheme` with `matchMedia` undefined sets `light` without throwing.
  - `contrast.test.ts` (node environment): reads `src/theme.css` with `fs`, extracts each theme block's tokens, and computes WCAG contrast (relative-luminance formula). Asserts, for light, sepia and dark: `--ink`, `--muted` and `--teal` on `--desk`, `--panel` and `--sheet` ≥ 4.5; `--ink` and `--teal` on `--teal-tint` ≥ 4.5; `--on-wax` on `--wax` ≥ 4.5; `--ochre` on `--ochre-tint` and on `--sheet` ≥ 4.5; `--flag` on `--sheet` ≥ 4.5; `--ink` on `--flag-tint` ≥ 4.5; each pigment on `--panel` ≥ 3. The same pairs in every high-contrast block ≥ 7. Also asserts that none of the removed token names appears anywhere in `theme.css`, and that every token value in the light, sepia and dark blocks equals the DESIGN.md §2.2 table (parsed from `DESIGN.md`), so the two files can't drift apart.
- [ ] **Step 2:** `npx vitest run src/app/theme.test.ts src/app/contrast.test.ts` — FAIL (no module, no new tokens).
- [ ] **Step 3:** Implement `theme.ts`, the token blocks, grain and motion rules; call `startTheme()` in `src/main.tsx` before rendering. Add the high-contrast table above to DESIGN.md §2.2 under a "High contrast" heading.
- [ ] **Step 4:** `npx vitest run && npm run typecheck` — all PASS.
- [ ] **Step 5: Commit** `feat(ui): DESIGN.md colour tokens, three themes, high contrast, grain and calm motion`.

### Task 3: Shared pieces and the design-rules check

**Files:**
- Create: `src/test/designRules.ts`, `src/test/designRules.test.tsx`, `src/components/ConfirmDialog.test.tsx`
- Modify: `src/theme.css` (shared classes), `src/components/ConfirmDialog.tsx`, `ErrorBanner.tsx`, `Notice.tsx`, `ContextMenu.tsx`, `MoveDialog.tsx`, `src/editor/SnapshotDialogs.tsx`, and their tests

**Interfaces:**
- Produces the shared class vocabulary used by every later task:
  - `.btn` plain button (sheet fill, hairline outline, 3 px, 36 px high, 14 px Atkinson);
  - `.btn-main` the one wax-red button (`--wax` fill, `--on-wax` text, no outline);
  - `.btn-destructive` outlined plain button that always contains `<TrashIcon />` (never red);
  - `.btn-icon` square icon-only button, 36 px, with `aria-label`;
  - `.banner-error` (ochre outline 1 px, `--ochre-tint` fill, `--ochre` text, `<WarningIcon />` first) and `.banner-info` (panel fill, `<InfoIcon />` first);
  - `.desk`, `.panel`, `.sheet` surfaces (Task 2 grain applies); `.dialog` (sheet, 4 px, soft shadow `0 8px 24px rgb(from var(--ink) r g b / 16%)`); `.menu` (sheet, 3 px, same shadow, rows 36 px, hover and focus `--teal-tint`);
  - `.tag` the only pill shape.
- `expectDesignRules(root: HTMLElement): void` — finds the topmost layer (the last `[role="dialog"][aria-modal="true"]` in `root`, else `root`) and asserts: at most one `.btn-main`; every `.btn-destructive` contains an `svg`; every `.banner-error` contains an `svg`; no element has a removed class (`btn-primary`, `btn-danger`, `btn-danger-outline`, `btn-white`, `error-banner`, `error`); every `button` has an accessible name (text or `aria-label`).
- `ConfirmDialog` prop `danger` now renders the confirm as `.btn btn-destructive` with `<TrashIcon />`; otherwise `.btn btn-main`.

- [ ] **Step 1: Write the failing tests.**
  - `designRules.test.tsx`: the check passes on a fixture with one `.btn-main`; throws on two; throws on a `.btn-destructive` without an icon; counts only inside the open dialog when one is present (a page with one `.btn-main` plus a dialog with one `.btn-main` passes).
  - `ErrorBanner.test.tsx` (extend): renders `.banner-error` with an `svg` before the text and `role="alert"` on the text; passes `expectDesignRules`.
  - `ConfirmDialog.test.tsx`: with `danger` the confirm button has class `btn-destructive` and contains an `svg`; without it, `btn-main`; both pass `expectDesignRules`.
  - `SnapshotDialogs.test.tsx` (extend): each dialog passes `expectDesignRules`.
- [ ] **Step 2:** `npx vitest run src/test src/components src/editor/SnapshotDialogs.test.tsx` — FAIL.
- [ ] **Step 3:** Implement `designRules.ts`, the shared classes in `theme.css`, and the component markup. `Notice.tsx` uses `.banner-info` with `<InfoIcon />`; its dismiss uses `.btn-icon` with `<XIcon />`.
- [ ] **Step 4:** `npx vitest run && npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat(ui): shared buttons, banners, dialogs and menus, with a design-rules check`.

### Task 4: Setup and Locate Library

**Files:** Modify `src/screens/Setup.tsx`, `LocateLibrary.tsx`, `src/theme.css`; tests `Setup.test.tsx`, `LocateLibrary.test.tsx`

- [ ] **Step 1: Write the failing tests:** each screen's existing render tests also call `expectDesignRules(container)`; the page root has class `desk`; the form sits in a `.sheet`; the wordmark "Pulp" is present with class `wordmark`; the main action (Setup: create, Locate: choose) is the only `.btn-main`.
- [ ] **Step 2:** Run both test files — FAIL.
- [ ] **Step 3:** Restyle: centred `.sheet` (max-width 560 px, padding 48, gap 24) on `.desk`; `.wordmark` = Gelasio 600, 28 px, `--teal`; inputs 3 px corners, hairline outline, teal focus ring; help text 13 px `--muted`.
- [ ] **Step 4:** `npx vitest run && npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat(ui): restyle first launch and Locate Library`.

### Task 5: Library as books, with a list switch

**Files:** Modify `src/screens/Library.tsx`, `src/theme.css`, `src/i18n/en.ts`; test `Library.test.tsx`

**Interfaces:**
- Produces: view choice stored in `localStorage` under `pulp.library.view` (`'books' | 'list'`, default `'books'`); a two-button toggle group (`role="group"`, label `library.viewLabel`, buttons with `aria-pressed`, icons `BooksIcon` / `ListIcon`).

- [ ] **Step 1: Write the failing tests:**
  - default view renders each project as a `.book` with the title in Gelasio and "Opened …" below; pressing the list button renders `.list` rows, and the choice survives a re-render (read back from `localStorage`);
  - "New project" is the only `.btn-main`; after pressing it, the name form's "Create" is the only `.btn-main` (the header button becomes `.btn` while the form is open);
  - missing and unreadable projects show their reason and a `WarningIcon`, not only grey text;
  - with no projects, the empty line from `library.empty` shows in Gelasio with a muted `BooksIcon` drawing;
  - `expectDesignRules` passes in both views and with the form open.
- [ ] **Step 2:** Run `Library.test.tsx` — FAIL.
- [ ] **Step 3:** Implement. Books: a responsive grid (`repeat(auto-fill, minmax(168px, 1fr))`, gap 24), each card 3 px corners on `.sheet`, an 8 px spine strip on the left in `--pig-umber` (shortcut: every project uses umber until projects get a colour; upgrade with project colours), title Gelasio 600 17 px, meta 13 px `--muted`. The read-only badge becomes a `.tag`. Header: wordmark left; Trash and Open folder as `.btn`, New project as `.btn-main` right. `library.empty`: "No projects yet. Start one, and it will sit here like a book on a shelf."
- [ ] **Step 4:** `npx vitest run && npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat(ui): Library shows projects as books, with a list view`.

### Task 6: Trash screens

**Files:** Modify `src/screens/ProjectTrash.tsx`, `LibraryTrash.tsx`, `src/theme.css`, `src/i18n/en.ts`; tests `ProjectTrash.test.tsx`, and a new `LibraryTrash.test.tsx` (none exists today)

- [ ] **Step 1: Write the failing tests:**
  - each row's Restore is `.btn` (not `.btn-main`), and Delete forever is `.btn-destructive` with an icon; "Empty trash" is `.btn-destructive`;
  - there is no `.btn-main` on the trash list (nothing on it is the screen's one main action);
  - an empty trash shows `trash.empty` in Gelasio with a muted `TrashIcon` drawing;
  - the confirm dialog for permanent deletion passes `expectDesignRules` (topmost layer).
- [ ] **Step 2:** Run the trash tests — FAIL.
- [ ] **Step 3:** Implement. List on `.sheet` with hairlines between rows only; row 48 px min, gap 16; title 15 px Atkinson 700; meta 13 px `--muted`. `trash.empty`: "The trash is empty. Anything you delete waits here until you empty it."
- [ ] **Step 4:** `npx vitest run && npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat(ui): restyle both trash screens; one main button rule, outlined deletes`.

### Task 7: Project window

**Files:** Modify `src/screens/Project.tsx`, `src/components/Tree.tsx`, `src/editor/Editor.tsx` (class names only), `src/theme.css`, `src/i18n/en.ts`; test `Project.test.tsx`

**Interfaces:**
- Produces: the slim bar (`.slim-bar`, `role="toolbar"`, label `editor.toolbar`) with the Write/Revise toggle, words, the save status (`role="status"`), and icon buttons `snapshot.save` (`CameraIcon`) and `snapshot.list` (`ClockIcon`); the project name is a button (`project.whereLabel`) that opens a small popover showing the path, and a `CloudIcon` with label `project.inSync` sits beside the name when `opened.sync` is set.

- [ ] **Step 1: Write the failing tests:**
  - the tree panel has class `panel` and no `project-foot` note; the project name button opens a popover containing `opened.path`; Escape closes it and returns focus to the button;
  - with `opened.sync` set, an icon with accessible name from `project.inSync` is next to the name; without it, none;
  - the slim bar contains the mode toggle, the words label and the status; the snapshot buttons are found by their labels and still run `snapshot.save` and `snapshot.list`; the old footer and `.toolbar` are gone;
  - the editor sits in a `.sheet` inside `.desk`; in Write mode the root has class `project-write` and the tree is not rendered (unchanged behaviour);
  - a missing tree item shows a `WarningIcon` and its reason as text, not only grey;
  - `expectDesignRules` passes in Revise, in Write, and with each snapshot dialog open.
- [ ] **Step 2:** Run `Project.test.tsx` — FAIL.
- [ ] **Step 3:** Implement, per DESIGN.md §6.1:
  - Tree panel 272 px on `.panel`, no right border (shade change only); rows 36 px (44 coarse), 3 px corners, icon 18 px (`--muted` until items get pigments; folders `--teal`), selected row `--teal-tint`; "+ Document" and "+ Folder" as `.btn` with `PlusIcon`.
  - Slim bar 44 px on `.desk`, 8 px gap, items 13 px `--muted`; no full toolbar, no footer.
  - Sheet: `.sheet` with 2 px corners and a soft low shadow `0 1px 3px rgb(from var(--ink) r g b / 8%)`, padding 48, editor column `max-width: 66ch`, writing Gelasio 18 px line height 1.6, paragraph gap 16. In Write mode the sheet's shadow and edge fade to the desk colour over 200 ms, and the writing size stays 18 px (the old 20 px Write-mode size is removed, per DESIGN.md §4).
  - Raw blocks: `--panel` fill, dashed hairline, 3 px.
- [ ] **Step 4:** `npx vitest run && npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat(ui): project window on desk, panel and sheet, with the slim bar`.

### Task 8: Narrow windows

**Files:** Modify `src/screens/Project.tsx`, `src/theme.css`, `src/i18n/en.ts`; test `Project.test.tsx`

- [ ] **Step 1: Write the failing tests:** with `window.matchMedia('(max-width: 720px)')` faked as matching, the tree is hidden and a `SidebarIcon` button labelled `project.showTree` opens it as a drawer (`role="dialog"`, `aria-modal="false"`, label `project.nav`); Escape or choosing an item closes it and returns focus to the button; above 720 px the button is absent and the tree shows as before.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement with a `useNarrow()` hook in `Project.tsx` over `matchMedia` (`false` when `matchMedia` is missing). The drawer slides in over 200 ms from the left (none under reduced motion).
- [ ] **Step 4:** `npx vitest run && npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat(ui): tree becomes a drawer in narrow windows`.

### Task 9: Finish and walkthrough

**Files:** `docs/design/mockups.html` only if a mismatch is found and Gonçalo agrees; `DESIGN.md` only for facts settled here

- [ ] **Step 1:** Clean-up check: `grep -rn -E "btn-primary|btn-danger|btn-white|error-banner|--ground|--card|--accent|Inter" src` returns nothing.
- [ ] **Step 2:** Run the design detector on the changed UI: `"<impeccable skill dir>/scripts/impeccable" detect --json src/theme.css src/screens src/components src/editor`. Fix real findings in the style of the task that owns the code, and re-run once.
- [ ] **Step 3:** `npx vitest run && npm run typecheck && cargo test --workspace` — PASS. CI on Windows, macOS and Linux runs once Gonçalo says to push.
- [ ] **Step 4: Walkthrough for Gonçalo** in `npm run tauri dev`, with the system in light mode, then dark mode, and with Windows high contrast on:
  - Setup or Library: one red button, books view, switch to list and back;
  - open a project titled "Capítulo 1 — A Chegada": accents look right in the tree, title and text;
  - write a paragraph in Revise, then Write: the page edge fades, the text stays the same size;
  - take a named snapshot and open the list: icons in the slim bar, dialogs look like paper;
  - delete a chapter, open the trash, restore it: outlined delete with a bin icon, no red;
  - make the window narrow: the tree hides behind the side button;
  - tab through a screen with the keyboard: the teal ring is always visible.
- [ ] **Step 5:** Record what Gonçalo saw, and any fixes, in the PR description. Commit only the fixes he asks for.
