// Rules-based analyst + forecasts. Reads only stored real data; every insight carries its evidence.
// A rule that lacks data reports "insufficient" with a reason instead of guessing.
import { db } from "./db.ts";
import { fitHolt, fitLogGrowth, linearFit, linPredict, median, pctChange, robustZ } from "./stats.ts";

type Tone = "positive" | "negative" | "neutral";
export interface Insight {
  kind: string;
  tone: Tone;
  title: string;
  body: string;
  evidence: Record<string, unknown>;
}
export interface RuleStatus {
  id: string;
  label: string;
  status: "fired" | "quiet" | "insufficient";
  reason?: string;
}

const nf = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });
const n0 = (x: number) => nf.format(Math.round(x));
const pct = (x: number) => `${x > 0 ? "+" : ""}${Math.round(x * 100)}%`;
const q = (s: unknown) => `«${String(s ?? "без названия")}»`;
const H = 3600_000;

interface Ctx {
  channelId: string;
  insights: Insight[];
  rules: RuleStatus[];
}

function rule(ctx: Ctx, id: string, label: string, found: Insight[] | string) {
  if (typeof found === "string") ctx.rules.push({ id, label, status: "insufficient", reason: found });
  else {
    ctx.rules.push({ id, label, status: found.length ? "fired" : "quiet" });
    ctx.insights.push(...found);
  }
}

// ---------- rules on live snapshots (Data API) ----------

async function videoVelocity(ctx: Ctx) {
  const sql = db();
  const rows = await sql`
    select v.video_id, v.title, s.captured_at, s.view_count
      from kairo.videos v join kairo.video_snapshots s using (video_id)
     where v.removed_at is null and v.published_at > now() - interval '7 days'
       and s.captured_at > now() - interval '7 hours'
     order by v.video_id, s.captured_at`;
  const by = new Map<string, Array<{ t: number; v: number; title: string }>>();
  for (const r of rows) {
    const a = by.get(r.video_id) ?? [];
    a.push({ t: new Date(r.captured_at).getTime(), v: Number(r.view_count), title: r.title });
    by.set(r.video_id, a);
  }
  if (!by.size) return "Нет видео моложе 7 дней со снимками за последние часы.";
  const out: Insight[] = [];
  let fastest: { id: string; title: string; rate: number } | null = null;
  let enough = false;
  for (const [id, s] of by) {
    const last = s[s.length - 1];
    const rateSince = (hours: number) => {
      const ref = [...s].reverse().find((p) => p.t <= last.t - hours * H * 0.92);
      return ref ? (last.v - ref.v) / ((last.t - ref.t) / H) : null;
    };
    const r1 = rateSince(1), r6 = rateSince(6);
    if (r1 !== null && (!fastest || r1 > fastest.rate)) fastest = { id, title: last.title, rate: r1 };
    if (r1 === null || r6 === null) continue;
    enough = true;
    if (r6 > 0 && Math.max(r1, r6) >= 5) {
      const ch = r1 / r6 - 1;
      if (Math.abs(ch) >= 0.3) {
        out.push({
          kind: "video_velocity_change", tone: ch > 0 ? "positive" : "negative",
          title: ch > 0 ? `${q(last.title)} ускоряется` : `${q(last.title)} замедляется`,
          body: `За последний час ${n0(r1)} просм./ч против ${n0(r6)} просм./ч в среднем за 6 часов (${pct(ch)}).`,
          evidence: { source: "video_snapshots", video_id: id, rate_1h: r1, rate_6h: r6 },
        });
      }
    }
  }
  if (fastest && fastest.rate >= 1) {
    out.push({
      kind: "video_fastest", tone: "neutral",
      title: `Быстрее всех сейчас растёт ${q(fastest.title)}`,
      body: `${n0(fastest.rate)} просмотров в час за последний час (публичный счётчик YouTube).`,
      evidence: { source: "video_snapshots", video_id: fastest.id, rate_1h: fastest.rate },
    });
  }
  if (!enough && !out.length) return "Нужна история снимков хотя бы за 6 часов.";
  return out;
}

