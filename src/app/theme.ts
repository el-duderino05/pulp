// SPDX-License-Identifier: MPL-2.0
export type Theme = "light" | "sepia" | "dark";

/** Saved choice wins; otherwise follow the system; otherwise Light. */
export function chooseTheme(saved: Theme | null, systemDark: boolean | null): Theme {
  return saved ?? (systemDark ? "dark" : "light");
}

/** Listens for changes on a media query; old webviews only have addListener. Returns the unsubscribe. */
export function watchMedia(mql: MediaQueryList, on: (e: { matches: boolean }) => void): () => void {
  if (typeof mql.addEventListener === "function") {
    mql.addEventListener("change", on);
    return () => mql.removeEventListener("change", on);
  }
  mql.addListener(on);
  return () => mql.removeListener(on);
}

/** Sets data-theme on the root and follows system changes. Returns the unsubscribe. */
export function startTheme(root: HTMLElement = document.documentElement): () => void {
  // No saved theme until the Settings screen exists.
  const apply = (dark: boolean | null) => {
    root.dataset.theme = chooseTheme(null, dark);
  };
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    apply(null);
    return () => {};
  }
  const mql = window.matchMedia("(prefers-color-scheme: dark)");
  apply(mql.matches);
  const onChange = (e: { matches: boolean }) => apply(e.matches);
  return watchMedia(mql, onChange);
}
