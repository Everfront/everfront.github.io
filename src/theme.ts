// The colour theme: the visitor's choice (light, dark or system) is kept in
// localStorage; the theme shown (for "system", the system's setting) is <html
// data-theme>, which global.css follows. Base.astro sets it before the page paints and
// fires THEME_EVENT whenever it changes.
export type ThemeChoice = "light" | "dark" | "system";
export type Theme = "light" | "dark";

export const THEME_KEY = "theme";
export const THEME_EVENT = "everfront:theme";

/** The theme the page is shown in now. */
export function shownTheme(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

export function systemTheme(): Theme {
  return matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function storedChoice(): ThemeChoice {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system"; // storage blocked
  }
}
