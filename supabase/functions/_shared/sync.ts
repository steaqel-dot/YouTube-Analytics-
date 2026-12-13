// Sync engine: scheduler (time-bucketed jobs) + runner (claims jobs from kairo.sync_jobs).
// Every number written here comes from YouTube Data API v3 or YouTube Analytics API v2.
import { db } from "./db.ts";
import { getAccessToken, NotConnectedError, SCOPE_MONETARY, youtubeAnalytics, youtubeData } from "./google.ts";
import { fetchMyChannels, syncChannel } from "./channel.ts";
import { GoogleApiError, nextPacificMidnight } from "./retry.ts";
import { runAnalyst } from "./insights.ts";
import { deliverReport, type ReportKind } from "./report.ts";

// ---------- dates ----------
export function pacificToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(now);
}
export function addDays(date: string, n: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const FINAL_AFTER_DAYS = 7;

// ---------- analytics helpers ----------
interface AnalyticsResult {
  columnHeaders?: Array<{ name: string }>;
  rows?: Array<Array<string | number>>;
}
export function toObjects(r: AnalyticsResult): Array<Record<string, string | number>> {
  const cols = (r.columnHeaders ?? []).map((c) => c.name);
  return (r.rows ?? []).map((row) => Object.fromEntries(cols.map((c, i) => [c, row[i]])));
}

const CORE_METRICS = [
  "views", "estimatedMinutesWatched", "averageViewDuration", "averageViewPercentage",
  "subscribersGained", "subscribersLost", "likes", "dislikes", "comments", "shares",
  "videosAddedToPlaylists", "videosRemovedFromPlaylists",
];
const MONETARY_METRICS = ["estimatedRevenue", "estimatedAdRevenue", "grossRevenue", "cpm", "playbackBasedCpm", "monetizedPlaybacks"];
const COLS: Record<string, string> = {
  views: "views", engagedViews: "engaged_views", estimatedMinutesWatched: "estimated_minutes_watched",
  averageViewDuration: "average_view_duration", averageViewPercentage: "average_view_percentage",
  subscribersGained: "subscribers_gained", subscribersLost: "subscribers_lost", likes: "likes", dislikes: "dislikes",
  comments: "comments", shares: "shares", videosAddedToPlaylists: "videos_added_to_playlists",
  videosRemovedFromPlaylists: "videos_removed_from_playlists", estimatedRevenue: "estimated_revenue",
  estimatedAdRevenue: "estimated_ad_revenue", grossRevenue: "gross_revenue", cpm: "cpm",
  playbackBasedCpm: "playback_based_cpm", monetizedPlaybacks: "monetized_playbacks",
};

async function setAvailability(key: string, status: string, source: string, reason: string | null) {
  await db()`insert into kairo.metric_availability (metric_key, status, source, reason, last_checked_at)
             values (${key}, ${status}, ${source}, ${reason}, now())
             on conflict (metric_key) do update set status = excluded.status, source = excluded.source,
               reason = excluded.reason, last_checked_at = now()`;
}

async function availability(key: string): Promise<string | null> {
  const [r] = await db()`select status from kairo.metric_availability where metric_key = ${key}`;
  return r?.status ?? null;
}

/** Core metrics by day; tries engagedViews once and remembers whether the API accepts it. */
async function dailyCore(ids: string, filters: string | null, start: string, end: string) {
  const base: Record<string, string> = { ids, startDate: start, endDate: end, dimensions: "day", sort: "day" };
  if (filters) base.filters = filters;
  const engaged = await availability("engagedViews");
  if (engaged !== "unsupported") {
    try {
      const r = await youtubeAnalytics<AnalyticsResult>({ ...base, metrics: [...CORE_METRICS, "engagedViews"].join(",") });
      if (engaged !== "available") await setAvailability("engagedViews", "available", "analytics", null);
      return toObjects(r);
    } catch (e) {
      if (!(e instanceof GoogleApiError && e.cls === "unsupported")) throw e;
      await setAvailability("engagedViews", "unsupported", "analytics", e.message.slice(0, 300));
    }
  }
  return toObjects(await youtubeAnalytics<AnalyticsResult>({ ...base, metrics: CORE_METRICS.join(",") }));
}

/** Revenue metrics by day, only if the monetary scope was granted; records why when unavailable. */
async function dailyMonetary(ids: string, filters: string | null, start: string, end: string, scopes: string[]) {
  if (!scopes.includes(SCOPE_MONETARY)) {
    await setAvailability("revenue", "requires_scope", "analytics", "Не выдано разрешение на финансовые данные");
    return null;
  }
  if ((await availability("revenue")) === "requires_monetization" && filters) return null;
  const p: Record<string, string> = { ids, startDate: start, endDate: end, dimensions: "day", sort: "day",
    metrics: MONETARY_METRICS.join(",") };
  if (filters) p.filters = filters;
  try {
    const rows = toObjects(await youtubeAnalytics<AnalyticsResult>(p));
    await setAvailability("revenue", "available", "analytics", null);
    return rows;
  } catch (e) {
    if (e instanceof GoogleApiError && (e.cls === "forbidden" || e.cls === "unsupported")) {
      await setAvailability("revenue", "requires_monetization", "analytics", e.message.slice(0, 300));
      await db()`update kairo.channels set monetization_status = 'not_monetized' where monetization_status = 'unknown'`;
      return null;
    }
    throw e;
  }
}

function mergeByDay(core: Array<Record<string, string | number>>, money: Array<Record<string, string | number>> | null) {
  const m = new Map<string, Record<string, string | number>>();
  for (const r of core) m.set(String(r.day), { ...r });
  for (const r of money ?? []) m.set(String(r.day), { ...(m.get(String(r.day)) ?? { day: r.day }), ...r });
  return [...m.values()];
}

function rowValues(r: Record<string, string | number>) {
  const out: Record<string, number | null> = {};
  for (const [api, col] of Object.entries(COLS)) out[col] = r[api] === undefined ? null : Number(r[api]);
  return out;
}

// ---------- jobs ----------
interface Ctx {
  channelId: string;
  connectionId: string;
  scopes: string[];
}

export async function context(): Promise<Ctx | null> {
  const [c] = await db()`select g.id, g.granted_scopes, ch.channel_id
                           from kairo.google_connections g
                           join kairo.channels ch on ch.connection_id = g.id
                          where g.status = 'active' order by ch.updated_at desc limit 1`;
  return c ? { connectionId: c.id, scopes: c.granted_scopes ?? [], channelId: c.channel_id } : null;
}

async function jobChannelSnapshot(ctx: Ctx) {
  const chans = await fetchMyChannels();
  const ch = chans.find((c) => c.id === ctx.channelId);
  if (!ch) throw new Error("channel_not_found_in_account");
  await syncChannel(ctx.connectionId, ch);
  return { subscribers: ch.statistics?.subscriberCount ?? null };
}

interface PlaylistItems {
  nextPageToken?: string;
  items?: Array<{ contentDetails: { videoId: string } }>;
}
interface VideosList {
  items?: Array<{
    id: string;
    snippet: { title: string; description?: string; publishedAt?: string; tags?: string[]; categoryId?: string;
      defaultLanguage?: string; defaultAudioLanguage?: string; thumbnails?: unknown; liveBroadcastContent?: string };
    contentDetails?: { duration?: string };
    status?: { privacyStatus?: string };
    statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
    liveStreamingDetails?: unknown;
  }>;
}

export function isoDurationSeconds(iso?: string): number | null {
  if (!iso) return null;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso);
  if (!m) return null;
  return (+(m[1] ?? 0)) * 86400 + (+(m[2] ?? 0)) * 3600 + (+(m[3] ?? 0)) * 60 + (+(m[4] ?? 0));
}