async function subscribers24h(ctx: Ctx) {
  const [r] = await db()`
    with cur as (select subscriber_count, captured_at from kairo.channel_snapshots
                  where channel_id = ${ctx.channelId} order by captured_at desc limit 1),
         ago as (select subscriber_count from kairo.channel_snapshots
                  where channel_id = ${ctx.channelId} and captured_at <= now() - interval '23 hours 30 minutes'
                  order by captured_at desc limit 1)
    select cur.subscriber_count as now, ago.subscriber_count as before from cur left join ago on true`;
  if (!r || r.before === null || r.before === undefined) return "Нужна история снимков канала хотя бы за сутки.";
  const d = Number(r.now) - Number(r.before);
  if (d === 0) return [];
  return [{
    kind: "subscribers_24h", tone: d > 0 ? "positive" : "negative",
    title: `Подписчики за сутки: ${d > 0 ? "+" : ""}${n0(d)}`,
    body: `Было ${n0(Number(r.before))}, сейчас ${n0(Number(r.now))} (публичный счётчик YouTube).`,
    evidence: { source: "channel_snapshots", now: Number(r.now), before: Number(r.before) },
  }] as Insight[];
}

// ---------- rules on daily analytics (Analytics API, 1–3 day lag) ----------

interface Day { date: string; views: number; minutes: number; gained: number; lost: number; final: boolean }

async function channelDays(ctx: Ctx): Promise<Day[]> {
  const rows = await db()`
    select date::text, views, estimated_minutes_watched, subscribers_gained, subscribers_lost, is_final
      from kairo.channel_daily where channel_id = ${ctx.channelId} and views is not null
     order by date desc limit 120`;
  return rows.reverse().map((r) => ({
    date: r.date, views: Number(r.views), minutes: Number(r.estimated_minutes_watched ?? 0),
    gained: Number(r.subscribers_gained ?? 0), lost: Number(r.subscribers_lost ?? 0), final: r.is_final,
  }));
}

function dailyAnomaly(days: Day[]): Insight[] | string {
  if (days.length < 15) return "Нужно хотя бы 15 дней аналитики.";
  const last = days[days.length - 1];
  const base = days.slice(-29, -1).map((d) => d.views);
  if (base.filter((v) => v > 0).length < 14) return "В базовом периоде (28 дней) меньше 14 дней с просмотрами.";
  const z = robustZ(last.views, base);
  const med = median(base);
  if (z === null || Math.abs(z) < 3 || Math.abs(last.views - med) < 20) return [];
  return [{
    kind: "daily_anomaly", tone: z > 0 ? "positive" : "negative",
    title: z > 0 ? `Всплеск просмотров ${last.date}` : `Провал просмотров ${last.date}`,
    body: `${n0(last.views)} просмотров при обычных ~${n0(med)} в день (медиана 28 дней)` +
      (last.final ? "." : ". Данные за этот день ещё могут уточниться."),
    evidence: { source: "channel_daily", date: last.date, views: last.views, median_28d: med, robust_z: z },
  }];
}

function weekOverWeek(days: Day[]): Insight[] | string {
  if (days.length < 14) return "Нужно хотя бы 14 дней аналитики.";
  const cur = days.slice(-7), prev = days.slice(-14, -7);
  const sum = (a: Day[], f: (d: Day) => number) => a.reduce((s, d) => s + f(d), 0);
  const out: Insight[] = [];
  const checks: Array<[string, string, (d: Day) => number, number, (x: number) => string]> = [
    ["views", "Просмотры", (d) => d.views, 50, n0],
    ["watch_hours", "Время просмотра", (d) => d.minutes / 60, 1, (x) => `${x.toFixed(1).replace(".", ",")} ч`],
  ];
  for (const [key, label, f, floor, fmt] of checks) {
    const c = sum(cur, f), p = sum(prev, f);
    const ch = pctChange(c, p);
    if (p < floor || ch === null || Math.abs(ch) < 0.2) continue;
    out.push({
      kind: `wow_${key}`, tone: ch > 0 ? "positive" : "negative",
      title: `${label} за 7 дней: ${pct(ch)}`,
      body: `${fmt(c)} против ${fmt(p)} за предыдущие 7 дней (${cur[0].date} – ${cur[6].date}).`,
      evidence: { source: "channel_daily", metric: key, current: c, previous: p, from: cur[0].date, to: cur[6].date },
    });
  }
  return out;
}

