import { useEffect, useState, type ReactNode } from "react";
import { ApiError, apiGet, type MeResponse, type VideoDetail, type VideoRow } from "../lib/api";
import { compact, dateTime, duration, num, signed } from "../lib/format";
import { haptic, openExternal } from "../lib/telegram";
import { Card, SectionTitle, Spinner } from "../design/ui";
import { DailyBars } from "../design/DailyBars";
import { LineChart } from "../design/LineChart";
import { Icon } from "../design/icons";

const TYPE: Record<string, string> = { short: "Shorts", video: "Видео", live: "Эфир", premiere: "Премьера" };

/** Full page for one video: cover, counters, growth, retention and daily analytics. */
export function VideoPage({ me, videoId }: { me: MeResponse; videoId: string }) {
  const tz = me.settings.timezone;
  const [row, setRow] = useState<VideoRow | null | undefined>(undefined);
  const [d, setD] = useState<VideoDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    setRow(undefined); setD(null); setErr(null);
    apiGet<{ videos: VideoRow[] }>("/videos", { signal: ac.signal })
      .then((r) => setRow(r.videos.find((v) => v.video_id === videoId) ?? null)).catch(() => setRow(null));
    apiGet<VideoDetail>(`/videos/${encodeURIComponent(videoId)}`, { signal: ac.signal })
      .then(setD).catch((e) => { if (!ac.signal.aborted) setErr(e instanceof ApiError ? e.message : "Ошибка загрузки"); });
    return () => ac.abort();
  }, [videoId]);

  if (err && !row) return <Card className="mt-5"><p className="text-sm text-bad">{err}</p></Card>;
  if (row === undefined && !d) return <div className="mt-16 flex justify-center"><Spinner /></div>;

  const title = row?.title ?? d?.video.title ?? "Видео";
  const published = row?.published_at ?? d?.video.published_at ?? null;
  const dur = row?.duration_seconds ?? d?.video.duration_seconds ?? null;
  const daily = d?.daily ?? [];
  const sum = (k: "views" | "minutes" | "subs") => daily.some((p) => p[k] !== null) ? daily.reduce((s, p) => s + (p[k] ?? 0), 0) : null;
  const minutes = sum("minutes"), subs = sum("subs");
  const engagement = row?.view_count ? ((row.like_count ?? 0) + (row.comment_count ?? 0)) / row.view_count * 100 : null;

  return (
    <div className="pb-4">
      {/* Cover, music-app "now playing" style: blurred artwork behind, sharp artwork in front. */}
      <div className="relative -mx-4 -mt-2 overflow-hidden px-4 pb-5 pt-3">
        {row?.thumb && <img src={row.thumb} alt="" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-50 blur-3xl" />}
        <div className="absolute inset-0 bg-gradient-to-b from-transparent to-bg" />
        <div className="kairo-pop relative mx-auto aspect-video w-full overflow-hidden rounded-[20px] shadow-2xl">
          {row?.thumb ? <img src={row.thumb} alt="" className="h-full w-full object-cover" /> : <div className="kairo-gradient h-full w-full" />}
          {dur !== null && (
            <span className="tabular absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs font-bold text-white">{duration(dur)}</span>
          )}
        </div>
        <div className="relative mt-4 text-[22px] font-extrabold leading-tight tracking-tight">{title}</div>
        <div className="relative mt-1 text-sm text-muted">
          {[row && TYPE[row.content_type], published && dateTime(published, tz), row?.privacy_status && row.privacy_status !== "public" && row.privacy_status]
            .filter(Boolean).join(" · ")}
        </div>
        <button onClick={() => { haptic("tap"); openExternal(`https://youtu.be/${encodeURIComponent(videoId)}`); }}
          className="relative mt-4 flex items-center gap-2 rounded-full bg-ink py-2.5 pl-2.5 pr-5 text-[15px] font-bold text-on-ink active:scale-95">
          <span className="kairo-gradient flex h-8 w-8 items-center justify-center rounded-full text-white"><Icon name="play" size={14} fill /></span>
          Открыть на YouTube
        </button>
      </div>

      <SectionTitle>Сейчас</SectionTitle>
      <div className="grid grid-cols-3 gap-2">
        <Tile label="Просмотры" value={num(row?.view_count)} big />
        <Tile label="За час" value={signed(row?.views_1h)} good={(row?.views_1h ?? 0) > 0} />
        <Tile label="За 24 ч" value={signed(row?.views_24h)} good={(row?.views_24h ?? 0) > 0} />
        <Tile label="Лайки" value={compact(row?.like_count)} />
        <Tile label="Комментарии" value={compact(row?.comment_count)} />
        <Tile label="Вовлечённость" value={engagement === null ? null : `${engagement.toFixed(1).replace(".", ",")}%`} />
      </div>
      <p className="mt-2 px-1 text-[11px] text-muted">Счётчики YouTube Data API, свежие видео обновляются каждые 10 минут.</p>

      <SectionTitle hint="YouTube Analytics, 28 дн">Аналитика</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Tile label="Просмотры за 28 дн" value={num(row?.views_28)} />
        <Tile label="Досмотр в среднем" value={row?.avg_pct == null ? null : `${row.avg_pct.toFixed(1).replace(".", ",")}%`} />
        <Tile label="Время просмотра, ч" value={minutes === null ? null : num(Math.round(minutes / 6) / 10)} />
        <Tile label="Подписки с видео" value={subs === null ? null : signed(subs)} good={(subs ?? 0) > 0} />
      </div>
      <p className="mt-2 px-1 text-[11px] text-muted">Analytics приходит с задержкой 1–3 дня; «—» значит, что данных ещё нет.</p>

      {!d && !err && <div className="mt-8 flex justify-center"><Spinner /></div>}
      {err && <Card className="mt-5"><p className="text-sm text-bad">{err}</p></Card>}
      {d && <Charts d={d} tz={tz} />}
    </div>
  );
}