/** Uploads playlist -> videos.list in batches of 50 -> upsert metadata + one snapshot per video. */
async function jobVideoInventory(ctx: Ctx) {
  const sql = db();
  const [ch] = await sql`select uploads_playlist_id from kairo.channels where channel_id = ${ctx.channelId}`;
  if (!ch?.uploads_playlist_id) throw new Error("no_uploads_playlist");
  const ids: string[] = [];
  let page: string | undefined;
  do {
    const r = await youtubeData<PlaylistItems>("playlistItems", {
      part: "contentDetails", playlistId: ch.uploads_playlist_id, maxResults: "50", ...(page ? { pageToken: page } : {}),
    });
    for (const it of r.items ?? []) ids.push(it.contentDetails.videoId);
    page = r.nextPageToken;
  } while (page && ids.length < 5000);

  const now = new Date();
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const r = await youtubeData<VideosList>("videos", {
      part: "snippet,contentDetails,status,statistics,liveStreamingDetails", id: batch.join(","), maxResults: "50",
    });
    for (const v of r.items ?? []) {
      const s = v.snippet;
      const dur = isoDurationSeconds(v.contentDetails?.duration);
      const live = v.liveStreamingDetails ? "live" : null;
      await sql`
        insert into kairo.videos (video_id, channel_id, title, description, published_at, duration_seconds,
                                  content_type, content_type_source, privacy_status, tags, category_id,
                                  default_language, thumbnails, live_details, raw, updated_at, removed_at)
        values (${v.id}, ${ctx.channelId}, ${s.title}, ${s.description ?? null}, ${s.publishedAt ?? null}, ${dur},
                ${live ?? "unknown"}, ${live ? "heuristic" : null}, ${v.status?.privacyStatus ?? null},
                ${s.tags ?? null}, ${s.categoryId ?? null}, ${s.defaultLanguage ?? s.defaultAudioLanguage ?? null},
                ${sql.json((s.thumbnails ?? null) as never)}, ${sql.json((v.liveStreamingDetails ?? null) as never)},
                ${sql.json(v as never)}, now(), null)
        on conflict (video_id) do update set
          title = excluded.title, description = excluded.description, published_at = excluded.published_at,
          duration_seconds = excluded.duration_seconds, privacy_status = excluded.privacy_status,
          tags = excluded.tags, category_id = excluded.category_id, default_language = excluded.default_language,
          thumbnails = excluded.thumbnails, live_details = excluded.live_details, raw = excluded.raw,
          content_type = case when kairo.videos.content_type_source = 'analytics' then kairo.videos.content_type
                              else excluded.content_type end,
          content_type_source = coalesce(kairo.videos.content_type_source, excluded.content_type_source),
          updated_at = now(), removed_at = null`;
      const st = v.statistics ?? {};
      await sql`insert into kairo.video_snapshots (video_id, captured_at, view_count, like_count, comment_count)
                values (${v.id}, ${now}, ${st.viewCount ?? null}, ${st.likeCount ?? null}, ${st.commentCount ?? null})
                on conflict do nothing`;
    }
  }
  // Videos that disappeared from the uploads playlist (deleted or made private to API) are flagged, never deleted.
  const removed = ids.length
    ? await sql`update kairo.videos set removed_at = now()
                 where channel_id = ${ctx.channelId} and removed_at is null and video_id <> all(${ids}) returning video_id`
    : [];
  await classifyContentTypes(ctx);
  return { videos: ids.length, removed: removed.length };
}

