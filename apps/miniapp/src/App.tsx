import { useCallback, useEffect, useState } from "react";
import { ApiError, apiGet, type MeResponse } from "./lib/api";
import { haptic, webApp } from "./lib/telegram";
import { Button, Spinner } from "./design/ui";
import { Overview } from "./screens/Overview";
import { Content } from "./screens/Content";
import { Audience } from "./screens/Audience";
import { Settings } from "./screens/Settings";
import { Analyst } from "./screens/Analyst";
import { Landing } from "./screens/Landing";

type Tab = "overview" | "content" | "audience" | "analyst" | "settings";
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "overview", label: "Обзор", icon: "◎" },
  { id: "content", label: "Контент", icon: "▶" },
  { id: "audience", label: "Аудитория", icon: "◍" },
  { id: "analyst", label: "Аналитик", icon: "✦" },
  { id: "settings", label: "Ещё", icon: "⋯" },
];

function useHashTab(): [Tab, (t: Tab) => void] {
  const read = (): Tab => {
    const h = window.location.hash.replace(/^#\/?/, "") as Tab;
    return TABS.some((t) => t.id === h) ? h : "overview";
  };
  const [tab, setTab] = useState<Tab>(read);
  useEffect(() => {
    const on = () => setTab(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return [tab, (t) => (window.location.hash = `/${t}`)];
}

type AuthState =
  | { kind: "loading" }
  | { kind: "ok"; me: MeResponse }
  | { kind: "error"; error: ApiError };

export function App() {
  const inTelegram = webApp() !== null;
  const [auth, setAuth] = useState<AuthState>({ kind: "loading" });
  const [tab, setTab] = useHashTab();

  const load = useCallback(async (silent = false) => {
    if (!silent) setAuth({ kind: "loading" });
    try {
      const me = await apiGet<MeResponse>("/me");
      setAuth({ kind: "ok", me });
    } catch (e) {
      setAuth({ kind: "error", error: e instanceof ApiError ? e : new ApiError(0, "unknown", String(e)) });
    }
  }, []);

  useEffect(() => {
    if (inTelegram) void load();
  }, [inTelegram, load]);

  // Returning from Safari after Google sign-in: refresh state silently.
  useEffect(() => {
    const on = () => {
      if (document.visibilityState === "visible" && inTelegram) void load(true);
    };
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, [inTelegram, load]);

  if (!inTelegram) return <Landing />;
  if (auth.kind === "loading") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4">
        <Logo />
        <Spinner />
      </div>
    );
  }
  if (auth.kind === "error") return <AuthError error={auth.error} onRetry={load} />;

  const me = auth.me;
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between px-5 pb-2 pt-4">
        <Logo small />
        <div className="text-right text-xs text-muted">
          {me.channel?.title ?? "Канал не подключён"}
        </div>
      </header>
      <main className="flex-1 overflow-y-auto px-4 pb-6">
        {tab === "overview" && <Overview me={me} />}
        {tab === "content" && <Content me={me} />}
        {tab === "audience" && <Audience me={me} />}
        {tab === "analyst" && <Analyst me={me} />}
        {tab === "settings" && <Settings me={me} onChanged={() => void load(true)} />}
      </main>
      <nav className="safe-bottom grid grid-cols-5 border-t border-line bg-surface/90 pt-2 backdrop-blur">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => {
              haptic("select");
              setTab(t.id);
            }}
            className={`flex flex-col items-center gap-0.5 py-1 text-[11px] ${tab === t.id ? "text-text" : "text-muted"}`}
          >
            <span className={`text-lg leading-none ${tab === t.id ? "kairo-gradient-text" : ""}`}>{t.icon}</span>
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

export function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <div className={`kairo-gradient rounded-xl ${small ? "h-7 w-7" : "h-12 w-12"}`} />
      <div className={`font-bold tracking-[0.18em] ${small ? "text-sm" : "text-xl"}`}>
        KAIRO <span className="kairo-gradient-text">ANALYTICS</span>
      </div>
    </div>
  );
}

function AuthError({ error, onRetry }: { error: ApiError; onRetry: () => void }) {
  const yourId = typeof error.details.your_id === "number" ? error.details.your_id : null;
  let title = "Не удалось открыть";
  let text = error.message;
  if (error.code === "forbidden") {
    title = "Доступ закрыт";
    text = "Это частное приложение. Доступ есть только у владельца канала.";
  } else if (error.code === "owner_not_configured") {
    title = "Почти готово";
    text = "Сервер ещё не знает Telegram ID владельца. Вставьте этот номер в секрет OWNER_TELEGRAM_ID в Supabase:";
  } else if (error.code === "not_configured") {
    title = "Сервер не настроен";
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 px-8 text-center">
      <Logo />
      <div className="text-lg font-semibold">{title}</div>
      <div className="text-sm text-muted">{text}</div>
      {yourId !== null && (
        <div className="tabular select-all rounded-xl border border-line bg-surface px-4 py-3 text-2xl font-semibold">
          {yourId}
        </div>
      )}
      {error.code !== "forbidden" && (
        <div className="w-full max-w-xs">
          <Button variant="ghost" onClick={() => onRetry()}>Повторить</Button>
        </div>
      )}
      <div className="text-[11px] text-line">код: {error.code}</div>
    </div>
  );
}
