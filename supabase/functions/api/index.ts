// KAIRO ANALYTICS — single API for the Mini App.
// Deployed with verify_jwt = false: authentication is Telegram initData + owner check (see _shared/owner.ts).
import { corsHeaders, errorResponse, HttpError, json } from "../_shared/http.ts";
import { requireOwner } from "../_shared/owner.ts";
import { db } from "../_shared/db.ts";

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
    settings: { timezone: settings?.timezone ?? "Asia/Almaty" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  try {
    const r = route(req);
    if (req.method === "GET" && r === "/health") return await health(req);
    if (req.method === "GET" && r === "/me") return await me(req);
    throw new HttpError(404, "not_found", "Неизвестный маршрут");
  } catch (e) {
    return errorResponse(req, e);
  }
});
