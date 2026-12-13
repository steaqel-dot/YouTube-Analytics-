// Telegram reports built from stored real data. Missing history is stated, never filled in.
import { db } from "./db.ts";
import { latestInsights } from "./insights.ts";
import { sendOwnerMessage } from "./telegram-bot.ts";

export type ReportKind = "daily" | "weekly" | "monthly" | "custom";
const WINDOW_DAYS: Record<ReportKind, number> = { daily: 1, weekly: 7, monthly: 30, custom: 1 };
const H = 3600_000;
const nf = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });
const n0 = (x: number) => nf.format(Math.round(x));
const signed = (x: number) => (x > 0 ? "+" : x < 0 ? "−" : "") + n0(Math.abs(x));
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function miniAppUrl(): string {
  return Deno.env.get("MINIAPP_URL") ?? "https://steaqel-dot.github.io/YouTube-Analytics-/";
}

function shortDate(d: string, tz = "Asia/Almaty") {
  return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: tz }).format(new Date(d));
}

export async function buildReport(kind: ReportKind) {
  const sql = db();
  const days = WINDOW_DAYS[kind];
  const hours = days * 24;
  const [ch] = await sql`select channel_id, title from kairo.channels order by updated_at desc limit 1`;
  if (!ch) throw new Error("Канал не подключён");

  // --- live counters from Data API snapshots ---
  const vids = await sql`
    with latest as (
      select distinct on (video_id) video_id, view_count from kairo.video_snapshots order by video_id, captured_at desc),
    past as (
      select distinct on (video_id) video_id, view_count from kairo.video_snapshots
       where captured_at <= now() - make_interval(hours => ${hours}) + interval '30 minutes'
       order by video_id, captured_at desc)
    select v.video_id, v.title, v.published_at, l.view_count as now, p.view_count as before
      from kairo.videos v join latest l using (video_id) left join past p using (video_id)
     where v.removed_at is null`;
  let gained = 0, incomplete = 0;
  const movers: Array<{ title: string; d: number }> = [];
  for (const v of vids) {
    const pubInWindow = v.published_at && new Date(v.published_at).getTime() > Date.now() - hours * H;
    const before = v.before !== null ? Number(v.before) : pubInWindow ? 0 : null;
    if (before === null) {
      incomplete++;
      continue;
    }
    const d = Number(v.now) - before;
    gained += d;
    movers.push({ title: v.title, d });
  }
  movers.sort((a, b) => b.d - a.d);
  const total = vids.reduce((s, v) => s + Number(v.now ?? 0), 0);
  const newVideos = vids.filter((v) => v.published_at && new Date(v.published_at).getTime() > Date.now() - hours * H);

  const [subs] = await sql`
    select (select subscriber_count from kairo.channel_snapshots where channel_id = ${ch.channel_id}
             order by captured_at desc limit 1) as now,
           (select subscriber_count from kairo.channel_snapshots where channel_id = ${ch.channel_id}
             and captured_at <= now() - make_interval(hours => ${hours}) + interval '30 minutes'
             order by captured_at desc limit 1) as before`;

  // --- Analytics API (lagged) ---
  const an = await sql`
    select date::text, views, estimated_minutes_watched, subscribers_gained, subscribers_lost, is_final
      from kairo.channel_daily where channel_id = ${ch.channel_id} and views is not null
     order by date desc limit ${days}`;
  const insights = await latestInsights();

  const L: string[] = [];
  const title = kind === "daily" ? "Ежедневный отчёт" : kind === "weekly" ? "Отчёт за неделю"
    : kind === "monthly" ? "Отчёт за 30 дней" : "Тестовый отчёт";
  L.push(`<b>${esc(ch.title ?? "KAIRO")} · ${title}</b>`);
  L.push(`<i>${new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Almaty" }).format(new Date())} (Алматы)</i>`);
  L.push("");
  const span = days === 1 ? "24 ч" : `${days} дн.`;
  if (movers.length) {
    L.push(`👁 Просмотры за ${span}: <b>${signed(gained)}</b>${incomplete ? ` <i>(без ${incomplete} видео — история снимков короче периода)</i>` : ""}`);
  } else {
    L.push(`👁 Просмотры за ${span}: <i>история снимков пока короче периода</i>`);
  }
  L.push(`Всего на видео: ${n0(total)}`);
  if (subs?.now !== null && subs?.now !== undefined) {
    L.push(`👥 Подписчики: <b>${n0(Number(subs.now))}</b>` +
      (subs.before !== null ? ` (${signed(Number(subs.now) - Number(subs.before))})` : " <i>(изменение: истории пока мало)</i>"));
  }
  if (newVideos.length) L.push(`🆕 Новых видео: ${newVideos.length}`);
  const top = movers.filter((m) => m.d > 0).slice(0, 3);
  if (top.length) {
    L.push("");
    L.push(`<b>Лидеры за ${span}</b>`);
    top.forEach((m, i) => L.push(`${i + 1}. ${esc(m.title)} — ${signed(m.d)}`));
  }

  L.push("");
  L.push("<b>YouTube Analytics</b>");
  if (!an.length) {
    L.push("<i>Данных пока нет.</i>");
  } else {
    const sum = (f: (r: Record<string, unknown>) => number) => an.reduce((s, r) => s + f(r), 0);
    const from = an[an.length - 1].date, to = an[0].date;
    const prelim = an.some((r) => !r.is_final);
    L.push(`${from === to ? shortDate(to + "T12:00:00Z") : `${shortDate(from + "T12:00:00Z")} – ${shortDate(to + "T12:00:00Z")}`}` +
      (prelim ? " <i>(предварительно, YouTube уточняет до 7 дней)</i>" : ""));
    L.push(`Просмотры: ${n0(sum((r) => Number(r.views)))} · Время: ${(sum((r) => Number(r.estimated_minutes_watched ?? 0)) / 60).toFixed(1).replace(".", ",")} ч`);
    L.push(`Подписки: ${signed(sum((r) => Number(r.subscribers_gained ?? 0) - Number(r.subscribers_lost ?? 0)))}`);
    L.push("<i>Аналитика приходит с задержкой 1–3 дня.</i>");
  }

  const ins = insights?.insights ?? [];
  if (ins.length) {
    L.push("");
    L.push("<b>Аналитик</b>");
    const icon = { positive: "▲", negative: "▼", neutral: "•" } as const;
    for (const i of ins.slice(0, 5)) L.push(`${icon[i.tone] ?? "•"} <b>${esc(i.title)}</b>\n${esc(i.body)}`);
  }

  return {
    html: L.join("\n"),
    data: {
      channel_id: ch.channel_id, window_hours: hours, views_gained: movers.length ? gained : null, incomplete_videos: incomplete,
      total_views: total, subscribers: subs?.now ?? null, subscribers_before: subs?.before ?? null,
      top: top, analytics_days: an.length, insights: ins.length,
    },
  };
}

