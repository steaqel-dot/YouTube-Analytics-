import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, apiGet, apiPost, type MeResponse, type OverviewResponse, type PeriodTotals } from "../lib/api";
import { compact, dateTime, duration, num, pctChange, shortDate, signed } from "../lib/format";
import { haptic, openExternal } from "../lib/telegram";
import { openVideo } from "../design/NowPlaying";
import { Badge, Button, Card, MetricTile, Pills, SectionTitle, Spinner } from "../design/ui";
import { PulseWave, type PulseWaveHandle } from "../design/PulseWave";
import { CountUp } from "../design/CountUp";
import { DayStory, type StorySlide } from "../design/DayStory";
import { Icon } from "../design/icons";
import type { AnalystResponse } from "../lib/api";
import { DailyBars } from "../design/DailyBars";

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

const PERIODS = [7, 28, 90] as const;
const COVERS = [
  "linear-gradient(135deg,#ff5c8a,#8b5cf6)", "linear-gradient(135deg,#3b82f6,#8b5cf6)",
  "linear-gradient(135deg,#ff8fb1,#ffb36b)", "linear-gradient(135deg,#8b5cf6,#22d3ee)", "linear-gradient(160deg,#ff5c8a,#3b82f6)",
];

function Delta({ cur, prev }: { cur: number | null | undefined; prev: number | null | undefined }) {
  const p = pctChange(cur, prev);
  if (p === null) return null;
  const up = p >= 0;
  return (
    <span className={`text-[11px] font-bold ${up ? "text-good" : "text-bad"}`}>
      {up ? "▲" : "▼"} {Math.abs(p).toFixed(p !== 0 && Math.abs(p) < 10 ? 1 : 0)}%
    </span>
  );
}

function Kpi({ label, value, cur, prev, reason }: {
  label: string; value: string | null; cur?: number | null; prev?: number | null; reason?: string;
}) {
  return (
    <div className="rounded-[20px] bg-surface p-4">
      <div className="text-xs font-medium text-muted">{label}</div>
      {value !== null ? (
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className="tabular text-[22px] font-extrabold tracking-tight">{value}</span>
          <Delta cur={cur} prev={prev} />
        </div>
      ) : (
        <>
          <div className="mt-1 text-[22px] font-extrabold text-surface-2">—</div>
          <div className="mt-1 text-[11px] leading-tight text-muted">{reason ?? "Нет данных"}</div>
        </>
      )}
    </div>
  );
}

function revenueReason(o: OverviewResponse): string | undefined {
  const st = o.availability?.revenue?.status;
  if (st === "requires_scope") return "Не выдано разрешение на финансовые данные";
  if (st === "requires_monetization") return "Канал не в Партнёрской программе — YouTube не отдаёт доход";
  return undefined;
}

export function Overview({ me, onRefresh }: { me: MeResponse; onRefresh?: () => Promise<void> | void }) {
  const connected = me.youtube.status === "active";
  const [days, setDays] = useState<(typeof PERIODS)[number]>(28);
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

      {connected && <SectionCards top={data?.top ?? []} subs={snap?.hidden_subscriber_count ? null : snap?.subscriber_count ?? null} />}

      {data?.top && data.top.length > 0 && (
        <>
          <SectionTitle onMore={() => { window.location.hash = "/content"; }}>Залетевшие видео</SectionTitle>
          <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
            {data.top.map((v, i) => (
              <button key={v.video_id} onClick={() => openVideo(v.video_id)}
                className="kairo-rise w-[148px] shrink-0 text-left" style={{ animationDelay: `${i * 70}ms` }}>
                <div className="relative h-[148px] w-[148px] overflow-hidden rounded-[18px] transition active:scale-95"
                  style={{ background: COVERS[i % COVERS.length] }}>
                  {v.thumb && <img src={v.thumb} alt="" className="h-full w-full object-cover" />}
                  <span className="absolute left-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-extrabold text-white backdrop-blur">
                    #{i + 1}
                  </span>
                </div>
                <div className="mt-2 line-clamp-2 text-[13px] font-semibold leading-snug">{v.title}</div>
                <div className="tabular mt-0.5 text-xs font-medium text-muted">{compact(v.views)} просмотров</div>
              </button>
            ))}
          </div>
        </>
      )}

      {data && (
        <>
          <SectionTitle>Аналитика</SectionTitle>
          <Pills items={PERIODS.map((p) => [p, `${p} дней`] as const)} value={days} onChange={setDays} />
          {data.period && (
            <p className="mb-3 mt-2 px-1 text-[11px] text-muted">
              {shortDate(data.period.start)} – {shortDate(data.period.end)} · сравнение с предыдущими {days} дн.
              YouTube Analytics публикует данные с задержкой 1–3 дня.
            </p>
          )}
          {!data.has_data && (
            <Card><p className="text-sm text-muted">Аналитика ещё загружается. Первые данные появятся в течение 10 минут.</p></Card>
          )}
          {cur && prev && <AnalyticsGrid cur={cur} prev={prev} revenueReason={revenueReason(data)} />}

          {data.series && data.series.length > 0 && (
            <>
              <SectionTitle hint="по дням">Просмотры</SectionTitle>
              <Card>
                {data.series.some((p) => p.views) ? (
                  <DailyBars unit="просмотров"
                    points={data.series.map((p) => ({ date: p.date, value: p.views, final: p.is_final }))} />
                ) : (
                  <p className="text-sm text-muted">
                    За этот период YouTube Analytics пока показывает 0 просмотров. Для свежих видео данные приходят
                    через 1–3 дня — смотрите блок «Сейчас».
                  </p>
                )}
                <p className="mt-2 text-[11px] text-muted">Светлые столбцы — последние 7 дней, YouTube ещё может их уточнить.</p>
              </Card>
            </>
          )}

          <SectionTitle>Охват</SectionTitle>
          <div className="grid grid-cols-2 gap-3">
            <MetricTile label="Показы значков" unavailableReason="Нет в Analytics API; проверим Reporting API на следующем этапе" />
            <MetricTile label="CTR значков" unavailableReason="Нет в Analytics API; проверим Reporting API на следующем этапе" />
          </div>
        </>
      )}
    </PullToRefresh>
  );
}

