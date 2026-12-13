import { useEffect, useState } from "react";
import { ApiError, apiGet, type MeResponse, type OverviewResponse, type PeriodTotals } from "../lib/api";
import { duration, num, pctChange, shortDate, signed } from "../lib/format";
import { Card, MetricTile, Pills, SectionTitle, Spinner } from "../design/ui";
import { DailyBars } from "../design/DailyBars";

const PERIODS = [7, 28, 90] as const;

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

/** Разделы → Аналитика: channel totals for a period, compared with the previous one, plus daily views. */
export function Stats({ me }: { me: MeResponse }) {
  const [days, setDays] = useState<(typeof PERIODS)[number]>(28);
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!me.channel) return;
    const ac = new AbortController();
    setErr(null);
    apiGet<OverviewResponse>(`/overview?days=${days}`, { signal: ac.signal })
      .then(setData)
      .catch((e) => { if (!ac.signal.aborted) setErr(e instanceof ApiError ? e.message : "Ошибка загрузки"); });
    return () => ac.abort();
  }, [days, me.channel]);

  const cur = data?.current;
  const prev = data?.previous;
  return (
    <div>
      <div className="mt-3 px-1 text-[28px] font-extrabold tracking-tight">Аналитика</div>
      {err && <Card className="mt-5"><p className="text-sm text-bad">{err}</p></Card>}
      {!data && !err && <div className="mt-10 flex justify-center"><Spinner /></div>}
      {data && (
        <>
          <div className="mt-4" />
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
    </div>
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