function Tile({ label, value, big = false, good = false }: { label: string; value: string | null; big?: boolean; good?: boolean }) {
  return (
    <div className="rounded-[16px] bg-surface px-3 py-2.5">
      <div className="truncate text-[11px] font-medium text-muted">{label}</div>
      <div className={`tabular mt-0.5 truncate font-extrabold tracking-tight ${big ? "text-[19px]" : "text-[17px]"} ${good ? "text-good" : ""}`}>
        {value ?? <span className="text-muted/50">—</span>}
      </div>
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <SectionTitle>{title}</SectionTitle>
      <Card>{children}</Card>
    </>
  );
}

function Charts({ d, tz }: { d: VideoDetail; tz: string }) {
  const snaps = d.snapshots.filter((s) => s.views !== null).map((s) => ({ x: new Date(s.at).getTime(), y: s.views as number }));
  const ret = d.retention.filter((r) => r.y !== null).map((r) => ({ x: r.x, y: (r.y as number) * 100 }));
  const dur = d.video.duration_seconds;
  const hasDaily = d.daily.some((p) => p.views);
  const fmtTime = (t: number) => new Intl.DateTimeFormat("ru-RU", { timeZone: tz, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(t));
  const muted = "text-sm text-muted";
  return (
    <>
      <Block title="Рост просмотров">
        {snaps.length >= 2
          ? <LineChart points={snaps} fmtX={fmtTime} fmtY={(y) => `${num(y)} просмотров`} />
          : <p className={muted}>Нужно минимум два снимка — они делаются каждые 10 минут.</p>}
      </Block>
      <Block title="Удержание аудитории">
        {ret.length >= 2 ? (
          <>
            <LineChart points={ret} yMax={Math.max(100, ...ret.map((p) => p.y)) * 1.05} refY={100} refLabel="100%"
              fmtX={(x) => dur ? `${duration(x * dur)} (${Math.round(x * 100)}%)` : `${Math.round(x * 100)}% ролика`}
              fmtY={(y) => `${y.toFixed(0)}% зрителей`} />
            <p className="mt-1 text-[11px] text-muted">Доля зрителей, которые смотрят этот момент. Больше 100% — момент пересматривают.</p>
          </>
        ) : (
          <p className={muted}>YouTube пока не отдал кривую удержания: она появляется через 1–3 дня и только при достаточном числе просмотров.</p>
        )}
      </Block>
      <Block title="Просмотры по дням">
        {hasDaily
          ? <DailyBars unit="просмотров" points={d.daily.map((p) => ({ date: p.date, value: p.views, final: p.is_final }))} />
          : <p className={muted}>Дневная аналитика появится через 1–3 дня после публикации.</p>}
      </Block>
    </>
  );
}
