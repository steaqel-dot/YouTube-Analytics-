import { useEffect, useState } from "react";
import { ApiError, apiGet, type VideoDetail as Detail } from "../lib/api";
import { duration, num } from "../lib/format";
import { Spinner } from "../design/ui";
import { DailyBars } from "../design/DailyBars";
import { LineChart } from "../design/LineChart";

export function VideoDetail({ videoId, tz }: { videoId: string; tz: string }) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    apiGet<Detail>(`/videos/${encodeURIComponent(videoId)}`, { signal: ac.signal })
      .then(setD).catch((e) => { if (!ac.signal.aborted) setErr(e instanceof ApiError ? e.message : "Ошибка"); });
    return () => ac.abort();
  }, [videoId]);
  if (err) return <p className="mt-3 text-sm text-bad">{err}</p>;
  if (!d) return <div className="mt-4 flex justify-center"><Spinner /></div>;

  const snaps = d.snapshots.filter((s) => s.views !== null).map((s) => ({ x: new Date(s.at).getTime(), y: s.views as number }));
  const ret = d.retention.filter((r) => r.y !== null).map((r) => ({ x: r.x, y: (r.y as number) * 100 }));
  const dur = d.video.duration_seconds;
  const hasDaily = d.daily.some((p) => p.views);
  const fmtTime = (t: number) => new Intl.DateTimeFormat("ru-RU", { timeZone: tz, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(t));

  return (
    <div className="mt-3 space-y-4 border-t border-line pt-3">
      <div>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Рост просмотров</div>
        {snaps.length >= 2
          ? <LineChart points={snaps} fmtX={fmtTime} fmtY={(y) => `${num(y)} просмотров`} />
          : <p className="text-sm text-muted">Нужно минимум два снимка — они делаются каждые 10 минут.</p>}
      </div>
      <div>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Удержание аудитории</div>
        {ret.length >= 2 ? (
          <>
            <LineChart points={ret} yMax={Math.max(100, ...ret.map((p) => p.y)) * 1.05} refY={100} refLabel="100%"
              fmtX={(x) => dur ? `${duration(x * dur)} (${Math.round(x * 100)}%)` : `${Math.round(x * 100)}% ролика`}
              fmtY={(y) => `${y.toFixed(0)}% зрителей`} />
            <p className="mt-1 text-[11px] text-muted">
              Доля зрителей, которые смотрят этот момент. Больше 100% — момент пересматривают.
            </p>
          </>
        ) : (
          <p className="text-sm text-muted">
            YouTube пока не отдал кривую удержания: она появляется через 1–3 дня и только при достаточном числе просмотров.
          </p>
        )}
      </div>
      <div>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Просмотры по дням (Analytics)</div>
        {hasDaily
          ? <DailyBars unit="просмотров" points={d.daily.map((p) => ({ date: p.date, value: p.views, final: p.is_final }))} />
          : <p className="text-sm text-muted">Дневная аналитика появится через 1–3 дня после публикации.</p>}
      </div>
    </div>
  );
}
