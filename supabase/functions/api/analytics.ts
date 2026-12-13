// Read-only analytics endpoints for the Mini App. Only stored, real data; nulls stay nulls.
import { db } from "../_shared/db.ts";
import { latestInsights } from "../_shared/insights.ts";

function addDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Public counters from our own Data API snapshots: totals now and growth vs ~1h / ~24h ago. */
export async function live() {
  const rows = await db()`
    with latest as (
      select distinct on (video_id) video_id, captured_at, view_count, like_count, comment_count
        from kairo.video_snapshots order by video_id, captured_at desc),
    h1 as (
      select distinct on (video_id) video_id, view_count from kairo.video_snapshots
       where captured_at <= now() - interval '55 minutes' order by video_id, captured_at desc),
    h24 as (
      select distinct on (video_id) video_id, view_count from kairo.video_snapshots
       where captured_at <= now() - interval '23 hours 30 minutes' order by video_id, captured_at desc)
    select l.video_id, l.captured_at, l.view_count, l.like_count, l.comment_count,
           h1.view_count as views_1h_ago, h24.view_count as views_24h_ago, v.published_at
      from latest l join kairo.videos v using (video_id)
      left join h1 using (video_id) left join h24 using (video_id)
     where v.removed_at is null`;
  if (!rows.length) return null;
  // A video published after the reference point started from 0 views.
  const ago = (r: Record<string, unknown>, ref: unknown, hours: number) =>
    ref !== null ? Number(r.view_count) - Number(ref)
    : r.published_at && new Date(r.published_at as string).getTime() > Date.now() - hours * 3600_000
    ? Number(r.view_count) : null;
  const d1 = rows.map((r) => ago(r, r.views_1h_ago, 1));
  const d24 = rows.map((r) => ago(r, r.views_24h_ago, 24));
  const sumOrNull = (a: Array<number | null>) => a.some((x) => x === null) ? null : a.reduce<number>((s, x) => s + (x ?? 0), 0);
  return {
    captured_at: rows.reduce((m, r) => (r.captured_at > m ? r.captured_at : m), rows[0].captured_at),
    videos: rows.length,
    views: rows.reduce((s, r) => s + Number(r.view_count ?? 0), 0),
    likes: rows.reduce((s, r) => s + Number(r.like_count ?? 0), 0),
    comments: rows.reduce((s, r) => s + Number(r.comment_count ?? 0), 0),
    views_last_hour: sumOrNull(d1),
    views_last_24h: sumOrNull(d24),
  };
}

