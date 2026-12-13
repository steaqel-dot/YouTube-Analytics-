// KAIRO ANALYTICS — single API for the Mini App.
// Deployed with verify_jwt = false: authentication is Telegram initData + owner check (see _shared/owner.ts).
import { corsHeaders, errorResponse, HttpError, json } from "../_shared/http.ts";
import { requireOwner } from "../_shared/owner.ts";
import { audit, db } from "../_shared/db.ts";
import { disconnect, NotConnectedError, oauthConfig, startAuthorization } from "../_shared/google.ts";
import { fetchMyChannels, syncChannel } from "../_shared/channel.ts";
import { GoogleApiError } from "../_shared/retry.ts";
import {
  analystView, audience, overview, reportSettings, syncStatus, updateReportSettings, videoDetail, videos,
} from "./analytics.ts";
import { deliverReport, recentReports } from "../_shared/report.ts";

function route(req: Request): string {
  // Hosted path looks like /api/<route> (function name first); keep only <route>.
  const path = new URL(req.url).pathname;
  const i = path.indexOf("/api");
  const rest = i >= 0 ? path.slice(i + 4) : path;
  return rest.replace(/\/+$/, "") || "/";
}

async function health(req: Request): Promise<Response> {
  let dbOk = false;
  try {
    await db()`select 1`;
    dbOk = true;
  } catch (e) {
    console.error("health db", e);
  }
  return json(req, dbOk ? 200 : 503, { ok: dbOk, db: dbOk, time: new Date().toISOString() });
}

async function me(req: Request): Promise<Response> {
  const user = await requireOwner(req);
  const sql = db();
  const [conn] = await sql`
    select status, google_email, granted_scopes, last_refreshed_at, last_error
      from kairo.google_connections
     order by (status = 'active') desc, created_at desc
     limit 1`;
  const [channel] = await sql`
    select channel_id, title, handle, thumbnails, monetization_status, updated_at
      from kairo.channels order by updated_at desc limit 1`;
  const [settings] = await sql`select timezone from kairo.app_settings where id = 1`;
  const [snapshot] = channel
    ? await sql`select captured_at, subscriber_count, view_count, video_count, hidden_subscriber_count
                  from kairo.channel_snapshots where channel_id = ${channel.channel_id}
                 order by captured_at desc limit 1`
    : [];
  return json(req, 200, {
    user: { id: user.id, first_name: user.first_name ?? null, username: user.username ?? null },
    youtube: conn
      ? {
        status: conn.status,
        google_email: conn.google_email,
        scopes: conn.granted_scopes,
        last_refreshed_at: conn.last_refreshed_at,
        last_error: conn.last_error,
      }
      : { status: "not_connected" },
    channel: channel ?? null,
    snapshot: snapshot ?? null,
    settings: { timezone: settings?.timezone ?? "Asia/Almaty" },
    setup: (() => {
      const c = oauthConfig();
      return { google_configured: c.missing.length === 0 && c.problems.length === 0, google_problems: [...c.missing.map((m) => `Не задан ${m}`), ...c.problems] };
    })(),
  });
}

async function connectionStart(req: Request): Promise<Response> {
  const user = await requireOwner(req);
  const cfg = oauthConfig();
  if (cfg.missing.length || cfg.problems.length) {
    throw new HttpError(503, "google_not_configured", [...cfg.missing.map((m) => `Не задан ${m}`), ...cfg.problems].join("; "));
  }
  const url = await startAuthorization(user.id);
  await audit("oauth_started", user.id);
  return json(req, 200, { url });
}

async function connectionDisconnect(req: Request): Promise<Response> {
  const user = await requireOwner(req);
  await disconnect();
  await audit("oauth_disconnected_by_owner", user.id);
  return json(req, 200, { ok: true });
}

