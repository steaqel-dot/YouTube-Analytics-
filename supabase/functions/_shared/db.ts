// Direct Postgres access from Edge Functions. The `kairo` schema is NOT exposed via the
// REST API at all; only server code holding SUPABASE_DB_URL can reach it.
import postgres from "npm:postgres@3.4.5";

let sql: ReturnType<typeof postgres> | null = null;

export function db() {
  if (!sql) {
    const url = Deno.env.get("SUPABASE_DB_URL");
    if (!url) throw new Error("SUPABASE_DB_URL is not set");
    sql = postgres(url, { prepare: false, max: 2, idle_timeout: 20, connect_timeout: 10 });
  }
  return sql;
}

export async function audit(event: string, telegramUserId: number | null, details: Record<string, unknown> = {}) {
  try {
    await db()`insert into kairo.audit_log (event, telegram_user_id, details)
               values (${event}, ${telegramUserId}, ${db().json(details as never)})`;
  } catch (e) {
    console.error("audit failed", e);
  }
}
