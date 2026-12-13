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
import { Hub, SECTION_TITLE, type Section } from "./screens/Hub";
import { Reports } from "./screens/Reports";
import { Landing } from "./screens/Landing";
import { Icon } from "./design/icons";

// Bottom bar: Главная, Разделы (cards for videos, audience, analyst, reports) and Профиль.
// Sections open from the Разделы cards and are not repeated in the bar.
type Tab = "overview" | "hub" | "settings" | Section;
const TABS: { id: "overview" | "hub" | "settings"; label: string }[] = [
  { id: "overview", label: "Главная" },
  { id: "hub", label: "Разделы" },
  { id: "settings", label: "Профиль" },
];
const SECTIONS: Section[] = ["content", "audience", "analyst", "reports"];
const isSection = (t: Tab): t is Section => (SECTIONS as string[]).includes(t);

function useHashTab(): [Tab, (t: Tab) => void] {
  const read = (): Tab => {
    const h = window.location.hash.replace(/^#\/?/, "") as Tab;
    return TABS.some((t) => t.id === h) || isSection(h) ? h : "overview";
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

  // Inside a section: Telegram's back button returns to Разделы.
  useEffect(() => {
    const bb = webApp()?.BackButton;
    if (!bb) return;
    if (!isSection(tab)) { bb.hide(); return; }
    const back = () => { haptic("tap"); setTab("hub"); };
    bb.show();
    bb.onClick(back);
    return () => bb.offClick(back);
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const activeTab = isSection(tab) ? "hub" : tab;
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between px-5 pb-1"
        style={{ paddingTop: "calc(var(--tg-safe-area-inset-top, 0px) + var(--tg-content-safe-area-inset-top, 0px) + 16px)" }}>
        {isSection(tab) ? (
          <button onClick={() => { haptic("tap"); setTab("hub"); }} className="-ml-1 flex items-center gap-0.5 text-[16px] font-semibold active:opacity-60">
            <Icon name="back" size={22} /> Разделы
          </button>
        ) : <Logo small />}
        {!me.channel && (
          <div className="rounded-full bg-surface px-3 py-1.5 text-xs font-semibold text-text/80">Канал не подключён</div>
        )}
      </header>
      <main className="flex-1 overflow-y-auto px-4 pb-40">
        {tab === "overview" && <Overview me={me} onRefresh={() => load(true)} />}
        {tab === "content" && <Content me={me} focus={focusVideo} />}
        {tab === "hub" && <Hub me={me} open={setTab} />}
        {tab === "audience" && <Audience me={me} />}
        {tab === "reports" && (
          <div>
            <div className="mt-3 px-1 text-[28px] font-extrabold tracking-tight">{SECTION_TITLE.reports}</div>
            <Reports tz={me.settings.timezone} />
          </div>
        )}
        {tab === "analyst" && <Analyst me={me} />}
        {tab === "settings" && <Settings me={me} onChanged={() => void load(true)} />}
      </main>
      <div className="nav-fade safe-bottom fixed inset-x-0 bottom-0 pt-2">
      <NowPlaying enabled={!!me.channel} />
      <nav className="grid grid-cols-3 pt-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => {
              haptic("select");
              setTab(t.id);
            }}
            className={`flex flex-col items-center gap-1 py-1 text-[10.5px] font-semibold transition ${activeTab === t.id ? "text-text" : "text-muted"}`}
          >
            {t.id === "settings"
              ? <Avatar name={me.user.first_name} active={activeTab === "settings"} />
              : <Icon name={t.id} size={23} />}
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

/** Profile tab icon: Telegram photo when available, otherwise the first letter. */
function Avatar({ name, active }: { name: string | null; active: boolean }) {
  const photo = webApp()?.initDataUnsafe.user?.photo_url;
  return (
    <span className={`block h-[23px] w-[23px] overflow-hidden rounded-full ring-2 transition ${active ? "ring-text" : "ring-transparent opacity-70"}`}>
      {photo
        ? <img src={photo} alt="" className="h-full w-full object-cover" />
        : <span className="kairo-gradient flex h-full w-full items-center justify-center text-[11px] font-extrabold text-white">
            {(name ?? "?").slice(0, 1).toUpperCase()}
          </span>}
    </span>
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
