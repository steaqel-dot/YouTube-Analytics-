// Google OAuth callback. Google redirects the owner's browser (Safari) here after consent.
// Always answers with a redirect to the static result page on GitHub Pages; never renders secrets.
import { db } from "../_shared/db.ts";
import { consumeState, exchangeCode, REQUIRED_SCOPES, saveConnection } from "../_shared/google.ts";
import { fetchMyChannels, syncChannel } from "../_shared/channel.ts";
import { notifyOwner } from "../_shared/telegram-bot.ts";

const RESULT_PAGE = Deno.env.get("OAUTH_RESULT_URL") ?? "https://steaqel-dot.github.io/YouTube-Analytics-/oauth-done.html";

function finish(status: "ok" | "error", code?: string): Response {
  const u = new URL(RESULT_PAGE);
  u.searchParams.set("status", status);
  if (code) u.searchParams.set("code", code);
  return new Response(null, { status: 302, headers: { Location: u.toString(), "Cache-Control": "no-store" } });
}

async function audit(event: string, details: Record<string, unknown>) {
  try {
    await db()`insert into kairo.audit_log (event, details) values (${event}, ${db().json(details as never)})`;
  } catch (e) {
    console.error("audit", e);
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method !== "GET" || !url.pathname.endsWith("/callback")) return new Response("Not found", { status: 404 });

  const error = url.searchParams.get("error");
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  if (error) {
    await audit("oauth_denied_by_user", { error });
    return finish("error", error === "access_denied" ? "access_denied" : "google_error");
  }
  if (!code || !state) return finish("error", "bad_request");

  let verifier: string;
  try {
    ({ verifier } = await consumeState(state));
  } catch {
    await audit("oauth_bad_state", {});
    return finish("error", "expired_link");
  }

  try {
    const tokens = await exchangeCode(code, verifier);
    const granted = (tokens.scope ?? "").split(" ").filter(Boolean);
    const missing = REQUIRED_SCOPES.filter((s) => !granted.includes(s));
    if (missing.length) {
      await audit("oauth_missing_scopes", { missing });
      return finish("error", "missing_scopes");
    }
    if (!tokens.refresh_token) {
      await audit("oauth_no_refresh_token", {});
      return finish("error", "no_refresh_token");
    }

    // Verify the channel with the fresh token BEFORE touching the stored connection,
    // so a wrong account never replaces a working one.
    const channels = await fetchMyChannels(tokens.access_token);
    if (channels.length === 0) {
      await audit("oauth_no_channel", {});
      return finish("error", "no_channel");
    }
    const expected = Deno.env.get("EXPECTED_CHANNEL_ID")?.trim();
    const channel = expected ? channels.find((c) => c.id === expected) : channels.length === 1 ? channels[0] : null;
    if (!channel) {
      await audit("oauth_wrong_channel", { found: channels.map((c) => c.id) });
      return finish("error", expected ? "wrong_channel" : "multiple_channels");
    }
    const connectionId = await saveConnection(tokens, granted);
    await syncChannel(connectionId, channel);
    await audit("oauth_connected", { channel_id: channel.id, scopes: granted });
    await notifyOwner(`✅ <b>KAIRO:</b> YouTube подключён — «${channel.snippet.title.replace(/[<>&]/g, "")}».`);
    return finish("ok");
  } catch (e) {
    console.error("oauth callback", e);
    await audit("oauth_failed", { message: String((e as Error)?.message ?? e).slice(0, 300) });
    return finish("error", "server_error");
  }
});
