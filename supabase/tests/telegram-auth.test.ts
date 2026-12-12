import { assert, assertEquals } from "jsr:@std/assert@1";
import { signInitData, verifyInitData } from "../functions/_shared/telegram-auth.ts";

const TOKEN = "123456:TEST-TOKEN-not-real";
const NOW = 1_800_000_000;
const DAY = 86_400;

async function build(fields: Record<string, string>, token = TOKEN): Promise<string> {
  const hash = await signInitData(fields, token);
  return new URLSearchParams({ ...fields, hash }).toString();
}

const base = () => ({
  auth_date: String(NOW - 60),
  query_id: "AAE_test",
  user: JSON.stringify({ id: 42, first_name: "Owner", username: "owner" }),
});

Deno.test("valid initData is accepted", async () => {
  const r = await verifyInitData(await build(base()), TOKEN, DAY, NOW);
  assert(r.ok);
  if (r.ok) assertEquals(r.user.id, 42);
});

Deno.test("signature from another bot token is rejected", async () => {
  const r = await verifyInitData(await build(base(), "999:OTHER"), TOKEN, DAY, NOW);
  assertEquals(r, { ok: false, reason: "bad_signature" });
});

Deno.test("tampered user id is rejected", async () => {
  const signed = new URLSearchParams(await build(base()));
  signed.set("user", JSON.stringify({ id: 1, first_name: "Attacker" }));
  const r = await verifyInitData(signed.toString(), TOKEN, DAY, NOW);
  assertEquals(r, { ok: false, reason: "bad_signature" });
});

Deno.test("expired initData is rejected", async () => {
  const f = { ...base(), auth_date: String(NOW - DAY - 1) };
  const r = await verifyInitData(await build(f), TOKEN, DAY, NOW);
  assertEquals(r, { ok: false, reason: "expired" });
});

Deno.test("missing and malformed input are rejected", async () => {
  assertEquals(await verifyInitData(null, TOKEN, DAY, NOW), { ok: false, reason: "missing" });
  assertEquals(await verifyInitData("user=1", TOKEN, DAY, NOW), { ok: false, reason: "malformed" });
  assertEquals(await verifyInitData("hash=zz", TOKEN, DAY, NOW), { ok: false, reason: "malformed" });
});

Deno.test("initData without user is rejected", async () => {
  const f = { auth_date: String(NOW - 60), query_id: "x" };
  const r = await verifyInitData(await build(f), TOKEN, DAY, NOW);
  assertEquals(r, { ok: false, reason: "no_user" });
});