function subConversion(days: Day[]): Insight[] | string {
  if (days.length < 56) return "Нужно 56 дней аналитики (два периода по 28).";
  const cur = days.slice(-28), prev = days.slice(-56, -28);
  const v = (a: Day[]) => a.reduce((s, d) => s + d.views, 0);
  const g = (a: Day[]) => a.reduce((s, d) => s + d.gained, 0);
  if (v(cur) < 500 || v(prev) < 500) return "Нужно хотя бы 500 просмотров в каждом 28-дневном периоде.";
  const rc = (g(cur) / v(cur)) * 1000, rp = (g(prev) / v(prev)) * 1000;
  const ch = pctChange(rc, rp);
  if (ch === null || Math.abs(ch) < 0.25) return [];
  return [{
    kind: "sub_conversion", tone: ch > 0 ? "positive" : "negative",
    title: `Конверсия в подписки ${ch > 0 ? "выросла" : "упала"} (${pct(ch)})`,
    body: `${rc.toFixed(1).replace(".", ",")} подписки на 1000 просмотров за 28 дней против ${rp.toFixed(1).replace(".", ",")} ранее.`,
    evidence: { source: "channel_daily", per_1000_current: rc, per_1000_previous: rp },
  }];
}

async function launchVsTypical(): Promise<Insight[] | string> {
  const rows = await db()`
    select v.video_id, v.title, v.published_at, sum(d.views)::bigint as views7, count(*)::int as days
      from kairo.videos v join kairo.video_daily d using (video_id)
     where v.removed_at is null and v.published_at is not null
       and d.date between (v.published_at at time zone 'America/Los_Angeles')::date
                      and (v.published_at at time zone 'America/Los_Angeles')::date + 6
     group by v.video_id, v.title, v.published_at
    having count(*) >= 7 and bool_and(d.views is not null)
     order by v.published_at desc`;
  if (rows.length < 4) return "Нужно минимум 4 видео с полными данными за первые 7 дней.";
  const [latest, ...others] = rows;
  const med = median(others.slice(0, 20).map((r) => Number(r.views7)));
  if (med <= 0) return [];
  const ratio = Number(latest.views7) / med;
  if (ratio < 1.5 && ratio > 0.67) return [];
  return [{
    kind: "launch_vs_typical", tone: ratio >= 1.5 ? "positive" : "negative",
    title: `${q(latest.title)}: старт ${ratio >= 1.5 ? "лучше" : "хуже"} обычного`,
    body: `${n0(Number(latest.views7))} просмотров за первые 7 дней — это ${ratio.toFixed(1).replace(".", ",")}× от типичных ${n0(med)} (медиана ${Math.min(20, others.length)} прошлых видео).`,
    evidence: { source: "video_daily", video_id: latest.video_id, views_7d: Number(latest.views7), median_others: med },
  }];
}

async function retentionLeader(): Promise<Insight[] | string> {
  const rows = await db()`
    select v.video_id, v.title,
           sum(d.average_view_percentage * d.views) / nullif(sum(d.views), 0) as avp, sum(d.views)::bigint as views
      from kairo.videos v join kairo.video_daily d using (video_id)
     where d.date > current_date - 28 and d.average_view_percentage is not null and d.views > 0
     group by v.video_id, v.title having sum(d.views) >= 30`;
  if (rows.length < 3) return "Нужно 3 видео с ≥30 просмотрами за 28 дней и данными о досмотре.";
  const sorted = rows.map((r) => ({ video_id: String(r.video_id), title: String(r.title), avp: Number(r.avp) })).sort((a, b) => b.avp - a.avp);
  const med = median(sorted.map((r) => r.avp));
  const best = sorted[0];
  if (best.avp < med * 1.2) return [];
  return [{
    kind: "retention_leader", tone: "positive",
    title: `Лучше всего досматривают ${q(best.title)}`,
    body: `В среднем ${Math.round(best.avp)}% длительности против медианы ${Math.round(med)}% по каналу (28 дней).`,
    evidence: { source: "video_daily", video_id: best.video_id, avg_view_pct: best.avp, median: med },
  }];
}

