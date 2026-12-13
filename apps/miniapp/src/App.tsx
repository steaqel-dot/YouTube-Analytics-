import { useCallback, useEffect, useState } from "react";
import { ApiError, apiGet, type MeResponse } from "./lib/api";
import { haptic, webApp } from "./lib/telegram";
import { NowPlaying } from "./design/NowPlaying";
import { Button, Spinner } from "./design/ui";
import { Overview } from "./screens/Overview";
import { Content } from "./screens/Content";
import { Audience } from "./screens/Audience";
import { Settings } from "./screens/Settings";
import { Analyst } from "./screens/Analyst";
import { Landing } from "./screens/Landing";
import { Icon } from "./design/icons";

type Tab = "overview" | "content" | "audience" | "analyst" | "settings";
const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Обзор" },
  { id: "content", label: "Видео" },
  { id: "audience", label: "Аудитория" },
  { id: "analyst", label: "Аналитик" },
  { id: "settings", label: "Ещё" },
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
  const [focusVideo, setFocusVideo] = useState<{ id: string; n: number } | null>(null);

  // Mini player / shelves ask to open a video: switch to "Видео" and expand it there.
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      setFocusVideo((f) => ({ id, n: (f?.n ?? 0) + 1 }));
      window.location.hash = "/content";
    };
    window.addEventListener("kairo:open-video", on);
    return () => window.removeEventListener("kairo:open-video", on);
  }, []);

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
      <header className="flex items-center justify-between px-5 pb-1"
        style={{ paddingTop: "calc(var(--tg-safe-area-inset-top, 0px) + var(--tg-content-safe-area-inset-top, 0px) + 16px)" }}>
        <Logo small />
        <div className="flex items-center gap-2">
          {!me.channel && (
            <div className="rounded-full bg-surface px-3 py-1.5 text-xs font-semibold text-text/80">Канал не подключён</div>
          )}
          <Avatar name={me.user.first_name} onClick={() => { haptic("select"); setTab("settings"); }} />
        </div>
      </header>
      <main className="flex-1 overflow-y-auto px-4 pb-40">
        {tab === "overview" && <Overview me={me} onRefresh={() => load(true)} />}
        {tab === "content" && <Content me={me} focus={focusVideo} />}
        {tab === "audience" && <Audience me={me} />}
        {tab === "analyst" && <Analyst me={me} />}
        {tab === "settings" && <Settings me={me} onChanged={() => void load(true)} />}
      </main>
      <div className="nav-fade safe-bottom fixed inset-x-0 bottom-0 pt-2">
      <NowPlaying enabled={!!me.channel} />
      <nav className="grid grid-cols-5 pt-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => {
              haptic("select");
              setTab(t.id);
            }}
            className={`flex flex-col items-center gap-1 py-1 text-[10.5px] font-semibold transition ${tab === t.id ? "text-text" : "text-muted"}`}
          >
            <Icon name={t.id} size={23} fill={t.id === "analyst" && tab === t.id} />
            {t.label}
          </button>
        ))}
      </nav>
      </div>
    </div>
  );
}

export function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <div className={`kairo-gradient flex items-center justify-center rounded-full ${small ? "h-8 w-8" : "h-12 w-12"}`}>
        <Icon name="play" size={small ? 14 : 20} fill className="text-white" />
      </div>
      <div className={`font-extrabold tracking-tight ${small ? "text-[17px]" : "text-2xl"}`}>
        Мой <span className="kairo-gradient-text">канал</span>
      </div>
    </div>
  );
}

/** Round profile avatar: Telegram photo when available, otherwise the first letter. */
function Avatar({ name, onClick }: { name: string | null; onClick: () => void }) {
  const photo = webApp()?.initDataUnsafe.user?.photo_url;
  return (
    <button onClick={onClick} className="h-9 w-9 overflow-hidden rounded-full bg-surface-2 active:scale-95" aria-label="Профиль">
      {photo
        ? <img src={photo} alt="" className="h-full w-full object-cover" />
        : <span className="kairo-gradient flex h-full w-full items-center justify-center text-[15px] font-extrabold">
            {(name ?? "?").slice(0, 1).toUpperCase()}
          </span>}
    </button>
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
        <div className="tabular select-all rounded-[20px] bg-surface px-5 py-3 text-2xl font-extrabold">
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