/** Shorts / long-form / live from Analytics `creatorContentType`; records availability if the API refuses it. */
async function classifyContentTypes(ctx: Ctx) {
  if ((await availability("creatorContentType")) === "unsupported") return;
  const [ch] = await db()`select published_at from kairo.channels where channel_id = ${ctx.channelId}`;
  const start = ch?.published_at ? new Date(ch.published_at).toISOString().slice(0, 10) : "2005-04-23";
  try {
    const rows = toObjects(await youtubeAnalytics<AnalyticsResult>({
      ids: "channel==MINE", startDate: start, endDate: pacificToday(), dimensions: "video,creatorContentType",
      metrics: "views", sort: "-views", maxResults: "200",
    }));
    const map: Record<string, string> = { SHORTS: "short", VIDEO_ON_DEMAND: "video", LIVE_STREAM: "live" };
    for (const r of rows) {
      const t = map[String(r.creatorContentType)];
      if (!t) continue;
      await db()`update kairo.videos set content_type = ${t}, content_type_source = 'analytics'
                  where video_id = ${String(r.video)}`;
    }
    await setAvailability("creatorContentType", "available", "analytics", null);
  } catch (e) {
    if (!(e instanceof GoogleApiError && e.cls === "unsupported")) throw e;
    await setAvailability("creatorContentType", "unsupported", "analytics", e.message.slice(0, 300));
  }
}

