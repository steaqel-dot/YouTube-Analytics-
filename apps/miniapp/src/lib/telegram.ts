// Thin typed wrapper around window.Telegram.WebApp (script loaded in index.html).

interface WebApp {
  initData: string;
  initDataUnsafe: { user?: { id: number; first_name?: string; username?: string; photo_url?: string } };
  version: string;
  platform: string;
  colorScheme: "light" | "dark";
  ready(): void;
  expand(): void;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
  isVersionAtLeast?(version: string): boolean;
  requestFullscreen?(): void;
  disableVerticalSwipes?(): void;
  openLink(url: string, options?: { try_instant_view?: boolean }): void;
  HapticFeedback?: {
    impactOccurred(style: "light" | "medium" | "heavy" | "rigid" | "soft"): void;
    selectionChanged(): void;
    notificationOccurred(type: "error" | "success" | "warning"): void;
  };
  BackButton: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
}

declare global {
  interface Window {
    Telegram?: { WebApp?: WebApp };
  }
}

export function webApp(): WebApp | null {
  const wa = window.Telegram?.WebApp;
  return wa && wa.initData ? wa : null;
}

export function initTelegram(): void {
  const wa = window.Telegram?.WebApp;
  if (!wa) return;
  wa.ready();
  wa.expand();
  try {
    wa.setHeaderColor("#0d0d10");
    wa.setBackgroundColor("#0d0d10");
  } catch {
    /* older clients */
  }
  const atLeast = (v: string) => { try { return wa.isVersionAtLeast?.(v) ?? false; } catch { return false; } };
  // Pull-down is ours (refresh), not Telegram's "minimize".
  if (atLeast("7.7")) try { wa.disableVerticalSwipes?.(); } catch { /* ignore */ }
  // Full screen on phones; Telegram exposes its own button area via --tg-*-safe-area-inset-* CSS vars.
  if (atLeast("8.0") && (wa.platform === "ios" || wa.platform === "android")) {
    try { wa.requestFullscreen?.(); } catch { /* ignore */ }
  }
}

export function haptic(kind: "tap" | "select" | "success" | "error" = "tap"): void {
  const h = window.Telegram?.WebApp?.HapticFeedback;
  if (!h) return;
  if (kind === "tap") h.impactOccurred("light");
  else if (kind === "select") h.selectionChanged();
  else h.notificationOccurred(kind);
}

export function openExternal(url: string): void {
  const wa = window.Telegram?.WebApp;
  if (wa) wa.openLink(url);
  else window.open(url, "_blank", "noopener");
}
