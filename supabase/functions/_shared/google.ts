// Google OAuth 2.0 (authorization code + PKCE) and safe access-token management.
import { db } from "./db.ts";
import { b64url, open, randomBytes, seal, sha256 } from "./crypto.ts";
import { GoogleApiError, parseGoogleError, withRetry } from "./retry.ts";
import { notifyOwner } from "./telegram-bot.ts";

export const SCOPE_YT = "https://www.googleapis.com/auth/youtube.readonly";
export const SCOPE_ANALYTICS = "https://www.googleapis.com/auth/yt-analytics.readonly";
export const SCOPE_MONETARY = "https://www.googleapis.com/auth/yt-analytics-monetary.readonly";
export const REQUIRED_SCOPES = [SCOPE_YT, SCOPE_ANALYTICS];
export const ALL_SCOPES = [SCOPE_YT, SCOPE_ANALYTICS, SCOPE_MONETARY];

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const STATE_TTL_MS = 10 * 60 * 1000;
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

export class NotConnectedError extends Error {
  constructor(public status: "not_connected" | "revoked" | "error") {
    super(`youtube connection: ${status}`);
  }
}

export function oauthConfig() {
  // Values pasted on a phone often carry spaces/newlines: normalise them.
  const clientId = Deno.env.get("GOOGLE_CLIENT_ID")?.replace(/\s+/g, "") ?? "";
  const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET")?.replace(/\s+/g, "") ?? "";
  const redirectUri = Deno.env.get("GOOGLE_REDIRECT_URI")?.trim() ??
    `${Deno.env.get("SUPABASE_URL")}/functions/v1/oauth-google/callback`;
  const missing = [!clientId && "GOOGLE_CLIENT_ID", !clientSecret && "GOOGLE_CLIENT_SECRET"].filter(Boolean) as string[];
  // Format checks only; values are never returned to the client.
  const problems: string[] = [];
  if (clientId && !/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(clientId)) {
    problems.push(clientId.startsWith("GOCSPX-")
      ? "GOOGLE_CLIENT_ID содержит секрет (GOCSPX-…), а не Client ID — значения перепутаны"
      : "GOOGLE_CLIENT_ID не похож на Client ID: он должен заканчиваться на .apps.googleusercontent.com");
  }
  if (clientSecret && !clientSecret.startsWith("GOCSPX-")) {
    problems.push(clientSecret.endsWith(".apps.googleusercontent.com")
      ? "GOOGLE_CLIENT_SECRET содержит Client ID — значения перепутаны"
      : "GOOGLE_CLIENT_SECRET не похож на секрет: он должен начинаться с GOCSPX-");
  }
  return { clientId, clientSecret, redirectUri, missing, problems };
}

async function logCall(api: string, endpoint: string, status: number, ms: number, reason: string | null, cost = 0) {
  try {
    await db()`insert into kairo.api_call_log (api, endpoint, quota_cost, http_status, error_reason, duration_ms)
               values (${api}, ${endpoint}, ${cost}, ${status}, ${reason}, ${ms})`;
  } catch (e) {
    console.error("api_call_log", e);
  }
}

/** Creates a one-time state + PKCE verifier and returns the Google consent URL. */
export async function startAuthorization(telegramUserId: number): Promise<string> {
  const cfg = oauthConfig();
  const state = b64url(randomBytes(32));
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(await sha256(verifier));
  const sealed = await seal(verifier);
  const sql = db();
  await sql`delete from kairo.oauth_states where expires_at < now() - interval '1 day'`;
  await sql`insert into kairo.oauth_states (state_hash, code_verifier_enc, code_verifier_iv, telegram_user_id, expires_at)
            values (${await sha256(state)}, ${sealed.ct}, ${sealed.iv}, ${telegramUserId},
                    ${new Date(Date.now() + STATE_TTL_MS)})`;
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: ALL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return `${AUTH_URL}?${params}`;
}