async function jobChannelDaily(ctx: Ctx, params: { start: string; end: string }) {
  const core = await dailyCore("channel==MINE", null, params.start, params.end);
  const money = await dailyMonetary("channel==MINE", null, params.start, params.end, ctx.scopes);
  const finalBefore = addDays(pacificToday(), -FINAL_AFTER_DAYS);
  const sql = db();
  const rows = mergeByDay(core, money);
  for (const r of rows) {
    const v = rowValues(r);
    const day = String(r.day);
    await sql`
      insert into kairo.channel_daily ${sql({ channel_id: ctx.channelId, date: day, ...v, fetched_at: new Date(),
        is_final: day < finalBefore } as never)}
      on conflict (channel_id, date) do update set
        views = excluded.views, engaged_views = excluded.engaged_views,
        estimated_minutes_watched = excluded.estimated_minutes_watched,
        average_view_duration = excluded.average_view_duration, average_view_percentage = excluded.average_view_percentage,
        subscribers_gained = excluded.subscribers_gained, subscribers_lost = excluded.subscribers_lost,
        likes = excluded.likes, dislikes = excluded.dislikes, comments = excluded.comments, shares = excluded.shares,
        videos_added_to_playlists = excluded.videos_added_to_playlists,
        videos_removed_from_playlists = excluded.videos_removed_from_playlists,
        estimated_revenue = coalesce(excluded.estimated_revenue, kairo.channel_daily.estimated_revenue),
        estimated_ad_revenue = coalesce(excluded.estimated_ad_revenue, kairo.channel_daily.estimated_ad_revenue),
        gross_revenue = coalesce(excluded.gross_revenue, kairo.channel_daily.gross_revenue),
        cpm = coalesce(excluded.cpm, kairo.channel_daily.cpm),
        playback_based_cpm = coalesce(excluded.playback_based_cpm, kairo.channel_daily.playback_based_cpm),
        monetized_playbacks = coalesce(excluded.monetized_playbacks, kairo.channel_daily.monetized_playbacks),
        fetched_at = now(), is_final = excluded.is_final`;
  }
  if (money && money.some((r) => Number(r.estimatedRevenue) > 0)) {
    await sql`update kairo.channels set monetization_status = 'monetized' where channel_id = ${ctx.channelId}`;
  }
  return { days: rows.length };
}

async function jobVideoDaily(_ctx: Ctx, params: { video_id: string; start: string; end: string }) {
  const filter = `video==${params.video_id}`;
  const core = await dailyCore("channel==MINE", filter, params.start, params.end);
  const finalBefore = addDays(pacificToday(), -FINAL_AFTER_DAYS);
  const sql = db();
  for (const r of core) {
    const v = rowValues(r);
    const day = String(r.day);
    await sql`
      insert into kairo.video_daily ${sql({ video_id: params.video_id, date: day, ...v, fetched_at: new Date(),
        is_final: day < finalBefore } as never)}
      on conflict (video_id, date) do update set
        views = excluded.views, engaged_views = excluded.engaged_views,
        estimated_minutes_watched = excluded.estimated_minutes_watched,
        average_view_duration = excluded.average_view_duration, average_view_percentage = excluded.average_view_percentage,
        subscribers_gained = excluded.subscribers_gained, subscribers_lost = excluded.subscribers_lost,
        likes = excluded.likes, dislikes = excluded.dislikes, comments = excluded.comments, shares = excluded.shares,
        videos_added_to_playlists = excluded.videos_added_to_playlists,
        videos_removed_from_playlists = excluded.videos_removed_from_playlists,
        fetched_at = now(), is_final = excluded.is_final`;
  }
  return { days: core.length };
}