function AnalyticsGrid({ cur, prev, revenueReason }: { cur: PeriodTotals; prev: PeriodTotals; revenueReason?: string }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Kpi label="Просмотры" value={num(cur.views)} cur={cur.views} prev={prev.views} />
      <Kpi label="Время просмотра, ч" value={cur.watch_hours === null ? null : num(Math.round(cur.watch_hours * 10) / 10)}
        cur={cur.watch_hours} prev={prev.watch_hours} />
      <Kpi label="Подписчики, итог" value={signed(cur.subs_net) ?? null} cur={cur.subs_net} prev={prev.subs_net} />
      <Kpi label="Ср. длительность" value={duration(cur.avg_view_duration_s)} reason="Нет просмотров за период" />
      <Kpi label="Лайки" value={num(cur.likes)} cur={cur.likes} prev={prev.likes} />
      <Kpi label="Поделились" value={num(cur.shares)} cur={cur.shares} prev={prev.shares} />
      <Kpi label="Досмотр, %" value={cur.avg_view_pct === null ? null : `${cur.avg_view_pct.toFixed(1).replace(".", ",")}%`}
        reason="Нет просмотров за период" />
      <Kpi label="Доход, $" value={revenueReason ? null : cur.revenue === null ? null : cur.revenue.toFixed(2)}
        cur={cur.revenue} prev={prev.revenue} reason={revenueReason} />
    </div>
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

/* ---------- Section cards: big music-app style tiles that open the other tabs ---------- */

type TopVideo = NonNullable<OverviewResponse["top"]>[number];

function SectionCards({ top, subs }: { top: TopVideo[]; subs: number | string | null }) {
  const go = (tab: string) => { haptic("tap"); window.location.hash = `/${tab}`; };
  const lead = top[0];
  const cards = [
    {
      tab: "content", title: "Видео", sub: lead?.views ? `Лидер — ${compact(lead.views)} просмотров` : "Все публикации",
      bg: "linear-gradient(140deg,#ff5c8a 0%,#c13cff 100%)", art: <Collage thumbs={top.slice(0, 3).map((v) => v.thumb)} />,
    },
    {
      tab: "audience", title: "Аудитория", sub: subs !== null ? `${compact(Number(subs))} подписчиков` : "Кто смотрит",
      bg: "linear-gradient(140deg,#3b82f6 0%,#22d3ee 100%)", art: <Bars />,
    },
    {
      tab: "analyst", title: "Аналитик", sub: "Выводы и прогнозы",
      bg: "linear-gradient(140deg,#8b5cf6 0%,#3b82f6 100%)", art: <BigIcon name="analyst" />,
    },
    {
      tab: "settings", title: "Отчёты", sub: "Сводки в Telegram",
      bg: "linear-gradient(140deg,#ffb36b 0%,#ff5c8a 100%)", art: <BigIcon name="overview" />,
    },
  ] as const;
  return (
    <div className="mt-6 grid grid-cols-2 gap-3">
      {cards.map((c, i) => (
        <button key={c.tab} onClick={() => go(c.tab)} style={{ background: c.bg, animationDelay: `${i * 60}ms` }}
          className="kairo-rise relative h-[124px] overflow-hidden rounded-[22px] p-3.5 text-left text-white transition active:scale-[0.97]">
          {c.art}
          <div className="relative text-[19px] font-extrabold leading-tight tracking-tight">{c.title}</div>
          <div className="tabular relative mt-0.5 max-w-[80%] text-[12px] font-semibold leading-snug text-white/85">{c.sub}</div>
        </button>
      ))}
    </div>
  );
}

/** Three fanned thumbnails in the corner of the Видео card. */
function Collage({ thumbs }: { thumbs: Array<string | null> }) {
  const t = thumbs.length ? thumbs : [null, null, null];
  return (
    <div className="pointer-events-none absolute -bottom-3 -right-2 h-[78px] w-[110px]">
      {t.map((src, i) => (
        <div key={i} className="absolute bottom-0 h-[58px] w-[58px] overflow-hidden rounded-[12px] bg-white/25 shadow-lg ring-2 ring-white/40"
          style={{ right: i * 24, transform: `rotate(${(i - 1) * -9}deg) translateY(${i === 1 ? -8 : 0}px)`, zIndex: 3 - i }}>
          {src && <img src={src} alt="" className="h-full w-full object-cover" />}
        </div>
      ))}
    </div>
  );
}

/** Little equaliser-style bars for the Аудитория card. */
function Bars() {
  const h = [38, 62, 46, 80, 54, 70];
  return (
    <div className="pointer-events-none absolute bottom-3 right-3 flex items-end gap-1.5">
      {h.map((v, i) => (
        <span key={i} className="kairo-eq w-[7px] rounded-full bg-white/70" style={{ height: v * 0.7, animationDelay: `${i * 0.15}s` }} />
      ))}
    </div>
  );
}

function BigIcon({ name }: { name: "analyst" | "overview" }) {
  return (
    <span className="pointer-events-none absolute -bottom-4 -right-3 text-white/30">
      <Icon name={name} size={96} fill={name === "analyst"} />
    </span>
  );
}