async function channelRefresh(req: Request): Promise<Response> {
  await requireOwner(req);
  try {
    const [conn] = await db()`select id from kairo.google_connections where status = 'active' limit 1`;
    const channels = await fetchMyChannels();
    const expected = Deno.env.get("EXPECTED_CHANNEL_ID")?.trim();
    const ch = expected ? channels.find((c) => c.id === expected) : channels[0];
    if (!ch) throw new HttpError(404, "no_channel", "Канал не найден в подключённом аккаунте");
    await syncChannel(conn?.id ?? null, ch);
    return json(req, 200, { ok: true });
  } catch (e) {
    if (e instanceof NotConnectedError) throw new HttpError(409, "not_connected", "YouTube не подключён");
    if (e instanceof GoogleApiError) {
      throw new HttpError(502, `google_${e.cls}`, `YouTube API: ${e.reason}`, { reason: e.reason });
    }
    throw e;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  try {
    const r = route(req);
    if (req.method === "GET" && r === "/health") return await health(req);
    if (req.method === "GET" && r === "/me") return await me(req);
    if (req.method === "POST" && r === "/connection/start") return await connectionStart(req);
    if (req.method === "POST" && r === "/connection/disconnect") return await connectionDisconnect(req);
    if (req.method === "POST" && r === "/channel/refresh") return await channelRefresh(req);
    if (req.method === "GET" && r === "/overview") {
      await requireOwner(req);
      const d = Number(new URL(req.url).searchParams.get("days") ?? 28);
      return json(req, 200, await overview([7, 28, 90, 365].includes(d) ? d : 28));
    }
    if (req.method === "GET" && r === "/videos") {
      await requireOwner(req);
      return json(req, 200, await videos());
    }
    if (req.method === "GET" && r === "/audience") {
      await requireOwner(req);
      const p = new URL(req.url).searchParams.get("period") ?? "28";
      return json(req, 200, await audience(["28", "90", "all"].includes(p) ? p : "28"));
    }
    if (req.method === "GET" && r.startsWith("/videos/")) {
      await requireOwner(req);
      const id = decodeURIComponent(r.slice(8));
      if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) throw new HttpError(400, "bad_video_id", "Неверный ID видео");
      const d = await videoDetail(id);
      if (!d) throw new HttpError(404, "not_found", "Видео не найдено");
      return json(req, 200, d);
    }
    if (req.method === "GET" && r === "/sync/status") {
      await requireOwner(req);
      return json(req, 200, await syncStatus());
    }
    if (req.method === "POST" && r === "/sync/run") {
      const user = await requireOwner(req);
      await audit("sync_run_manual", user.id);
      // Fire-and-forget: same path as pg_cron, so the worker runs with its own time budget.
      const [r] = await db()`
        select net.http_post(
          url := ${Deno.env.get("SUPABASE_URL") + "/functions/v1/sync-worker"},
          headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret',
            (select decrypted_secret from vault.decrypted_secrets where name = 'kairo_cron_secret')),
          body := '{}'::jsonb, timeout_milliseconds := 150000) as request_id`;
      return json(req, 202, { started: true, request_id: r.request_id });
    }
    if (req.method === "GET" && r === "/analyst") {
      await requireOwner(req);
      return json(req, 200, await analystView());
    }
    if (req.method === "GET" && r === "/reports") {
      await requireOwner(req);
      return json(req, 200, { settings: await reportSettings(), reports: await recentReports() });
    }
    if (req.method === "POST" && r === "/reports/settings") {
      const user = await requireOwner(req);
      const body = await req.json().catch(() => ({}));
      await audit("report_settings_changed", user.id, body);
      return json(req, 200, { settings: await updateReportSettings(body) });
    }
    if (req.method === "POST" && r === "/reports/test") {
      const user = await requireOwner(req);
      const [recent] = await db()`select 1 from kairo.reports where kind = 'custom' and generated_at > now() - interval '1 minute'`;
      if (recent) throw new HttpError(429, "too_often", "Тестовый отчёт можно отправлять раз в минуту");
      await audit("report_test", user.id);
      const stamp = new Date().toISOString().slice(0, 10);
      try {
        await deliverReport("custom", stamp, stamp, true);
      } catch (e) {
        throw new HttpError(502, "report_failed", `Не удалось отправить отчёт: ${e instanceof Error ? e.message : e}`);
      }
      return json(req, 200, { sent: true });
    }
    throw new HttpError(404, "not_found", "Неизвестный маршрут");
  } catch (e) {
    return errorResponse(req, e);
  }
});