async function trafficMix(ctx: Ctx): Promise<Insight[] | string> {
  const rows = await db()`
    with latest as (
      select max(period_end) as pe from kairo.breakdowns
       where scope = 'channel' and scope_id = ${ctx.channelId} and dimension = 'insightTrafficSourceType'
         and period_end - period_start = 27)
    select b.dimension_value, (b.metrics->>'views')::numeric as views, b.period_start::text, b.period_end::text
      from kairo.breakdowns b, latest
     where b.scope = 'channel' and b.scope_id = ${ctx.channelId} and b.dimension = 'insightTrafficSourceType'
       and b.period_end = latest.pe and b.period_end - b.period_start = 27`;
  const total = rows.reduce((s, r) => s + Number(r.views ?? 0), 0);
  if (total < 100) return "Нужно хотя бы 100 просмотров в отчёте об источниках трафика за 28 дней.";
  const top = rows.reduce((a, b) => (Number(b.views) > Number(a.views) ? b : a));
  const share = Number(top.views) / total;
  if (share < 0.5) return [];
  const label: Record<string, string> = {
    SHORTS: "лента Shorts", YT_SEARCH: "поиск YouTube", SUBSCRIBER: "главная и подписки",
    RELATED_VIDEO: "похожие видео", EXT_URL: "внешние сайты", YT_CHANNEL: "страница канала",
    BROWSE: "главная и рекомендации", PLAYLIST: "плейлисты", NOTIFICATION: "уведомления",
  };
  return [{
    kind: "traffic_concentration", tone: "neutral",
    title: `${Math.round(share * 100)}% просмотров даёт ${label[top.dimension_value] ?? top.dimension_value}`,
    body: `За ${top.period_start} – ${top.period_end}. Канал сильно зависит от одного источника трафика.`,
    evidence: { source: "breakdowns", dimension_value: top.dimension_value, share, total },
  }];
}

// ---------- forecasts ----------

export interface ForecastRow {
  target_scope: "channel" | "video";
  target_id: string;
  metric: string;
  model: string;
  training_from: string;
  training_to: string;
  horizon_days: number;
  points: unknown[];
  backtest_mape: number | null;
}

async function videoForecasts(ctx: Ctx, out: ForecastRow[]) {
  const sql = db();
  const rows = await sql`
    select v.video_id, v.title, v.published_at, s.captured_at, s.view_count
      from kairo.videos v join kairo.video_snapshots s using (video_id)
     where v.removed_at is null and v.published_at > now() - interval '28 days'
     order by v.video_id, s.captured_at`;
  const by = new Map<string, { title: string; pub: number; pts: Array<{ t: number; y: number; at: number }> }>();
  for (const r of rows) {
    const pub = new Date(r.published_at).getTime();
    const e = by.get(r.video_id) ?? { title: String(r.title), pub, pts: [] as Array<{ t: number; y: number; at: number }> };
    const at = new Date(r.captured_at).getTime();
    e.pts.push({ t: (at - pub) / H, y: Number(r.view_count), at });
    by.set(r.video_id, e);
  }
  if (!by.size) {
    ctx.rules.push({ id: "forecast_video", label: "Прогноз просмотров видео", status: "insufficient", reason: "Нет видео моложе 28 дней." });
    return;
  }
  let made = 0;
  for (const [id, e] of by) {
    // Thin to at most one point per 30 minutes to reduce autocorrelation.
    const pts: typeof e.pts = [];
    for (const p of e.pts) if (!pts.length || p.at - pts[pts.length - 1].at >= 30 * 60_000) pts.push(p);
    const f = fitLogGrowth(pts);
    if (!f) continue;
    const nowAge = (Date.now() - e.pub) / H;
    const marks = [24, 72, 168, 672].filter((h) => h > nowAge);
    if (!marks.length) continue;
    const curve: Array<Record<string, number | string>> = [];
    const end = 672;
    for (let i = 0; i <= 24; i++) {
      const h = nowAge * Math.pow(end / Math.max(nowAge, 0.5), i / 24);
      const p = f.predict(h);
      curve.push({ hours: Math.round(h * 10) / 10, at: new Date(e.pub + h * H).toISOString(), y: Math.round(p.y), lo: Math.round(p.lo), hi: Math.round(p.hi) });
    }
    out.push({
      target_scope: "video", target_id: id, metric: "views_cumulative", model: f.model,
      training_from: new Date(pts[0].at).toISOString().slice(0, 10),
      training_to: new Date(pts[pts.length - 1].at).toISOString().slice(0, 10),
      horizon_days: 28, points: curve, backtest_mape: f.backtestMape,
    });
    made++;
    const h7 = f.predict(168);
    if (nowAge < 168) {
      ctx.insights.push({
        kind: "forecast_video_7d", tone: "neutral",
        title: `${q(e.title)}: к 7 дням ≈ ${n0(h7.y)} просмотров`,
        body: `Диапазон ${n0(h7.lo)} – ${n0(h7.hi)}. Модель затухающего роста по ${pts.length} снимкам` +
          (f.backtestMape !== null ? `, ошибка на проверке ${Math.round(f.backtestMape * 100)}%.` : ".") +
          " Не учитывает внезапные рекомендации YouTube.",
        evidence: { source: "video_snapshots", video_id: id, ...h7, backtest_mape: f.backtestMape, points: pts.length },
      });
    }
  }
  ctx.rules.push(made
    ? { id: "forecast_video", label: "Прогноз просмотров видео", status: "fired" }
    : { id: "forecast_video", label: "Прогноз просмотров видео", status: "insufficient", reason: "Нужно ≥ 8 снимков за ≥ 6 часов по видео." });
}