/** Queues per-video daily jobs: last 35 days for every live video; full history once per new video. */
async function jobVideoDailyFanout(_ctx: Ctx) {
  const sql = db();
  const today = pacificToday();
  const vids = await sql`
    select v.video_id, v.published_at::date as published,
           exists(select 1 from kairo.video_daily d where d.video_id = v.video_id) as has_history
      from kairo.videos v where v.removed_at is null`;
  let n = 0;
  for (const v of vids) {
    const pub = v.published ? new Date(v.published).toISOString().slice(0, 10) : addDays(today, -35);
    const start = v.has_history ? (pub > addDays(today, -35) ? pub : addDays(today, -35)) : pub;
    await sql`select kairo.schedule_job('video_daily', ${sql.json({ video_id: v.video_id, start, end: today } as never)},
              ${`video_daily:${v.video_id}:${today}`}, 6::smallint)`;
    n++;
  }
  return { queued: n };
}

/** One-time history backfill for the channel, one job per calendar year. */
async function jobChannelBackfill(ctx: Ctx) {
  const [ch] = await db()`select published_at from kairo.channels where channel_id = ${ctx.channelId}`;
  const today = pacificToday();
  let year = ch?.published_at ? new Date(ch.published_at).getUTCFullYear() : Number(today.slice(0, 4));
  let n = 0;
  for (; year <= Number(today.slice(0, 4)); year++) {
    const start = `${year}-01-01`;
    const end = `${year}-12-31` < today ? `${year}-12-31` : today;
    await db()`select kairo.schedule_job('channel_daily', ${db().json({ start, end } as never)},
               ${`channel_backfill:${ctx.channelId}:${year}`}, 7::smallint)`;
    n++;
  }
  return { years: n };
}

/** Public counters for recent videos (published < 14 days), every 10 minutes: 1 quota unit per 50 videos. */
async function jobVideoStats(ctx: Ctx) {
  const sql = db();
  const vids = await sql`select video_id from kairo.videos
                          where channel_id = ${ctx.channelId} and removed_at is null
                            and published_at > now() - interval '14 days'`;
  const now = new Date();
  let n = 0;
  for (let i = 0; i < vids.length; i += 50) {
    const batch = vids.slice(i, i + 50).map((v) => v.video_id as string);
    const r = await youtubeData<VideosList>("videos", { part: "statistics", id: batch.join(","), maxResults: "50" });
    for (const v of r.items ?? []) {
      const st = v.statistics ?? {};
      await sql`insert into kairo.video_snapshots (video_id, captured_at, view_count, like_count, comment_count)
                values (${v.id}, ${now}, ${st.viewCount ?? null}, ${st.likeCount ?? null}, ${st.commentCount ?? null})
                on conflict do nothing`;
      n++;
    }
  }
  return { videos: n };
}

// ---------- audience breakdowns & retention ----------
interface BreakdownDef {
  dims: string;
  metrics: string;
  sort?: string;
  max?: number;
}
export const BREAKDOWNS: BreakdownDef[] = [
  { dims: "country", metrics: "views,estimatedMinutesWatched,averageViewDuration", sort: "-views", max: 50 },
  { dims: "ageGroup,gender", metrics: "viewerPercentage" },
  { dims: "insightTrafficSourceType", metrics: "views,estimatedMinutesWatched", sort: "-views" },
  { dims: "deviceType", metrics: "views,estimatedMinutesWatched", sort: "-views" },
  { dims: "operatingSystem", metrics: "views,estimatedMinutesWatched", sort: "-views" },
  { dims: "subscribedStatus", metrics: "views,estimatedMinutesWatched,averageViewDuration" },
  { dims: "insightPlaybackLocationType", metrics: "views,estimatedMinutesWatched", sort: "-views" },
  { dims: "sharingService", metrics: "shares", sort: "-shares", max: 25 },
];

