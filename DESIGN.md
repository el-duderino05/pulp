# Pulp: design guide

How Pulp looks and feels. Every screen follows this guide. Agreed with Gonçalo on 2026-12-12. The master design (`docs/specs/pulp-master-design.md`, §18) still owns behaviour. This guide owns appearance and layout.

## 1. Personality

- **Write mode is quiet paper.** Text on a page, almost nothing else.
- **Revise mode is an organised writer's desk.** The tools are visible but stay out of the way.
- **Clean and modern, but not bare and not generic.** No clutter, no strong colours.
- **Designed for the hardest case first:** a novelist with a long project (80 chapters, 40 characters, many notes). If a layout works for that, it works for a short essay.

## 2. Colour

### 2.1 Roles

| Role | Colour | Used for | Never used for |
|---|---|---|---|
| Identity and "you are here" | **Ink teal** | Wordmark, selected tree item, keyboard focus ring, links, active toggle | Big filled areas |
| Main action | **Sealing-wax red** (dark) | The one main button on a screen (*Create project*, *Export*, *Publish*) | Errors, warnings, destructive actions, more than one button per screen |
| Attention / error | **Ochre**, always with a warning icon | Error and warning messages (outlined box) | Decoration |
| Destructive | Standing alone: plain outlined button with an icon. In menus and rows: an icon and a clear name | *Move to trash*, *Empty trash*, the ✕ that removes a detail | Filled buttons, red |
| Flags in the text | **Flag red** (a clear, ordinary red), with the flag icon in the margin | Red text or red highlight on flagged passages (master design: Flags) | Buttons, errors, anything that is not a flag |

Sealing-wax red and flag red are two different colours and must never be swapped. Wax red is Pulp's dark trademark red, used only to fill the one main button. Flag red is brighter and sits only inside the writing.

Colour never carries meaning alone. Every state also has an icon, a word or a shape.

### 2.2 Values

**On first launch Pulp follows the computer's light or dark setting**, falling back to Light when the system gives no preference. The user can pick a theme in settings after that.

Light is the reference. Dark and Sepia follow the same roles. High contrast raises every text pair to at least 7:1 and turns off grain.

| Token | Light | Sepia | Dark |
|---|---|---|---|
| `--desk` (background) | `#ECE7DE` | `#E4D9C3` | `#1E1B18` |
| `--panel` (tree, side panel) | `#E5DFD3` | `#DCCFB6` | `#24201C` |
| `--sheet` (the page) | `#FBF9F4` | `#F4EBD8` | `#2B2723` |
| `--ink` (text) | `#24211D` | `#33291E` | `#ECE6DA` |
| `--muted` (secondary text) | `#5F5950` | `#5E4F3D` | `#A99F91` |
| `--hairline` | `#D6CFC2` | `#CDBFA4` | `#3A342E` |
| `--teal` | `#2F5D62` | `#2D5A5E` | `#86B7B5` |
| `--teal-tint` (selected row) | `#D7E2DF` | `#CFD8CC` | `#2C3B3A` |
| `--wax` (main button fill) | `#6E2420` | `#6A231E` | `#9C3A32` |
| `--on-wax` (main button text) | `#FBF3EE` | `#FBF3EE` | `#FBF3EE` |
| `--ochre` (error text, icon, outline) | `#7E5410` | `#74500F` | `#DDAE58` |
| `--ochre-tint` (error background) | `#F3E7CC` | `#EADBB8` | `#3A3020` |
| `--flag` (flagged text) | `#B3261E` | `#B3261E` | `#F08A80` |
| `--flag-tint` (flag highlight) | `#F6D6D2` | `#EFCDBF` | `#4A2421` |

#### High contrast

Used with the system's more-contrast setting and the later Settings toggle. Only the values that change are listed; a dash means the theme's value above is kept. Every text pair reaches 7:1.

| Token | Light | Sepia | Dark |
|---|---|---|---|
| `--sheet` | `#FFFFFF` | `#FBF4E4` | `#1A1816` |
| `--desk` | — | — | `#121010` |
| `--panel` | — | — | `#161412` |
| `--ink` | `#000000` | `#000000` | `#FFFFFF` |
| `--muted` | `#3A352E` | `#3A2F22` | `#D8D0C4` |
| `--teal` | `#1C3E42` | `#1B3B3E` | `#A9D4D2` |
| `--wax` | — | — | `#7A2620` |
| `--on-wax` | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` |
| `--ochre` | `#4F3406` | `#4A3107` | `#F0C77A` |
| `--ochre-tint` | — | — | `#2E2618` |
| `--flag` | `#8A1A14` | `#701410` | `#FFADA5` |

All body text on `--sheet`, `--desk` and `--panel` meets WCAG AA (4.5:1) in every theme. `--muted` text is for labels and dates only, never for writing.

### 2.3 Item pigments

Items (chapters, notes, labels) can be coloured from **eight pigments**. A full colour picker sits behind *Custom…*.

| Pigment | Light | Dark |
|---|---|---|
| Ochre | `#96691A` | `#D2A54E` |
| Rust | `#A04B2A` | `#D27A58` |
| Rose clay | `#9A5850` | `#CF928A` |
| Sage | `#62764F` | `#9DB38C` |
| Moss | `#56683F` | `#8FA272` |
| Slate | `#556B80` | `#8EA4BA` |
| Plum | `#76506B` | `#B48BA8` |
| Umber | `#6E5B48` | `#AE9984` |