function channelViewsForecast(ctx: Ctx, days: Day[], out: ForecastRow[]) {
  const label = "Прогноз просмотров канала на 28 дней";
  const series = days.slice(-90);
  const f = fitHolt(series.map((d) => d.views), 28);
  if (!f) {
    ctx.rules.push({ id: "forecast_channel", label, status: "insufficient", reason: "Нужно ≥ 28 дней аналитики, из них ≥ 14 дней с просмотрами." });
    return;
  }
  const lastDate = series[series.length - 1].date;
  const points = f.forecast.map((p, i) => {
    const d = new Date(lastDate + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + i + 1);
    return { date: d.toISOString().slice(0, 10), y: Math.round(p.y), lo: Math.round(p.lo), hi: Math.round(p.hi) };
  });
  out.push({
    target_scope: "channel", target_id: ctx.channelId, metric: "views_daily", model: f.model,
    training_from: series[0].date, training_to: lastDate, horizon_days: 28, points, backtest_mape: f.backtestMape,
  });
  const total = points.reduce((s, p) => s + p.y, 0);
  ctx.rules.push({ id: "forecast_channel", label, status: "fired" });
  ctx.insights.push({
    kind: "forecast_channel_28d", tone: "neutral",
    title: `Следующие 28 дней: ≈ ${n0(total)} просмотров`,
    body: `Модель Холта с затухающим трендом по ${series.length} дням` +
      (f.backtestMape !== null ? `, ошибка на последней неделе ${Math.round(f.backtestMape * 100)}%.` : "."),
    evidence: { source: "channel_daily", total, backtest_mape: f.backtestMape },
  });
}

async function subscribersForecast(ctx: Ctx, out: ForecastRow[]) {
  const label = "Прогноз подписчиков на 30 дней";
  const rows = await db()`
    select captured_at, subscriber_count from kairo.channel_snapshots
     where channel_id = ${ctx.channelId} and captured_at > now() - interval '14 days' and subscriber_count is not null
     order by captured_at`;
  const pts = rows.map((r) => ({ t: new Date(r.captured_at).getTime() / H, y: Number(r.subscriber_count) }));
  if (pts.length < 10 || pts[pts.length - 1].t - pts[0].t < 48) {
    ctx.rules.push({ id: "forecast_subs", label, status: "insufficient", reason: "Нужно ≥ 2 суток истории подписчиков." });
    return;
  }
  const f = linearFit(pts.map((p) => p.t), pts.map((p) => p.y));
  if (!f) {
    ctx.rules.push({ id: "forecast_subs", label, status: "insufficient", reason: "Недостаточно изменений для оценки тренда." });
    return;
  }
  const t0 = pts[pts.length - 1].t;
  const points = Array.from({ length: 31 }, (_, d) => {
    const p = linPredict(f, t0 + d * 24);
    return { date: new Date((t0 + d * 24) * H).toISOString().slice(0, 10), y: Math.round(p.y), lo: Math.round(p.lo), hi: Math.round(p.hi) };
  });
  out.push({
    target_scope: "channel", target_id: ctx.channelId, metric: "subscribers", model: "linear_trend",
    training_from: new Date(pts[0].t * H).toISOString().slice(0, 10), training_to: new Date(t0 * H).toISOString().slice(0, 10),
    horizon_days: 30, points, backtest_mape: null,
  });
  ctx.rules.push({ id: "forecast_subs", label, status: "fired" });
  const perDay = f.b * 24;
  ctx.insights.push({
    kind: "forecast_subs_30d", tone: "neutral",
    title: `Через 30 дней ≈ ${n0(points[30].y)} подписчиков`,
    body: `Текущий темп ${perDay >= 0 ? "+" : ""}${perDay.toFixed(1).replace(".", ",")} в сутки (линейный тренд по ${pts.length} снимкам за ${Math.round((t0 - pts[0].t) / 24)} дн.).`,
    evidence: { source: "channel_snapshots", per_day: perDay, ...points[30] },
  });
}