/** Channel audience breakdowns for the last 28 / 90 days and lifetime; one row per dimension value. */
async function jobChannelBreakdowns(ctx: Ctx) {
  const sql = db();
  const today = pacificToday();
  const [ch] = await sql`select published_at from kairo.channels where channel_id = ${ctx.channelId}`;
  const lifetime = ch?.published_at ? new Date(ch.published_at).toISOString().slice(0, 10) : addDays(today, -365);
  const periods = [addDays(today, -27), addDays(today, -89), lifetime];
  let stored = 0;
  for (const def of BREAKDOWNS) {
    const key = `breakdown:${def.dims}`;
    if ((await availability(key)) === "unsupported") continue;
    let total = 0;
    try {
      for (const start of periods) {
        const p: Record<string, string> = { ids: "channel==MINE", startDate: start, endDate: today,
          dimensions: def.dims, metrics: def.metrics };
        if (def.sort) p.sort = def.sort;
        if (def.max) p.maxResults = String(def.max);
        const rows = toObjects(await youtubeAnalytics<AnalyticsResult>(p));
        const dimNames = def.dims.split(",");
        for (const r of rows) {
          const value = dimNames.map((d) => String(r[d])).join("|");
          const metrics = Object.fromEntries(def.metrics.split(",").map((m) => [m, Number(r[m])]));
          await sql`insert into kairo.breakdowns (scope, scope_id, dimension, dimension_value, period_start, period_end, metrics)
                    values ('channel', ${ctx.channelId}, ${def.dims}, ${value}, ${start}, ${today}, ${sql.json(metrics)})
                    on conflict (scope, scope_id, dimension, dimension_value, period_start, period_end)
                    do update set metrics = excluded.metrics, fetched_at = now()`;
        }
        total += rows.length;
      }
      stored += total;
      await setAvailability(key, total > 0 ? "available" : "unverified", "analytics",
        total > 0 ? null : "YouTube вернул пустой ответ: мало данных или порог приватности");
    } catch (e) {
      if (!(e instanceof GoogleApiError && (e.cls === "unsupported" || e.cls === "forbidden"))) throw e;
      await setAvailability(key, "unsupported", "analytics", e.message.slice(0, 300));
    }
  }
  return { rows: stored };
}

/** Lifetime audience retention curve for one video (100 points of elapsedVideoTimeRatio). */
async function jobVideoRetention(_ctx: Ctx, params: { video_id: string; start: string; end: string }) {
  const sql = db();
  const base = { ids: "channel==MINE", startDate: params.start, endDate: params.end,
    dimensions: "elapsedVideoTimeRatio", filters: `video==${params.video_id}` };
  let rows: Array<Record<string, string | number>>;
  try {
    rows = toObjects(await youtubeAnalytics<AnalyticsResult>({ ...base, metrics: "audienceWatchRatio,relativeRetentionPerformance" }));
  } catch (e) {
    if (!(e instanceof GoogleApiError && e.cls === "unsupported")) throw e;
    rows = toObjects(await youtubeAnalytics<AnalyticsResult>({ ...base, metrics: "audienceWatchRatio" }));
  }
  for (const r of rows) {
    await sql`insert into kairo.video_retention (video_id, period_start, period_end, elapsed_ratio,
                                                 audience_watch_ratio, relative_retention_performance)
              values (${params.video_id}, ${params.start}, ${params.end}, ${Number(r.elapsedVideoTimeRatio)},
                      ${r.audienceWatchRatio ?? null}, ${r.relativeRetentionPerformance ?? null})
              on conflict (video_id, period_start, period_end, elapsed_ratio) do update set
                audience_watch_ratio = excluded.audience_watch_ratio,
                relative_retention_performance = excluded.relative_retention_performance, fetched_at = now()`;
  }
  return { points: rows.length };
}

