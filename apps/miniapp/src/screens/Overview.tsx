import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, apiGet, apiPost, type MeResponse, type OverviewResponse } from "../lib/api";
import { compact, dateTime, num, pctChange, signed } from "../lib/format";
import { haptic, openExternal } from "../lib/telegram";
import { Badge, Button, Card, Pills, Spinner } from "../design/ui";
import { PulseWave, type PulseWaveHandle } from "../design/PulseWave";
import { CountUp } from "../design/CountUp";
import { DayStory, type StorySlide } from "../design/DayStory";
import { Icon } from "../design/icons";
import type { AnalystResponse } from "../lib/api";

export function ConnectCard({ me }: { me: MeResponse }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = me.youtube.status;

  const connect = async () => {
    haptic("tap");
    setBusy(true);
    setError(null);
    try {
      const { url } = await apiPost<{ url: string }>("/connection/start");
      openExternal(url);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Ошибка");
      haptic("error");
    } finally {
      setBusy(false);
    }
  };

  const revoked = status === "revoked" || status === "error";
  return (
    <Card className="mt-5">
      <div className="flex items-center justify-between">
        <div className="font-semibold">{revoked ? "Доступ к YouTube потерян" : "YouTube не подключён"}</div>
        <Badge tone={revoked ? "bad" : "warn"}>Нужно действие</Badge>
      </div>
      <p className="mt-2 text-sm text-muted">
        {me.setup.google_configured
          ? "Откроется Safari: войдите в Google-аккаунт с вашим каналом и разрешите доступ на чтение. Потом вернитесь в Telegram."
          : "Ключи Google в секретах Supabase заданы неверно:"}
      </p>
      {!me.setup.google_configured && (
        <ul className="mt-2 list-disc pl-5 text-sm text-warn">
          {(me.setup.google_problems ?? ["Не заданы GOOGLE_CLIENT_ID и GOOGLE_CLIENT_SECRET"]).map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      {error && <p className="mt-2 text-sm text-bad">{error}</p>}
      <div className="mt-4">
        <Button onClick={connect} disabled={busy || !me.setup.google_configured}>
          {busy ? "Открываю…" : revoked ? "Подключить заново" : "Подключить YouTube"}
        </Button>
      </div>
    </Card>
  );
}

export function Overview({ me, onRefresh }: { me: MeResponse; onRefresh?: () => Promise<void> | void }) {
  const connected = me.youtube.status === "active";
  // Home trend compares the last 28 days; period switching lives in Разделы → Аналитика.
  const days = 28;
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [story, setStory] = useState<StorySlide[] | null>(null);

  useEffect(() => {
    if (!me.channel) return;
    const ac = new AbortController();
    setErr(null);
    apiGet<OverviewResponse>(`/overview?days=${days}`, { signal: ac.signal })
      .then(setData)
      .catch((e) => { if (!ac.signal.aborted) setErr(e instanceof ApiError ? e.message : "Ошибка загрузки"); });
    return () => ac.abort();
  }, [days, me.channel, reload]);

  const refresh = useCallback(async () => {
    setReload((k) => k + 1);
    await Promise.all([onRefresh?.(), new Promise((r) => setTimeout(r, 700))]);
  }, [onRefresh]);

  const snap = me.snapshot;
  const live = data?.live;
  const cur = data?.current;
  const prev = data?.previous;
  const tz = me.settings.timezone;
  const trend = cur && prev ? pctChange(cur.views, prev.views) : null;

  const openStory = async () => {
    if (!live) return;
    haptic("tap");
    const subs = snap?.hidden_subscriber_count ? null : snap?.subscriber_count ?? null;
    const top = data?.top?.[0];
    const slides: StorySlide[] = [];
    if (live.views_last_24h !== null) slides.push({ kicker: "За 24 часа", value: live.views_last_24h, fmt: num, caption: "новых просмотров на канале", mood: 0.4 });
    if (live.views_last_hour !== null) slides.push({ kicker: "Последний час", value: live.views_last_hour, fmt: num, caption: "просмотров прямо сейчас", mood: 0.2 });
    if (trend !== null) slides.push({
      kicker: `${days} дней`, title: `${trend >= 0 ? "▲" : "▼"} ${Math.abs(trend).toFixed(0)}% просмотров`,
      caption: `${num(cur?.views)} против ${num(prev?.views)} в прошлом периоде`, mood: Math.max(-1, Math.min(1, trend / 30)),
    });
    if (top) slides.push({ kicker: "Лучшее видео", title: top.title, caption: `${num(top.views)} просмотров за ${days} дней`, mood: 0.6 });
    if (subs !== null) slides.push({ kicker: "Подписчики", value: Number(subs), fmt: num, caption: "YouTube показывает округлённо", mood: 0.3 });
    try {
      const a = await apiGet<AnalystResponse>("/analyst");
      for (const ins of a.run?.insights.slice(0, 2) ?? []) {
        slides.push({ kicker: "Аналитик", title: ins.title, caption: ins.body, mood: ins.tone === "positive" ? 0.7 : ins.tone === "negative" ? -0.7 : 0 });
      }
    } catch { /* recap works without insights */ }
    if (slides.length) setStory(slides);
  };

  return (
    <PullToRefresh onRefresh={refresh}>
      {story && <DayStory slides={story} onClose={() => setStory(null)} />}
      <div className="kairo-rise mt-3 px-1">
        <div className="text-[28px] font-extrabold leading-tight tracking-tight">
          {me.user.first_name ? `Привет, ${me.user.first_name}` : "Мой канал"}
        </div>
        <div className="mt-0.5 text-sm font-medium text-muted">Сводка канала</div>
      </div>

      {!connected && <ConnectCard me={me} />}

      {me.channel && !data && !err && <div className="mt-10 flex justify-center"><Spinner /></div>}
      {err && <Card className="mt-5"><p className="text-sm text-bad">{err}</p></Card>}

      {live && <Hero live={live} subs={snap?.hidden_subscriber_count ? null : snap?.subscriber_count ?? null} tz={tz}
        trend={trend} days={days} onPlay={openStory} />}

    </PullToRefresh>
  );
}


type Mode = "views" | "subs" | "likes" | "comments";
const MODES: ReadonlyArray<readonly [Mode, string]> = [["views", "Просмотры"], ["subs", "Подписчики"], ["likes", "Лайки"], ["comments", "Комменты"]];


function Hero({ live, subs, tz, trend, days, onPlay }: {
  live: NonNullable<OverviewResponse["live"]>; subs: string | null; tz: string;
  trend: number | null; days: number; onPlay: () => void;
}) {
  const [mode, setMode] = useState<Mode>("views");
  const wave = useRef<PulseWaveHandle>(null);
  const value: Record<Mode, number | null> = {
    views: live.views, subs: subs === null ? null : Number(subs), likes: live.likes, comments: live.comments,
  };
  const caption: Record<Mode, string> = {
    views: "просмотров всех видео", subs: subs === null ? "скрыты в настройках канала" : "подписчиков, округлённо",
    likes: "лайков на всех видео", comments: "комментариев",
  };
  // How busy the channel is right now: last hour vs the average hour of the last day.
  const perHour = live.views_last_24h ? live.views_last_24h / 24 : null;
  const energy = live.views_last_hour !== null && perHour ? Math.min(1, 0.25 + 0.4 * (live.views_last_hour / perHour)) : 0.45;
  const cycle = () => {
    haptic("tap");
    wave.current?.burst();
    setMode((m) => MODES[(MODES.findIndex(([id]) => id === m) + 1) % MODES.length][0]);
  };
  const v = value[mode];

  return (
    <div className="relative -mx-4 px-4">
      <button onClick={cycle} aria-label="Сменить показатель"
        className="relative -mx-4 mt-1 flex h-[380px] w-[calc(100%+2rem)] items-center justify-center overflow-x-clip transition active:scale-[0.98]">
        <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <PulseWave ref={wave} size={460} energy={energy} mood={trend === null ? 0 : Math.max(-1, Math.min(1, trend / 30))} />
        </div>
        <div key={mode} className="kairo-pop relative text-center text-[#1a1020]">
          <div className="text-[11px] font-extrabold tracking-[0.2em] opacity-70">ПУЛЬС КАНАЛА</div>
          <div className="tabular mt-1 text-[48px] font-extrabold leading-none tracking-tight">
            {v === null ? "—" : <CountUp value={v} fmt={compact} />}
          </div>
          <div className="mx-auto mt-2 w-fit rounded-full bg-black/10 px-3 py-1 text-xs font-bold">{caption[mode]}</div>
        </div>
      </button>
      <div className="relative mt-1 flex items-center justify-center gap-2 text-xs font-bold">
        {live.views_last_hour !== null ? (
          <span className="inline-flex items-center gap-2 rounded-full bg-text/10 px-3 py-1.5 backdrop-blur">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-pink opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-pink" />
            </span>
            {signed(live.views_last_hour)} за час
          </span>
        ) : null}
        {live.views_last_24h !== null && (
          <span className="rounded-full bg-text/10 px-3 py-1.5 backdrop-blur">{signed(live.views_last_24h)} за 24 ч</span>
        )}
        {trend !== null && (
          <span className={`rounded-full px-3 py-1.5 backdrop-blur ${trend >= 0 ? "bg-good/15 text-good" : "bg-bad/15 text-bad"}`}>
            {trend >= 0 ? "▲" : "▼"} {Math.abs(trend).toFixed(0)}% · {days} дн
          </span>
        )}
      </div>
      <button onClick={onPlay}
        className="relative mx-auto mt-4 flex items-center gap-3 rounded-full bg-ink py-2 pl-2 pr-5 text-on-ink transition active:scale-95">
        <span className="kairo-gradient flex h-9 w-9 items-center justify-center rounded-full text-white">
          <Icon name="play" size={16} fill />
        </span>
        <span className="text-[15px] font-extrabold">Итоги дня</span>
      </button>
      <Pills fill className="relative mt-5" items={MODES} value={mode}
        onChange={(m) => { wave.current?.burst(); setMode(m); }} />
      <div className="relative mt-2 text-center text-[11px] text-muted">
        Нажмите на волну · обновлено {dateTime(live.captured_at, tz)}
      </div>
      {(live.views_last_hour === null || live.views_last_24h === null) && (
        <p className="relative mt-2 px-1 text-center text-[11px] text-muted">
          Прирост появится, когда накопится история снимков (каждые 10 минут для свежих видео).
        </p>
      )}
    </div>
  );
}

/** Pull the page down to refresh; the indicator is a small spinning wave. Works on the app's scroll container. */
function PullToRefresh({ onRefresh, children }: { onRefresh: () => Promise<void>; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [pull, setPullState] = useState(0);
  const pullRef = useRef(0);
  const setPull = (v: number) => { pullRef.current = v; setPullState(v); };
  const [busy, setBusy] = useState(false);
  const start = useRef<number | null>(null);
  const TRIGGER = 72;

  useEffect(() => {
    const el = root.current;
    const scroller = el?.parentElement;
    if (!el || !scroller) return;
    const down = (e: TouchEvent) => { start.current = scroller.scrollTop <= 0 && !busy ? e.touches[0].clientY : null; };
    const move = (e: TouchEvent) => {
      if (start.current === null) return;
      const dy = e.touches[0].clientY - start.current;
      if (dy <= 0) { setPull(0); return; }
      if (e.cancelable) e.preventDefault();
      setPull(Math.min(120, dy * 0.45));
    };
    const up = async () => {
      if (start.current === null) return;
      start.current = null;
      if (pullRef.current >= TRIGGER) {
        haptic("success");
        setBusy(true);
        setPull(56);
        void onRefresh().finally(() => { setBusy(false); setPull(0); });
      } else setPull(0);
    };
    el.addEventListener("touchstart", down, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", up);
    el.addEventListener("touchcancel", up);
    return () => {
      el.removeEventListener("touchstart", down);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", up);
      el.removeEventListener("touchcancel", up);
    };
  }, [onRefresh, busy]);

  const k = Math.min(1, pull / TRIGGER);
  return (
    <div ref={root} className="relative">
      <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center" style={{ height: pull, opacity: k }}>
        <div className={`mt-3 h-8 w-8 rounded-full border-[3px] border-text/15 border-t-pink border-r-violet ${busy ? "animate-spin" : ""}`}
          style={{ transform: `scale(${0.5 + k * 0.5}) rotate(${pull * 4}deg)` }} />
      </div>
      <div style={{ transform: `translateY(${pull}px)`, transition: start.current === null ? "transform .35s cubic-bezier(.2,.8,.2,1)" : "none" }}>
        {children}
      </div>
    </div>
  );
}
