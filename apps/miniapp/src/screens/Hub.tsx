import { useEffect, useState, type ReactNode } from "react";
import { apiGet, type AnalystResponse, type AudienceResponse, type MeResponse, type OverviewResponse, type ReportsResponse, type VideoRow } from "../lib/api";
import { compact, pctChange } from "../lib/format";
import { haptic } from "../lib/telegram";
import { Card } from "../design/ui";
import { Icon } from "../design/icons";

export type Section = "content" | "stats" | "audience" | "analyst" | "reports";
export const SECTION_TITLE: Record<Section, string> = { content: "Видео", stats: "Аналитика", audience: "Аудитория", analyst: "Аналитик", reports: "Отчёты" };

const regionName = (() => {
  try { const dn = new Intl.DisplayNames(["ru"], { type: "region" }); return (c: string) => dn.of(c) ?? c; }
  catch { return (c: string) => c; }
})();

/** Fetch quietly: a card without a live hint still works. */
function useQuiet<T>(path: string | null): T | null {
  const [v, setV] = useState<T | null>(null);
  useEffect(() => {
    if (!path) return;
    const ac = new AbortController();
    apiGet<T>(path, { signal: ac.signal }).then(setV).catch(() => {});
    return () => ac.abort();
  }, [path]);
  return v;
}

/** «Разделы»: everything beyond the home screen, as big music-app style cards. */
export function Hub({ me, open }: { me: MeResponse; open: (s: Section) => void }) {
  const on = !!me.channel;
  const videos = useQuiet<{ videos: VideoRow[] }>(on ? "/videos" : null);
  const audience = useQuiet<AudienceResponse>(on ? "/audience?period=28" : null);
  const analyst = useQuiet<AnalystResponse>(on ? "/analyst" : null);
  const reports = useQuiet<ReportsResponse>(on ? "/reports" : null);
  const overview = useQuiet<OverviewResponse>(on ? "/overview?days=28" : null);
  const statsHint = (() => {
    const c = overview?.current?.views, p = overview?.previous?.views;
    if (c === null || c === undefined) return null;
    const ch = pctChange(c, p);
    return `${compact(c)} просмотров за 28 дн${ch === null ? "" : ` · ${ch >= 0 ? "▲" : "▼"} ${Math.abs(ch).toFixed(0)}%`}`;
  })();

  const live = (videos?.videos ?? []).filter((v) => !v.removed_at);
  const top = [...live].sort((a, b) => (b.view_count ?? -1) - (a.view_count ?? -1));
  const country = (() => {
    const rows = audience?.dimensions.country?.rows ?? [];
    const total = rows.reduce((s, r) => s + (r.metrics.views ?? 0), 0);
    const best = [...rows].sort((a, b) => (b.metrics.views ?? 0) - (a.metrics.views ?? 0))[0];
    return best && total > 0 ? `${regionName(best.value)} — ${Math.round(((best.metrics.views ?? 0) / total) * 100)}% зрителей` : null;
  })();
  const insights = analyst?.run?.insights.length ?? null;
  const rs = reports?.settings;
  const reportHint = rs
    ? [rs.report_daily_enabled && `каждый день в ${rs.report_daily_time.slice(0, 5)}`, rs.report_weekly_enabled && "раз в неделю",
      rs.report_monthly_enabled && "раз в месяц"].filter(Boolean).join(", ") || "выключены"
    : null;

  const go = (s: Section) => { haptic("tap"); open(s); };
  if (!on) {
    return (
      <Card className="mt-5">
        <div className="font-semibold">Разделы появятся после подключения</div>
        <p className="mt-2 text-sm text-muted">Подключите YouTube в профиле: после первой синхронизации здесь будут видео, аудитория и выводы.</p>
      </Card>
    );
  }
  return (
    <div>
      <div className="mt-3 px-1 text-[28px] font-extrabold tracking-tight">Разделы</div>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <Tile wide h={156} i={0} onClick={() => go("content")} bg="linear-gradient(140deg,#ff5c8a 0%,#c13cff 100%)"
          title="Видео" sub={live.length ? `${live.length} публикаций · лидер ${compact(top[0]?.view_count) ?? "—"}` : "Все публикации"}
          art={<Collage thumbs={top.slice(0, 3).map((v) => v.thumb)} />} />
        <Tile h={150} i={1} onClick={() => go("stats")} bg="linear-gradient(140deg,#22c55e 0%,#0ea5e9 100%)"
          title="Аналитика" sub={statsHint ?? "Итоги за период"} art={<Spark />} />
        <Tile h={150} i={2} onClick={() => go("audience")} bg="linear-gradient(140deg,#3b82f6 0%,#22d3ee 100%)"
          title="Аудитория" sub={country ?? "Кто смотрит и откуда"} art={<Bars />} />
        <Tile h={150} i={3} onClick={() => go("analyst")} bg="linear-gradient(140deg,#8b5cf6 0%,#3b82f6 100%)"
          title="Аналитик" sub={insights !== null ? `${insights} ${plural(insights, "вывод", "вывода", "выводов")} и прогнозы` : "Выводы и прогнозы"}
          art={<BigIcon name="analyst" fill />} />
        <Tile h={150} i={4} onClick={() => go("reports")} bg="linear-gradient(140deg,#ffb36b 0%,#ff5c8a 100%)"
          title="Отчёты" sub={reportHint ? `В Telegram: ${reportHint}` : "Сводки в Telegram"} art={<BigIcon name="overview" />} />
      </div>
    </div>
  );
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
}