async function jobVideoRetentionFanout(_ctx: Ctx) {
  const sql = db();
  const today = pacificToday();
  const vids = await sql`select video_id, published_at from kairo.videos where removed_at is null and published_at is not null`;
  for (const v of vids) {
    const start = new Date(v.published_at).toISOString().slice(0, 10);
    await sql`select kairo.schedule_job('video_retention', ${sql.json({ video_id: v.video_id, start, end: today } as never)},
              ${`video_retention:${v.video_id}:${today}`}, 7::smallint)`;
  }
  return { queued: vids.length };
}

// ---------- analyst + reports (database only, no YouTube quota) ----------
async function jobAnalyst(_ctx: Ctx) {
  const r = await runAnalyst();
  return r ? { insights: r.insights, forecasts: r.forecasts } : { skipped: "no_channel" };
}

async function jobReport(_ctx: Ctx, params: { kind: ReportKind; period_start: string; period_end: string }) {
  await runAnalyst(); // fresh insights for the report
  return await deliverReport(params.kind, params.period_start, params.period_end);
}

/** Local wall-clock parts in the owner's timezone. */
export function localParts(tz: string, now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    weekday: "short", hourCycle: "h23",
  }).formatToParts(now).map((x) => [x.type, x.value]));
  const dow = ({ Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 } as Record<string, number>)[p.weekday];
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, dow, day: Number(p.day) };
}

/** Which reports are due now: [kind, period_start, period_end] in the owner's local dates. */
export function dueReports(
  st: { timezone: string; report_daily_enabled: boolean; report_daily_time: string; report_weekly_enabled: boolean;
        report_weekly_dow: number; report_monthly_enabled: boolean },
  now = new Date(),
): Array<[ReportKind, string, string]> {
  const lp = localParts(st.timezone, now);
  if (lp.time < String(st.report_daily_time).slice(0, 5)) return [];
  const out: Array<[ReportKind, string, string]> = [];
  if (st.report_daily_enabled) out.push(["daily", addDays(lp.date, -1), lp.date]);
  if (st.report_weekly_enabled && lp.dow === st.report_weekly_dow) out.push(["weekly", addDays(lp.date, -7), lp.date]);
  if (st.report_monthly_enabled && lp.day === 1) out.push(["monthly", addDays(lp.date, -30), lp.date]);
  return out;
}

const HANDLERS: Record<string, (ctx: Ctx, params: never) => Promise<unknown>> = {
  analyst: jobAnalyst,
  report: jobReport as never,
  channel_breakdowns: jobChannelBreakdowns,
  video_retention: jobVideoRetention as never,
  video_retention_fanout: jobVideoRetentionFanout,
  video_stats: jobVideoStats,
  channel_snapshot: jobChannelSnapshot,
  video_inventory: jobVideoInventory,
  channel_daily: jobChannelDaily as never,
  video_daily: jobVideoDaily as never,
  video_daily_fanout: jobVideoDailyFanout,
  channel_backfill: jobChannelBackfill,
};

// ---------- scheduler ----------
function hourBucket(d = new Date()) {
  return d.toISOString().slice(0, 13);
}

