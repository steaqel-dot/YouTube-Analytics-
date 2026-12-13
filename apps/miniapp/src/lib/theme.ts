// Light/dark theme: "system" follows Telegram's colour scheme (or the OS outside Telegram).
// The choice is a per-device convenience, so it lives in localStorage.

export type ThemePref = "system" | "dark" | "light";
const KEY = "kairo-theme";
const BG = { dark: "#000000", light: "#ffffff" } as const;

type TgTheme = {
  colorScheme?: "light" | "dark";
  setHeaderColor?(c: string): void;
  setBackgroundColor?(c: string): void;
  setBottomBarColor?(c: string): void;
  onEvent?(e: string, cb: () => void): void;
};
const tg = (): TgTheme | undefined => (window as unknown as { Telegram?: { WebApp?: TgTheme } }).Telegram?.WebApp;

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "dark" || v === "light" || v === "system") return v;
  } catch { /* storage blocked */ }
  return "system";
}

function resolve(pref: ThemePref): "dark" | "light" {
  if (pref !== "system") return pref;
  const scheme = tg()?.colorScheme;
  if (scheme) return scheme;
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function applyTheme(pref: ThemePref = getThemePref()): void {
  const mode = resolve(pref);
  document.documentElement.dataset.theme = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BG[mode]);
  const wa = tg();
  try { wa?.setHeaderColor?.(BG[mode]); wa?.setBackgroundColor?.(BG[mode]); wa?.setBottomBarColor?.(BG[mode]); } catch { /* older clients */ }
}

export function setThemePref(pref: ThemePref): void {
  try { localStorage.setItem(KEY, pref); } catch { /* storage blocked */ }
  applyTheme(pref);
}

/** Apply now and keep following Telegram / OS changes while the preference is "system". */
export function initTheme(): void {
  applyTheme();
  const again = () => { if (getThemePref() === "system") applyTheme(); };
  try { tg()?.onEvent?.("themeChanged", again); } catch { /* ignore */ }
  window.matchMedia?.("(prefers-color-scheme: light)").addEventListener?.("change", again);
}