/** Validates and consumes the state; returns the PKCE verifier. Throws on reuse/expiry/unknown. */
export async function consumeState(state: string): Promise<{ verifier: string; telegramUserId: number }> {
  const rows = await db()`
    update kairo.oauth_states set used_at = now()
     where state_hash = ${await sha256(state)} and used_at is null and expires_at > now()
    returning code_verifier_enc, code_verifier_iv, telegram_user_id`;
  if (rows.length !== 1) throw new Error("invalid_state");
  const r = rows[0];
  return { verifier: await open(r.code_verifier_enc, r.code_verifier_iv), telegramUserId: Number(r.telegram_user_id) };
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type: string;
}

async function tokenRequest(body: Record<string, string>, label: string): Promise<TokenResponse> {
  return await withRetry(async () => {
    const t0 = Date.now();
    let res: Response;
    try {
      res = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(body),
      });
    } catch (e) {
      await logCall("oauth", label, 0, Date.now() - t0, "network");
      throw e;
    }
    if (!res.ok) {
      const err = await parseGoogleError(res);
      await logCall("oauth", label, res.status, Date.now() - t0, err.reason);
      throw err;
    }
    await logCall("oauth", label, res.status, Date.now() - t0, null);
    return await res.json() as TokenResponse;
  });
}

export async function exchangeCode(code: string, verifier: string): Promise<TokenResponse> {
  const cfg = oauthConfig();
  return await tokenRequest({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: cfg.redirectUri,
    grant_type: "authorization_code",
    code_verifier: verifier,
  }, "token.exchange");
}

/** Stores a freshly authorized connection; any previous active connection becomes 'revoked'. */
export async function saveConnection(tokens: TokenResponse, scopes: string[]): Promise<string> {
  if (!tokens.refresh_token) throw new Error("no_refresh_token");
  const rt = await seal(tokens.refresh_token);
  const at = await seal(tokens.access_token);
  const expiresAt = new Date(Date.now() + tokens.expires_in * 1000);
  return await db().begin(async (tx) => {
    await tx`update kairo.google_connections set status = 'revoked', revoked_at = now()
              where status = 'active'`;
    const [row] = await tx`
      insert into kairo.google_connections
        (status, granted_scopes, refresh_token_enc, refresh_token_iv, access_token_enc, access_token_iv,
         access_token_expires_at, last_refreshed_at)
      values ('active', ${scopes}, ${rt.ct}, ${rt.iv}, ${at.ct}, ${at.iv}, ${expiresAt}, now())
      returning id`;
    return row.id as string;
  }) as string;
}

async function markRevoked(connectionId: string, reason: string) {
  await db()`update kairo.google_connections set status = 'revoked', revoked_at = now(), last_error = ${reason}
              where id = ${connectionId} and status = 'active'`;
  await db()`insert into kairo.audit_log (event, details) values ('oauth_revoked', ${db().json({ reason })})`;
  await notifyOwner(
    "⚠️ <b>KAIRO:</b> доступ к YouTube отозван или истёк. Синхронизация остановлена.\n" +
      "Откройте приложение и нажмите «Подключить YouTube».",
  );
}

/**
 * Returns a valid access token for the active connection, refreshing it if it expires within 5 minutes.
 * Refresh is single-flight across concurrent invocations via a transaction-scoped advisory lock.
 */