// ---------- entry point ----------

export async function runAnalyst(): Promise<{ insights: number; forecasts: number; rules: RuleStatus[] } | null> {
  const sql = db();
  const [ch] = await sql`select channel_id from kairo.channels order by updated_at desc limit 1`;
  if (!ch) return null;
  const ctx: Ctx = { channelId: ch.channel_id, insights: [], rules: [] };
  const days = await channelDays(ctx);

  rule(ctx, "video_velocity", "Скорость роста свежих видео", await videoVelocity(ctx));
  rule(ctx, "subscribers_24h", "Подписчики за сутки", await subscribers24h(ctx));
  rule(ctx, "daily_anomaly", "Аномалии дневных просмотров", dailyAnomaly(days));
  rule(ctx, "week_over_week", "Неделя к неделе", weekOverWeek(days));
  rule(ctx, "sub_conversion", "Конверсия в подписки", subConversion(days));
  rule(ctx, "launch_vs_typical", "Старт видео против обычного", await launchVsTypical());
  rule(ctx, "retention_leader", "Лидер по досмотру", await retentionLeader());
  rule(ctx, "traffic_concentration", "Зависимость от источника трафика", await trafficMix(ctx));

  const forecasts: ForecastRow[] = [];
  await videoForecasts(ctx, forecasts);
  channelViewsForecast(ctx, days, forecasts);
  await subscribersForecast(ctx, forecasts);

  await sql.begin(async (tx) => {
    await tx`insert into kairo.ai_insights (kind, body, evidence, engine)
             values ('_run', '', ${tx.json({ rules: ctx.rules, count: ctx.insights.length } as never)}, 'rules')`;
    for (const i of ctx.insights) {
      await tx`insert into kairo.ai_insights (kind, body, evidence, engine)
               values (${i.kind}, ${i.title + "\n" + i.body},
                       ${tx.json({ ...i.evidence, tone: i.tone, title: i.title, text: i.body } as never)}, 'rules')`;
    }
    for (const f of forecasts) {
      await tx`insert into kairo.forecasts (target_scope, target_id, metric, model, training_from, training_to,
                                            horizon_days, points, backtest_mape)
               values (${f.target_scope}, ${f.target_id}, ${f.metric}, ${f.model}, ${f.training_from}, ${f.training_to},
                       ${f.horizon_days}, ${tx.json(f.points as never)}, ${f.backtest_mape})`;
    }
  });
  return { insights: ctx.insights.length, forecasts: forecasts.length, rules: ctx.rules };
}

/** Latest analyst run: its rule statuses and insights (all rows of one run share created_at = transaction time). */
export async function latestInsights() {
  const sql = db();
  const [run] = await sql`select created_at, evidence from kairo.ai_insights where kind = '_run' order by created_at desc limit 1`;
  if (!run) return null;
  const rows = await sql`select kind, evidence from kairo.ai_insights
                          where created_at = ${run.created_at} and kind <> '_run' order by id`;
  return {
    generated_at: run.created_at,
    rules: (run.evidence as { rules: RuleStatus[] }).rules,
    insights: rows.map((r) => ({
      kind: r.kind, tone: r.evidence.tone as Tone, title: r.evidence.title as string, body: r.evidence.text as string,
    })),
  };
}