export async function overview(days: number) {
  const sql = db();
  const [ch] = await sql`select channel_id from kairo.channels order by updated_at desc limit 1`;
  if (!ch) return { has_data: false };
  const liveBlock = await live();
  const [lim] = await sql`select max(date)::text as last, min(date)::text as first
                            from kairo.channel_daily where channel_id = ${ch.channel_id}`;
  const availability = Object.fromEntries(
    (await sql`select metric_key, status, reason from kairo.metric_availability`).map((r) => [r.metric_key, r]),
  );
  if (!lim?.last) return { has_data: false, availability, live: liveBlock };

  const end = lim.last as string;
  const start = addDays(end, -(days - 1));
  const prevEnd = addDays(start, -1);
  const prevStart = addDays(prevEnd, -(days - 1));

  const sum = async (a: string, b: string) => {
    const [r] = await sql`
      select count(*)::int as days, sum(views) as views, sum(engaged_views) as engaged_views,
             sum(estimated_minutes_watched) as minutes, sum(subscribers_gained) as subs_gained,
             sum(subscribers_lost) as subs_lost, sum(likes) as likes, sum(comments) as comments, sum(shares) as shares,
             sum(estimated_revenue) as revenue,
             sum(average_view_percentage * views) / nullif(sum(views) filter (where average_view_percentage is not null), 0) as avg_view_pct
        from kairo.channel_daily where channel_id = ${ch.channel_id} and date between ${a} and ${b}`;
    const views = n(r.views), minutes = n(r.minutes);
    return {
      days: r.days, views, engaged_views: n(r.engaged_views), watch_hours: minutes === null ? null : minutes / 60,
      avg_view_duration_s: views && minutes !== null ? (minutes * 60) / views : null,
      avg_view_pct: n(r.avg_view_pct),
      subs_gained: n(r.subs_gained), subs_lost: n(r.subs_lost),
      subs_net: r.subs_gained === null ? null : Number(r.subs_gained) - Number(r.subs_lost ?? 0),
      likes: n(r.likes), comments: n(r.comments), shares: n(r.shares), revenue: n(r.revenue),
    };
  };

  const series = (await sql`
    select date::text as date, views, estimated_minutes_watched as minutes,
           coalesce(subscribers_gained,0) - coalesce(subscribers_lost,0) as subs_net, is_final
      from kairo.channel_daily where channel_id = ${ch.channel_id} and date between ${start} and ${end}
     order by date`).map((r) => ({ date: r.date, views: n(r.views), minutes: n(r.minutes), subs_net: n(r.subs_net),
    is_final: r.is_final }));

  const top = (await sql`
    select v.video_id, v.title, v.content_type, v.published_at, v.thumbnails->'medium'->>'url' as thumb,
           sum(d.views) as views, sum(d.estimated_minutes_watched) as minutes,
           sum(d.subscribers_gained) as subs
      from kairo.video_daily d join kairo.videos v using (video_id)
     where d.date between ${start} and ${end}
     group by v.video_id order by sum(d.views) desc nulls last limit 5`).map((r) => ({
    ...r, views: n(r.views), minutes: n(r.minutes), subs: n(r.subs),
  }));

  return {
    has_data: true,
    live: liveBlock,
    period: { start, end, prev_start: prevStart, prev_end: prevEnd, days, first_available: lim.first },
    current: await sum(start, end),
    previous: await sum(prevStart, prevEnd),
    series,
    top,
    availability,
  };
}

function delta(r: Record<string, unknown>, ref: unknown, hours: number): number | null {
  if (r.view_count === null || r.view_count === undefined) return null;
  if (ref !== null && ref !== undefined) return Number(r.view_count) - Number(ref);
  const pub = r.published_at ? new Date(r.published_at as string).getTime() : 0;
  return pub > Date.now() - hours * 3600_000 ? Number(r.view_count) : null;
}

export async function videos() {
  const sql = db();
  const rows = await sql`
    select v.video_id, v.title, v.content_type, v.content_type_source, v.published_at, v.duration_seconds,
           v.privacy_status, v.removed_at, v.thumbnails->'medium'->>'url' as thumb,
           s.view_count, s.like_count, s.comment_count, s.captured_at,
           d.views_28, d.minutes_28, d.avg_pct, h1.view_count as views_1h_ago, h24.view_count as views_24h_ago
      from kairo.videos v
      left join lateral (select view_count from kairo.video_snapshots where video_id = v.video_id
                          and captured_at <= now() - interval '55 minutes' order by captured_at desc limit 1) h1 on true
      left join lateral (select view_count from kairo.video_snapshots where video_id = v.video_id
                          and captured_at <= now() - interval '23 hours 30 minutes' order by captured_at desc limit 1) h24 on true
      left join lateral (select view_count, like_count, comment_count, captured_at from kairo.video_snapshots
                          where video_id = v.video_id order by captured_at desc limit 1) s on true
      left join lateral (select sum(views) as views_28, sum(estimated_minutes_watched) as minutes_28,
                                sum(average_view_percentage * views) / nullif(sum(views), 0) as avg_pct
                           from kairo.video_daily
                          where video_id = v.video_id and date > current_date - 28) d on true
     order by v.published_at desc nulls last`;
  return {
    videos: rows.map((r) => ({
      ...r, view_count: n(r.view_count), like_count: n(r.like_count), comment_count: n(r.comment_count),
      views_28: n(r.views_28), minutes_28: n(r.minutes_28), avg_pct: n(r.avg_pct),
      views_1h: delta(r, r.views_1h_ago, 1), views_24h: delta(r, r.views_24h_ago, 24),
      views_1h_ago: undefined, views_24h_ago: undefined,
    })),
  };
}