Sepia uses the Light values. Every pigment has at least 3:1 contrast against the panel in Light, Sepia and Dark, so coloured icons stay visible.

In the tree, **the item's icon takes its pigment.** The row is not tinted and there are no extra dots. Status labels (draft, done) show as small text tags on hover and in the side panel.

## 3. Surfaces and texture

- **Three layers:** the desk (background), the panels (tree and side panel, a slightly different shade from the desk), and the sheet (your page).
- **Grain:** a faint paper grain on the desk and panels, and fainter still on the sheet. It must never reduce text legibility. It turns off in high contrast and can be turned off in settings (Appearance → Paper texture).
- **No border lines between areas** where a change of shade does the job. Hairlines only inside lists and tables.
- **The sheet:** a slightly lighter page with a soft, low shadow and almost square corners (2 px). In Write mode its edge and shadow fade away, leaving the text on the paper. On phones the sheet fills the screen.

## 4. Type

| Use | Font |
|---|---|
| Interface (buttons, menus, tree, labels) | **Atkinson Hyperlegible** (bundled for accessibility anyway) |
| Screen titles (project, chapter, profile, note names) | **Gelasio** |
| Writing | **Gelasio** by default. The user chooses per document (§18.1 font list). |

- Interface size: 14 px for most controls, 13 px for small labels, 12 px minimum. It scales with the interface-size setting.
- Writing size: 18 px by default, line height 1.6, a column of about 66 characters.
- Titles: Gelasio 600. Sizes 28 (screen), 22 (section), 17 (card).

## 5. Shape, spacing, icons, movement

- **Corners:** crisp. 3 px for buttons, inputs and cards; 2 px for the sheet; 4 px for dialogs. No pill shapes except tags.
- **Spacing:** a 4 px grid. Common steps: 4, 8, 12, 16, 24, 32, 48.
- **Touch targets:** at least 36 px on desktop and 44 px on touch screens.
- **Icons:** Phosphor Icons, **light** weight, 18 px in the interface. Item type icons are the same set. Custom signature icons (the logo, the item types) may replace them later.
- **Movement:** calm. Fades and slides of 120–200 ms with ease-out curves. No bounce, zoom or spring. The reduced-motion setting turns all movement off.

## 6. Layout

### 6.1 Project window (desktop and tablet)

```
┌──────────┬───────────────────────────────────────┬──────────────┐
│ Project ☁│  slim bar: Write|Revise · words · Saved │              │
│ name     ├───────────────────────────────────────┤  side panel  │
│          │                                       │  (closed by  │
│  tree    │              ┌─sheet─┐                │   default)   │
│          │              │       │                │              │
└──────────┴──────────────┴───────┴────────────────┴──────────────┘
```

- **Revise mode default:** the tree and the sheet are open. The side panel opens on demand, and Pulp remembers that per project. Following a link to a profile or note may open it in the side panel beside the text.
- **Slim bar** above the sheet: the Write/Revise switch, word count, a quiet "Saved" mark, and a few tool icons (Comment, Flag, Rewrite, Shelf, side panel). No full toolbar.
- **Formatting:** a small floating bar that appears over selected text. Right-click and the command search (Ctrl+O, then `>`) reach every action.
- **Storage:** clicking the project name at the top of the tree shows where the project lives on disk. A cloud icon beside the name means the project is inside a sync folder. It is always visible.
- **Write mode:** full screen. Text on the sheet, with an optional thin target/timer bar. Everything else fades out.
- **Tablet:** the tree and side panel become slide-out drawers.

### 6.2 Library

- Projects are shown as **books**: tall cards with the project's pigment as a spine strip, the title in Gelasio, and the word count and date last opened below.
- A switch changes to a plain list for people with many projects.
- The one wax-red button is *New project*.

### 6.3 Boards

- **Index cards on the desk.** Crisp white cards with an optional pigment strip along the top, on the same grained desk.
- A corkboard background is deferred to a later version (master design §26).

### 6.4 Phones

- **First class:** writing, reading, notes and search. Boards, outliners and publishing work but are allowed to be cramped.
- The page fills the screen under a slim top bar.
- **Swipe from the left edge**, or tap the project name, to open the tree as a drawer.
- Search and the side panel are icons in the top bar, which opens the side panel as a full-height sheet.
- There is no bottom tab bar.

## 7. Empty screens

- A short, friendly line in Gelasio, plus a **small grey line drawing** in the same pen-line style as the icons.
- Example: "Nothing on the shelf yet. Passages you cut will wait here."
- Never a large illustration and never a joke at the user's expense.

## 8. Logo

For now the logo is the word **Pulp**, set in Gelasio 600, in ink teal. A proper mark (for example a sheet with a folded corner) gets its own design round later.

## 9. Checks for every new screen

- [ ] At most one wax-red button.
- [ ] Errors use ochre plus an icon, never red.
- [ ] Flag red appears only on flagged text, never on buttons or messages.
- [ ] Destructive actions that stand alone use an outlined button with an icon; in menus and rows they use an icon and a clear name. Never filled, never red.
- [ ] Colour is never the only signal.
- [ ] Text contrast meets WCAG AA in Light, Sepia and Dark, and 7:1 in high contrast.
- [ ] Works with grain off and with reduced motion.
- [ ] Every control is reachable by keyboard and has a screen-reader label.
- [ ] Interface text comes from the translation files.
