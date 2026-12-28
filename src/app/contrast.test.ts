// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/theme.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const design = readFileSync("DESIGN.md", "utf8").replace(/\r\n/g, "\n");

type Tokens = Record<string, string>;
const THEMES = ["light", "sepia", "dark"] as const;

/** The text between the braces that follow `header`, braces balanced. */
function block(src: string, header: string): string {
  const at = src.indexOf(header);
  if (at < 0) throw new Error(`missing in theme.css: ${header}`);
  const open = src.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    if (src[i] === "}" && --depth === 0) return src.slice(open + 1, i);
  }
  throw new Error(`unbalanced: ${header}`);
}

function decls(body: string): Tokens {
  const out: Tokens = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

const base: Record<string, Tokens> = {
  light: decls(block(css, ':root, [data-theme="light"]')),
  sepia: decls(block(css, '[data-theme="sepia"]')),
  dark: decls(block(css, '[data-theme="dark"]')),
};

const hcMedia = block(css, "@media (prefers-contrast: more)");
const hcOverrides: Record<string, Tokens> = {
  light: decls(block(hcMedia, ':root, [data-theme="light"]')),
  sepia: decls(block(hcMedia, '[data-theme="sepia"]')),
  dark: decls(block(hcMedia, '[data-theme="dark"]')),
};
const hcAttr: Record<string, Tokens> = {
  light: decls(block(css, '[data-contrast="more"][data-theme="light"]')),
  sepia: decls(block(css, '[data-contrast="more"][data-theme="sepia"]')),
  dark: decls(block(css, '[data-contrast="more"][data-theme="dark"]')),
};

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const PIGMENTS = ["ochre", "rust", "rose", "sage", "moss", "slate", "plum", "umber"].map((n) => `--pig-${n}`);

function pairs(t: Tokens, textMin: number, pigMin: number) {
  const out: [string, string, string, number][] = [];
  const add = (fg: string, bgs: string[], min: number) =>
    bgs.forEach((bg) => out.push([fg, bg, `${fg} on ${bg}`, min]));
  for (const fg of ["--ink", "--muted", "--teal"]) add(fg, ["--desk", "--panel", "--sheet"], textMin);
  add("--ink", ["--teal-tint", "--flag-tint"], textMin);
  add("--teal", ["--teal-tint"], textMin);
  add("--on-wax", ["--wax"], textMin);
  add("--ochre", ["--ochre-tint", "--sheet"], textMin);
  add("--flag", ["--sheet"], textMin);
  // A broken link's dashed line and icon, also in Write mode, where the sheet takes the desk's colour.
  add("--ochre", ["--sheet", "--desk"], 3);
  // Text-input outline: non-text contrast, WCAG 1.4.11.
  add("--muted", ["--sheet", "--desk", "--panel"], 3);
  // Marked words in search results and links-here are ink with a teal underline, on the panel or the tint: both above.
  for (const p of PIGMENTS) add(p, ["--panel"], pigMin);
  return out.map(([fg, bg, label, min]) => ({ label, min, fg: t[fg], bg: t[bg] }));
}

describe("colour contrast", () => {
  for (const theme of THEMES) {
    it(`${theme}: every pair meets WCAG AA`, () => {
      for (const p of pairs(base[theme], 4.5, 3)) {
        expect(p.fg, p.label).toMatch(/^#/);
        expect(ratio(p.fg, p.bg), `${theme} ${p.label}`).toBeGreaterThanOrEqual(p.min);
      }
    });
    for (const [name, o] of [["prefers-contrast", hcOverrides], ["data-contrast", hcAttr]] as const) {
      it(`${theme} high contrast (${name}): text pairs reach 7:1`, () => {
        const merged = { ...base[theme], ...o[theme] };
        // Pigments are icons, not text: they keep the 3:1 floor.
        for (const p of pairs(merged, 7, 3)) {
          expect(ratio(p.fg, p.bg), `${theme} ${p.label}`).toBeGreaterThanOrEqual(p.min);
        }
      });
    }
  }

  it("both high-contrast routes carry the same values", () => {
    expect(hcAttr).toEqual(hcOverrides);
  });
});

describe("theme.css hygiene", () => {
  it("marks words in results with pairs that are checked above, and nothing muted on the tint", () => {
    for (const rule of [".ref-hit mark", ".hit mark"]) {
      expect(block(css, rule)).toContain("color: inherit");
      expect(block(css, rule)).toContain("var(--teal)");
    }
    expect(css).toContain(".hit.on .hit-folder, .hit-title:hover .hit-folder { color: var(--ink); }");
  });
  it("no longer mentions the old token names", () => {
    for (const n of ["ground", "card", "border", "input-border", "accent", "accent-tint", "danger", "notice-bg", "notice-text", "badge-bg", "badge-text"]) {
      expect(css, `--${n}`).not.toMatch(new RegExp(`--${n}(?![\\w-])`));
    }
  });
  it("has no hard-coded colour outside the token blocks", () => {
    const outside = css
      .replace(/(\[data-theme="[a-z]+"\]|:root)[^{}]*\{[^}]*\}/g, "")
      .replace(/\[data-contrast="more"\][^{}]*\{[^}]*\}/g, "");
    expect(outside).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
  it("has no rgb(from ...) colour and defines both shadow tokens in every theme", () => {
    expect(css).not.toContain("rgb(from");
    for (const theme of THEMES) {
      expect(base[theme]["--shadow-soft"], `${theme} --shadow-soft`).toBeTruthy();
      expect(base[theme]["--shadow-raised"], `${theme} --shadow-raised`).toBeTruthy();
    }
  });
  it("turns every transition and animation off for reduced motion", () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*transition: none !important[\s\S]*animation: none !important/);
  });
  it("uses only the design's corner sizes (2, 3, 4 px; pills and circles)", () => {
    for (const [, value] of css.matchAll(/border-radius:\s*([^;}]+)/g)) {
      for (const part of value.trim().split(/\s+/)) {
        expect(["0", "2px", "3px", "4px", "999px", "50%"], `border-radius: ${value}`).toContain(part);
      }
    }
  });
  it("sets the project trash title in the title font, like the other screen titles", () => {
    expect(block(css, ".trash-main h1")).toContain("var(--font-doc)");
  });
  it("never wraps a button's label onto a second line", () => {
    expect(block(css, ".btn {")).toContain("white-space: nowrap");
  });
  it("opens a book's menu just above its … button, inside the card", () => {
    const rule = block(css, ".book .menu");
    expect(rule).toContain("top: auto");
    expect(rule).toMatch(/bottom: \d+px/);
  });
});

