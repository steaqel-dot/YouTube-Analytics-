import { useEffect, useState } from "react";
import { type AnalystResponse, ApiError, apiGet, type Forecast, type MeResponse } from "../lib/api";
import { compact, dateTime, num } from "../lib/format";
import { Badge, Card, SectionTitle, Spinner } from "../design/ui";
import { ForecastChart } from "../design/ForecastChart";

const toneMeta = {
  positive: { icon: "▲", label: "Рост", cls: "text-good" },
  negative: { icon: "▼", label: "Спад", cls: "text-bad" },
  neutral: { icon: "●", label: "Факт", cls: "text-[#ffc2dc]" },
} as const;

const statusMeta = {
  fired: { label: "есть вывод", tone: "accent" },
  quiet: { label: "без изменений", tone: "neutral" },
  insufficient: { label: "мало данных", tone: "warn" },
} as const;

const METRIC_TITLE: Record<Forecast["metric"], string> = {
  views_cumulative: "Просмотры видео",
  views_daily: "Просмотры канала в день",
  subscribers: "Подписчики",
};
const MODEL_TITLE: Record<string, string> = {
  log_growth: "затухающий рост (лог-кривая)",
  holt_damped: "Хольт с затухающим трендом",
  linear_trend: "линейный тренд",
};

function ForecastCard({ f, tz }: { f: Forecast; tz: string }) {
  const daily = f.metric !== "views_cumulative";
  const toX = (s: string) => new Date(s.length === 10 ? s + "T12:00:00Z" : s).getTime();
  const actual = f.actual.map((p) => ({ x: toX(p.x), y: p.y }));
  const forecast = f.points.map((p) => ({ x: toX(p.at ?? p.date ?? ""), y: p.y, lo: p.lo, hi: p.hi }))
    .filter((p) => !Number.isNaN(p.x));
  const fmtX = (x: number) => new Intl.DateTimeFormat("ru-RU", daily
    ? { day: "numeric", month: "short", timeZone: tz }
    : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: tz }).format(new Date(x));
  const end = f.points[f.points.length - 1];
  return (
    <Card className="mb-3">
      <div className="text-[15px] font-semibold leading-snug">{f.title ?? METRIC_TITLE[f.metric]}</div>
      <div className="mb-2 text-xs text-muted">
        {METRIC_TITLE[f.metric]} · модель: {MODEL_TITLE[f.model] ?? f.model}
      </div>
      {end && (
        <div className="mb-2 text-sm">
          {f.metric === "views_daily" ? "Сумма за 28 дней: " : "Через " + (f.metric === "subscribers" ? "30 дней" : "28 дней после публикации") + ": "}
          <span className="tabular font-semibold">
            ≈ {num(f.metric === "views_daily" ? f.points.reduce((s, p) => s + p.y, 0) : end.y)}
          </span>
          {f.metric !== "views_daily" && <span className="tabular text-muted"> ({num(end.lo)} – {num(end.hi)})</span>}
        </div>
      )}
      <ForecastChart actual={actual} forecast={forecast} fmtX={fmtX} fmtY={(y) => compact(y) ?? "—"} />
      <p className="mt-2 text-[11px] leading-snug text-muted">
        Обучено на данных {f.training_from} – {f.training_to}.{" "}
        {f.backtest_mape !== null
          ? <>Ошибка на проверке по прошлым данным: <span className="tabular">{Math.round(f.backtest_mape * 100)}%</span>.</>
          : "Проверка точности пока невозможна — мало истории."}{" "}
        Это ориентир, а не обещание: модель не знает о будущих рекомендациях YouTube и новых видео.
      </p>
    </Card>
  );
}

export function Analyst({ me }: { me: MeResponse }) {
  const [data, setData] = useState<AnalystResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);
  const tz = me.settings.timezone;

  useEffect(() => {
    const ac = new AbortController();
    apiGet<AnalystResponse>("/analyst", { signal: ac.signal })
      .then(setData)
      .catch((e) => !ac.signal.aborted && setError(e instanceof ApiError ? e.message : String(e)));
    return () => ac.abort();
  }, []);

  if (error) return <Card className="mt-4 text-sm text-bad">{error}</Card>;
  if (!data) return <div className="flex justify-center py-16"><Spinner /></div>;
  const run = data.run;
  const counts = run ? {
    fired: run.rules.filter((r) => r.status === "fired").length,
    insufficient: run.rules.filter((r) => r.status === "insufficient").length,
  } : null;

  return (
    <div className="pb-4">
      <div className="mt-2 px-1">
        <h1 className="mt-1 text-[28px] font-extrabold tracking-tight">Аналитик</h1>
        <p className="mt-1 text-xs leading-snug text-muted">
          Правила и статистика по вашим реальным данным, без платного ИИ. Каждый вывод показывает, на чём он основан.
          {run && <> Обновлено {dateTime(run.generated_at, tz)}.</>}
        </p>
      </div>

      <SectionTitle hint={counts ? `${run!.insights.length} выводов` : undefined}>Наблюдения</SectionTitle>
      {!run && <Card className="text-sm text-muted">Аналитик ещё не запускался. Он работает каждый час автоматически.</Card>}
      {run && run.insights.length === 0 && (
        <Card className="text-sm leading-snug text-muted">
          Пока нечего сказать уверенно: истории мало. Что именно нужно каждому правилу — в списке проверок ниже.
        </Card>
      )}
      {run?.insights.map((i, k) => {
        const t = toneMeta[i.tone] ?? toneMeta.neutral;
        return (
          <Card key={k} className="mb-2">
            <div className="flex items-start gap-3">
              <span className={`mt-0.5 text-sm ${t.cls}`} aria-label={t.label}>{t.icon}</span>
              <div className="min-w-0">
                <div className="text-[15px] font-semibold leading-snug">{i.title}</div>
                <div className="mt-1 text-sm leading-snug text-muted">{i.body}</div>
              </div>
            </div>
          </Card>
        );
      })}

      {run && (
        <>
          <button className="mt-2 w-full px-1 text-left text-sm text-[#ffc2dc]" onClick={() => setShowRules((v) => !v)}>
            Проверки: {run.rules.length} · с выводом {counts!.fired} · мало данных {counts!.insufficient} {showRules ? "▲" : "▼"}
          </button>
          {showRules && (
            <Card className="mt-2">
              {run.rules.map((r) => (
                <div key={r.id} className="border-b border-line py-2 last:border-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm">{r.label}</span>
                    <Badge tone={statusMeta[r.status].tone}>{statusMeta[r.status].label}</Badge>
                  </div>
                  {r.reason && <div className="mt-0.5 text-[11px] leading-snug text-muted">{r.reason}</div>}
                </div>
              ))}
            </Card>
          )}
        </>
      )}

      <SectionTitle>Прогнозы</SectionTitle>
      {data.forecasts.length === 0 ? (
        <Card className="text-sm leading-snug text-muted">
          Прогнозов пока нет: для видео нужно ≥ 8 снимков за ≥ 6 часов, для подписчиков — 2 суток истории,
          для канала — 28 дней аналитики. Они появятся сами, как только данных станет достаточно.
        </Card>
      ) : (
        data.forecasts.map((f) => <ForecastCard key={`${f.target_scope}:${f.target_id}:${f.metric}`} f={f} tz={tz} />)
      )}
    </div>
  );
}