export async function schedule(ctx: Ctx) {
  const sql = db();
  const today = pacificToday();
  const hour = hourBucket();
  const sixHour = `${today}T${Math.floor(new Date().getUTCHours() / 6)}`;
  const enqueue = (type: string, params: unknown, key: string, prio: number) =>
    sql`select kairo.schedule_job(${type}, ${sql.json(params as never)}, ${key}, ${prio}::smallint)`;
  const tenMin = new Date(Math.floor(Date.now() / 600_000) * 600_000).toISOString().slice(0, 16);
  await enqueue("channel_snapshot", {}, `channel_snapshot:${hour}`, 2);
  await enqueue("video_stats", {}, `video_stats:${tenMin}`, 1);
  await enqueue("video_inventory", {}, `video_inventory:${hour}`, 3);
  await enqueue("channel_daily", { start: addDays(today, -35), end: today }, `channel_daily_recent:${sixHour}`, 4);
  await enqueue("video_daily_fanout", {}, `video_daily_fanout:${today}`, 5);
  await enqueue("channel_backfill", {}, `channel_backfill_plan:${ctx.channelId}`, 8);
  await enqueue("channel_breakdowns", {}, `channel_breakdowns:${today}`, 6);
  await enqueue("video_retention_fanout", {}, `video_retention_fanout:${today}`, 7);
  await enqueue("analyst", {}, `analyst:${hour}`, 5);
  const [st] = await sql`select * from kairo.app_settings where id = 1`;
  if (st) {
    for (const [kind, ps, pe] of dueReports(st as never)) {
      await enqueue("report", { kind, period_start: ps, period_end: pe }, `report:${kind}:${pe}`, 2);
    }
  }
}

// ---------- runner ----------
export interface RunSummary {
  status: "ok" | "not_connected" | "quota_paused";
  ran: number;
  succeeded: number;
  failed: number;
  errors: string[];
}

export async function runSync(worker: string, budgetMs = 100_000): Promise<RunSummary> {
  const sql = db();
  const t0 = Date.now();
  const summary: RunSummary = { status: "ok", ran: 0, succeeded: 0, failed: 0, errors: [] };

  await sql`select kairo.requeue_stale_jobs(interval '10 minutes')`;
  await sql`delete from kairo.sync_jobs where status = 'succeeded' and finished_at < now() - interval '14 days'`;

  const ctx = await context();
  if (!ctx) {
    summary.status = "not_connected";
    return summary;
  }
  try {
    await getAccessToken();
  } catch (e) {
    if (e instanceof NotConnectedError) {
      summary.status = "not_connected";
      return summary;
    }
    throw e;
  }
  await schedule(ctx);

  while (Date.now() - t0 < budgetMs) {
    const jobs = await sql`select * from kairo.claim_jobs(${worker}, 3)`;
    if (jobs.length === 0) break;
    for (const job of jobs) {
      summary.ran++;
      const handler = HANDLERS[job.job_type];
      try {
        if (!handler) throw new Error(`unknown job type ${job.job_type}`);
        const result = await handler(ctx, job.params as never);
        await sql`update kairo.sync_jobs set status = 'succeeded', finished_at = now(), locked_at = null,
                    last_error = ${result ? JSON.stringify(result).slice(0, 300) : null}
                  where id = ${job.id}`;
        summary.succeeded++;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        summary.failed++;
        summary.errors.push(`${job.job_type}: ${msg}`.slice(0, 200));
        if (e instanceof GoogleApiError && e.cls === "quota") {
          // Pause everything until the Data API quota resets (Pacific midnight).
          await sql`update kairo.sync_jobs set status = 'queued', locked_at = null, attempts = attempts - 1,
                      next_run_at = ${nextPacificMidnight()}, last_error = 'quota exceeded'
                    where id = ${job.id} or status = 'queued'`;
          summary.status = "quota_paused";
          return summary;
        }
        if (e instanceof NotConnectedError) {
          await sql`update kairo.sync_jobs set status = 'queued', locked_at = null, attempts = attempts - 1,
                      last_error = 'not connected' where id = ${job.id}`;
          summary.status = "not_connected";
          return summary;
        }
        const permanent = e instanceof GoogleApiError && ["unsupported", "forbidden", "not_found"].includes(e.cls);
        const delayMin = Math.min(360, 2 ** job.attempts * 5);
        await sql`update kairo.sync_jobs set
                    status = case when ${permanent} or attempts >= max_attempts then 'failed' else 'queued' end,
                    finished_at = case when ${permanent} or attempts >= max_attempts then now() end,
                    next_run_at = now() + make_interval(mins => ${delayMin}),
                    locked_at = null, last_error = ${msg.slice(0, 500)}
                  where id = ${job.id}`;
      }
    }
  }
  return summary;
}