export async function syncStatus() {
  const sql = db();
  const counts = await sql`select status, count(*)::int as n from kairo.sync_jobs group by status`;
  const recent = await sql`select job_type, status, attempts, last_error, finished_at, next_run_at
                             from kairo.sync_jobs order by coalesce(finished_at, next_run_at) desc limit 12`;
  const [quota] = await sql`select units_used from kairo.quota_usage_today`;
  const [last] = await sql`select max(finished_at) as at from kairo.sync_jobs where status = 'succeeded'`;
  const [daily] = await sql`select max(date)::text as last_date, max(fetched_at) as fetched_at from kairo.channel_daily`;
  const [cron] = await sql`select count(*)::int as n from cron.job where jobname = 'kairo-sync' and active`
    .catch(() => [{ n: 0 }]);
  return {
    counts: Object.fromEntries(counts.map((r) => [r.status, r.n])),
    recent,
    quota_used_today: quota?.units_used ?? 0,
    quota_limit: 10000,
    last_success_at: last?.at ?? null,
    analytics_last_date: daily?.last_date ?? null,
    analytics_fetched_at: daily?.fetched_at ?? null,
    scheduler_active: (cron?.n ?? 0) > 0,
  };
}

/** Latest stored audience breakdowns for a period: "28", "90" or "all" (since channel creation). */
export async function audience(period: string) {
  const sql = db();
  const [ch] = await sql`select channel_id from kairo.channels order by updated_at desc limit 1`;
  if (!ch) return { dimensions: {}, availability: {} };
  const span = period === "90" ? 89 : period === "28" ? 27 : null;
  const rows = await sql`
    with latest as (
      select dimension, max(period_end) as period_end from kairo.breakdowns
       where scope = 'channel' and scope_id = ${ch.channel_id}
         and (${span}::int is null and (period_end - period_start) not in (27, 89)
              or (period_end - period_start) = ${span}::int)
       group by dimension)
    select b.dimension, b.dimension_value, b.metrics, b.period_start::text, b.period_end::text
      from kairo.breakdowns b join latest l using (dimension, period_end)
     where b.scope = 'channel' and b.scope_id = ${ch.channel_id}
       and (${span}::int is null and (b.period_end - b.period_start) not in (27, 89)
            or (b.period_end - b.period_start) = ${span}::int)`;
  const dimensions: Record<string, { period_start: string; period_end: string; rows: Array<{ value: string; metrics: Record<string, number> }> }> = {};
  for (const r of rows) {
    const d = (dimensions[r.dimension] ??= { period_start: r.period_start, period_end: r.period_end, rows: [] });
    d.rows.push({ value: r.dimension_value, metrics: r.metrics });
  }
  const availability = Object.fromEntries(
    (await sql`select metric_key, status, reason from kairo.metric_availability where metric_key like 'breakdown:%'`)
      .map((r) => [r.metric_key.slice(10), { status: r.status, reason: r.reason }]),
  );
  return { dimensions, availability };
}