/** Builds, stores and sends one report. Idempotent per (kind, period): a delivered report is never re-sent. */
export async function deliverReport(kind: ReportKind, periodStart: string, periodEnd: string, force = false) {
  const sql = db();
  if (!force) {
    const [done] = await sql`select id from kairo.reports where kind = ${kind} and period_start = ${periodStart}
                              and period_end = ${periodEnd} and status = 'delivered'`;
    if (done) return { skipped: true };
  }
  const { html, data } = await buildReport(kind);
  const [row] = await sql`
    insert into kairo.reports (kind, period_start, period_end, data, narrative, status)
    values (${kind}, ${periodStart}, ${periodEnd}, ${sql.json(data as never)}, ${html}, 'generated')
    on conflict (kind, period_start, period_end) do update
      set data = excluded.data, narrative = excluded.narrative, status = 'generated', generated_at = now(), error = null
    returning id`;
  const res = await sendOwnerMessage(html, {
    inline_keyboard: [[{ text: "Открыть KAIRO", web_app: { url: miniAppUrl() } }]],
  });
  if (res.ok) {
    await sql`update kairo.reports set status = 'delivered', delivered_at = now(), telegram_message_id = ${res.messageId}
               where id = ${row.id}`;
  } else {
    await sql`update kairo.reports set status = 'failed', error = ${res.error} where id = ${row.id}`;
    throw new Error(`Telegram: ${res.error}`);
  }
  return { delivered: true, id: row.id };
}

export async function recentReports() {
  return await db()`select id, kind, period_start::text, period_end::text, status, generated_at, delivered_at, error
                      from kairo.reports order by generated_at desc limit 10`;
}