export async function getAccessToken(force = false): Promise<{ token: string; connectionId: string }> {
  const sql = db();
  const read = async () => {
    const [c] = await sql`select id, status, access_token_enc, access_token_iv, access_token_expires_at, key_version
                            from kairo.google_connections where status = 'active' limit 1`;
    return c;
  };
  const c = await read();
  if (!c) {
    const [any] = await sql`select status from kairo.google_connections order by created_at desc limit 1`;
    throw new NotConnectedError(any ? any.status : "not_connected");
  }
  const fresh = (row: typeof c) =>
    row.access_token_enc && new Date(row.access_token_expires_at).getTime() - Date.now() > REFRESH_MARGIN_MS;
  if (!force && fresh(c)) {
    return { token: await open(c.access_token_enc, c.access_token_iv, c.key_version), connectionId: c.id };
  }

  return await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('kairo_google_refresh'))`;
    const [row] = await tx`select id, status, refresh_token_enc, refresh_token_iv, access_token_enc, access_token_iv,
                                  access_token_expires_at, key_version
                             from kairo.google_connections where id = ${c.id}`;
    if (row.status !== "active") throw new NotConnectedError(row.status);
    // Another invocation may have refreshed while we waited for the lock.
    if (!force && fresh(row)) {
      return { token: await open(row.access_token_enc, row.access_token_iv, row.key_version), connectionId: row.id };
    }
    const cfg = oauthConfig();
    const refreshToken = await open(row.refresh_token_enc, row.refresh_token_iv, row.key_version);
    let t: TokenResponse;
    try {
      t = await tokenRequest({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }, "token.refresh");
    } catch (e) {
      if (e instanceof GoogleApiError && (e.reason === "invalid_grant" || e.reason === "unauthorized_client")) {
        // Marked revoked + owner notified after this transaction ends (see .catch below).
        await tx`update kairo.google_connections set last_error = ${e.reason} where id = ${row.id}`;
        throw new NotConnectedError("revoked");
      }
      await tx`update kairo.google_connections set last_error = ${String((e as Error).message).slice(0, 500)}
                where id = ${row.id}`;
      throw e;
    }
    const at = await seal(t.access_token);
    await tx`update kairo.google_connections
                set access_token_enc = ${at.ct}, access_token_iv = ${at.iv}, key_version = ${1},
                    access_token_expires_at = ${new Date(Date.now() + t.expires_in * 1000)},
                    last_refreshed_at = now(), last_error = null
              where id = ${row.id}`;
    return { token: t.access_token, connectionId: row.id };
  }).catch(async (e) => {
    if (e instanceof NotConnectedError && e.status === "revoked") await markRevoked(c.id, "invalid_grant");
    throw e;
  }) as { token: string; connectionId: string };
}

/** Revokes the refresh token at Google and marks the connection revoked. Stored analytics are kept. */
export async function disconnect(): Promise<void> {
  const [c] = await db()`select id, refresh_token_enc, refresh_token_iv, key_version
                           from kairo.google_connections where status = 'active' limit 1`;
  if (!c) return;
  const rt = await open(c.refresh_token_enc, c.refresh_token_iv, c.key_version);
  const t0 = Date.now();
  const res = await fetch(REVOKE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: rt }),
  }).catch(() => null);
  await logCall("oauth", "token.revoke", res?.status ?? 0, Date.now() - t0, res && res.ok ? null : "revoke_failed");
  await db()`update kairo.google_connections set status = 'revoked', revoked_at = now(), last_error = 'disconnected_by_owner'
              where id = ${c.id}`;
}

/** Data API v3 GET with quota accounting, one auth refresh on 401 and short retries. */
export async function youtubeData<T>(
  resource: string,
  params: Record<string, string>,
  quotaCost = 1,
  tokenOverride?: string,
): Promise<T> {
  const url = `https://www.googleapis.com/youtube/v3/${resource}?${new URLSearchParams(params)}`;
  const call = async (force: boolean): Promise<T> => {
    const token = tokenOverride ?? (await getAccessToken(force)).token;
    return await withRetry(async () => {
      const t0 = Date.now();
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) {
        const err = await parseGoogleError(res);
        await logCall("data", `${resource}.list`, res.status, Date.now() - t0, err.reason, quotaCost);
        throw err;
      }
      await logCall("data", `${resource}.list`, res.status, Date.now() - t0, null, quotaCost);
      return await res.json() as T;
    });
  };
  try {
    return await call(false);
  } catch (e) {
    if (!tokenOverride && e instanceof GoogleApiError && e.cls === "auth") return await call(true);
    throw e;
  }
}

export async function youtubeAnalytics<T>(params: Record<string, string>): Promise<T> {
  const url = `https://youtubeanalytics.googleapis.com/v2/reports?${new URLSearchParams(params)}`;
  const call = async (force: boolean): Promise<T> => {
    const { token } = await getAccessToken(force);
    return await withRetry(async () => {
      const t0 = Date.now();
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) {
        const err = await parseGoogleError(res);
        await logCall("analytics", "reports.query", res.status, Date.now() - t0, err.reason);
        throw err;
      }
      await logCall("analytics", "reports.query", res.status, Date.now() - t0, null);
      return await res.json() as T;
    });
  };
  try {
    return await call(false);
  } catch (e) {
    if (e instanceof GoogleApiError && e.cls === "auth") return await call(true);
    throw e;
  }
}