function Tile({ title, sub, bg, art, onClick, wide = false, h, i }: {
  title: string; sub: string; bg: string; art: ReactNode; onClick: () => void; wide?: boolean; h: number; i: number;
}) {
  return (
    <button onClick={onClick} style={{ background: bg, height: h, animationDelay: `${i * 60}ms` }}
      className={`kairo-rise relative overflow-hidden rounded-[22px] p-4 text-left text-white transition active:scale-[0.97] ${wide ? "col-span-2" : ""}`}>
      {art}
      <div className="relative text-[21px] font-extrabold leading-tight tracking-tight">{title}</div>
      <div className={`tabular relative mt-1 text-[12.5px] font-semibold leading-snug text-white/85 ${wide ? "max-w-[58%]" : "max-w-[85%]"}`}>{sub}</div>
    </button>
  );
}

/** Three fanned thumbnails (top videos) on the Видео card. */
function Collage({ thumbs }: { thumbs: Array<string | null> }) {
  const t = thumbs.length ? thumbs : [null, null, null];
  return (
    <div className="pointer-events-none absolute bottom-3 right-3 h-[110px] w-[150px]">
      {t.map((src, i) => (
        <div key={i} className="absolute bottom-0 h-[84px] w-[84px] overflow-hidden rounded-[14px] bg-white/25 shadow-xl ring-2 ring-white/40"
          style={{ right: i * 32, transform: `rotate(${(i - 1) * -9}deg) translateY(${i === 1 ? -12 : 0}px)`, zIndex: 3 - i }}>
          {src && <img src={src} alt="" className="h-full w-full object-cover" />}
        </div>
      ))}
    </div>
  );
}

/** Equaliser-style bars on the Аудитория card. */
function Bars() {
  const h = [38, 62, 46, 80, 54, 70];
  return (
    <div className="pointer-events-none absolute bottom-4 right-4 flex items-end gap-1.5">
      {h.map((v, i) => (
        <span key={i} className="kairo-eq w-[7px] rounded-full bg-white/70" style={{ height: v * 0.7, animationDelay: `${i * 0.15}s` }} />
      ))}
    </div>
  );
}

/** Rising line for the Аналитика card. */
function Spark() {
  return (
    <svg className="pointer-events-none absolute bottom-3 right-3" width="96" height="56" viewBox="0 0 96 56" fill="none" aria-hidden>
      <path d="M4 48 L22 36 L36 42 L54 22 L68 28 L90 6" stroke="white" strokeOpacity="0.75" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 48 L22 36 L36 42 L54 22 L68 28 L90 6 L90 56 L4 56 Z" fill="white" fillOpacity="0.15" />
      <circle cx="90" cy="6" r="5" fill="white" />
    </svg>
  );
}

function BigIcon({ name, fill = false }: { name: "analyst" | "overview"; fill?: boolean }) {
  return (
    <span className="pointer-events-none absolute -bottom-4 -right-3 text-white/30">
      <Icon name={name} size={100} fill={fill} />
    </span>
  );
}