describe("theme.css matches DESIGN.md", () => {
  const sec22 = design.slice(design.indexOf("### 2.2"), design.indexOf("### 2.3"));
  const [mainText, hcText] = sec22.split("#### High contrast");
  const sec23 = design.slice(design.indexOf("### 2.3"), design.indexOf("\n## 3."));

  function rows(text: string) {
    const out: Record<string, string[]> = {};
    for (const line of text.split("\n")) {
      const m = line.match(/^\|\s*`(--[\w-]+)`[^|]*\|(.*)\|\s*$/);
      if (m) out[m[1]] = m[2].split("|").map((c) => c.replace(/`/g, "").trim());
    }
    return out;
  }

  it("colour tokens (§2.2)", () => {
    const r = rows(mainText);
    expect(Object.keys(r).length).toBe(14);
    for (const [token, cells] of Object.entries(r)) {
      THEMES.forEach((t, i) => expect(base[t][token], `${t} ${token}`).toBe(cells[i]));
    }
  });

  it("high-contrast values (§2.2)", () => {
    expect(hcText, "DESIGN.md needs a '#### High contrast' heading").toBeDefined();
    const r = rows(hcText);
    expect(Object.keys(r).length).toBeGreaterThan(5);
    for (const [token, cells] of Object.entries(r)) {
      THEMES.forEach((t, i) => {
        if (cells[i].startsWith("#")) expect(hcOverrides[t][token], `${t} ${token}`).toBe(cells[i]);
        else expect(hcOverrides[t][token], `${t} ${token} unchanged`).toBeUndefined();
      });
    }
  });

  it("pigments (§2.3, Sepia uses Light)", () => {
    const names: Record<string, string> = { Ochre: "ochre", Rust: "rust", "Rose clay": "rose", Sage: "sage", Moss: "moss", Slate: "slate", Plum: "plum", Umber: "umber" };
    let seen = 0;
    for (const line of sec23.split("\n")) {
      const m = line.match(/^\|\s*([A-Za-z ]+?)\s*\|\s*`(#\w+)`\s*\|\s*`(#\w+)`\s*\|$/);
      if (!m || !names[m[1]]) continue;
      seen++;
      const tok = `--pig-${names[m[1]]}`;
      expect(base.light[tok]).toBe(m[2]);
      expect(base.sepia[tok]).toBe(m[2]);
      expect(base.dark[tok]).toBe(m[3]);
    }
    expect(seen).toBe(8);
  });
});
