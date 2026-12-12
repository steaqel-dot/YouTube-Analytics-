// Scheduled sync worker. Called by pg_cron (pg_net) every 10 minutes with header x-cron-secret,
// which must match the Vault secret `kairo_cron_secret`. Deployed with verify_jwt = false.
import { db } from "../_shared/db.ts";
import { runSync } from "../_shared/sync.ts";

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Not found", { status: 404 });
  const given = req.headers.get("x-cron-secret") ?? "";
  const [row] = await db()`select decrypted_secret from vault.decrypted_secrets where name = 'kairo_cron_secret'`;
  if (!row?.decrypted_secret || !given || !timingSafeEqual(given, row.decrypted_secret)) {
    return new Response("Forbidden", { status: 403 });
  }
  try {
    const summary = await runSync(`cron-${crypto.randomUUID().slice(0, 8)}`, 110_000);
    return Response.json(summary);
  } catch (e) {
    console.error("sync-worker", e);
    return Response.json({ status: "error", message: String((e as Error)?.message ?? e) }, { status: 500 });
  }
});
