// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { chooseTheme, startTheme } from "./theme";

type Listener = (e: { matches: boolean }) => void;

function fakeMatchMedia(initialDark: boolean) {
  const listeners: Listener[] = [];
  const mql = {
    matches: initialDark,
    addEventListener: (_: string, l: Listener) => listeners.push(l),
    removeEventListener: (_: string, l: Listener) => {
      const i = listeners.indexOf(l);
      if (i >= 0) listeners.splice(i, 1);
    },
  };
  return { mql, listeners, fn: vi.fn(() => mql) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-theme");
});

describe("chooseTheme", () => {
  it("falls back to light with no preference", () => {
    expect(chooseTheme(null, null)).toBe("light");
  });
  it("follows the system when nothing is saved", () => {
    expect(chooseTheme(null, true)).toBe("dark");
    expect(chooseTheme(null, false)).toBe("light");
  });
  it("lets a saved theme win", () => {
    expect(chooseTheme("sepia", true)).toBe("sepia");
  });
});

describe("startTheme", () => {
  it("applies the system theme and follows later changes", () => {
    const { fn, listeners } = fakeMatchMedia(true);
    vi.stubGlobal("matchMedia", fn);
    const stop = startTheme();
    expect(document.documentElement.dataset.theme).toBe("dark");
    listeners.forEach((l) => l({ matches: false }));
    expect(document.documentElement.dataset.theme).toBe("light");
    stop();
    expect(listeners).toHaveLength(0);
  });

  it("uses light without throwing when matchMedia is missing", () => {
    vi.stubGlobal("matchMedia", undefined);
    const stop = startTheme();
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(() => stop()).not.toThrow();
  });
});