/** One video: daily analytics, public counter history and the latest retention curve. */
export async function videoDetail(videoId: string) {
  const sql = db();
  const [v] = await sql`select video_id, title, published_at, duration_seconds, content_type from kairo.videos
                         where video_id = ${videoId}`;
  if (!v) return null;
  const daily = (await sql`select date::text, views, estimated_minutes_watched as minutes, average_view_percentage as avg_pct,
                                  subscribers_gained as subs, likes, shares, is_final
                             from kairo.video_daily where video_id = ${videoId} order by date`)
    .map((r) => ({ ...r, views: n(r.views), minutes: n(r.minutes), avg_pct: n(r.avg_pct), subs: n(r.subs),
      likes: n(r.likes), shares: n(r.shares) }));
  const snapshots = (await sql`select captured_at, view_count from kairo.video_snapshots
                                where video_id = ${videoId} and captured_at > now() - interval '7 days'
                                order by captured_at`).map((r) => ({ at: r.captured_at, views: n(r.view_count) }));
  const [last] = await sql`select period_start::text, period_end::text from kairo.video_retention
                            where video_id = ${videoId} order by period_end desc, fetched_at desc limit 1`;
  const retention = last
    ? (await sql`select elapsed_ratio, audience_watch_ratio, relative_retention_performance from kairo.video_retention
                  where video_id = ${videoId} and period_start = ${last.period_start} and period_end = ${last.period_end}
                  order by elapsed_ratio`).map((r) => ({ x: Number(r.elapsed_ratio), y: n(r.audience_watch_ratio),
        rel: n(r.relative_retention_performance) }))
    : [];
  return { video: v, daily, snapshots, retention, retention_period: last ?? null };
}

/** Analyst tab: latest rule run, insights and the newest forecast per target with its actual history. */
export async function analystView() {
  const sql = db();
  const run = await latestInsights();
  const fc = await sql`
    select distinct on (f.target_scope, f.target_id, f.metric)
           f.target_scope, f.target_id, f.metric, f.model, f.generated_at, f.training_from::text,
           f.training_to::text, f.horizon_days, f.points, f.backtest_mape::float8 as backtest_mape, v.title
      from kairo.forecasts f left join kairo.videos v on f.target_scope = 'video' and v.video_id = f.target_id
     where f.generated_at > now() - interval '2 days'
     order by f.target_scope, f.target_id, f.metric, f.generated_at desc`;
  const forecasts = [];
  for (const f of fc) {
    let actual: Array<{ x: string; y: number }> = [];
    if (f.metric === "views_cumulative") {
      actual = (await sql`
        select date_trunc('hour', captured_at) as h, max(view_count)::bigint as y from kairo.video_snapshots
         where video_id = ${f.target_id} group by 1 order by 1`).map((r) => ({ x: new Date(r.h).toISOString(), y: Number(r.y) }));
    } else if (f.metric === "views_daily") {
      actual = (await sql`select date::text as x, views::bigint as y from kairo.channel_daily
                           where channel_id = ${f.target_id} and views is not null and date > current_date - 60
                           order by date`).map((r) => ({ x: r.x, y: Number(r.y) }));
    } else if (f.metric === "subscribers") {
      actual = (await sql`select date_trunc('hour', captured_at) as h, max(subscriber_count)::bigint as y
                           from kairo.channel_snapshots where channel_id = ${f.target_id}
                            and captured_at > now() - interval '14 days' group by 1 order by 1`)
        .map((r) => ({ x: new Date(r.h).toISOString(), y: Number(r.y) }));
    }
    forecasts.push({ ...f, actual });
  }
  return { run, forecasts };
}

export async function reportSettings() {
  const [s] = await db()`select timezone, report_daily_enabled, to_char(report_daily_time, 'HH24:MI') as report_daily_time,
                                report_weekly_enabled, report_weekly_dow, report_monthly_enabled
                           from kairo.app_settings where id = 1`;
  return s;
}

export async function updateReportSettings(b: Record<string, unknown>) {
  const sql = db();
  const patch: Record<string, unknown> = {};
  for (const k of ["report_daily_enabled", "report_weekly_enabled", "report_monthly_enabled"]) {
    if (typeof b[k] === "boolean") patch[k] = b[k];
  }
  if (typeof b.report_daily_time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(b.report_daily_time)) {
    patch.report_daily_time = b.report_daily_time;
  }
  if (Number.isInteger(b.report_weekly_dow) && Number(b.report_weekly_dow) >= 1 && Number(b.report_weekly_dow) <= 7) {
    patch.report_weekly_dow = b.report_weekly_dow;
  }
  if (Object.keys(patch).length) {
    await sql`update kairo.app_settings set ${sql(patch as never)}, updated_at = now() where id = 1`;
  }
  return await reportSettings();
}
