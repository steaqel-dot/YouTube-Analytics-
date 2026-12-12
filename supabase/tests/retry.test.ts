import { assertEquals, assert } from "jsr:@std/assert@1";
import { classify, GoogleApiError, nextPacificMidnight, withRetry } from "../functions/_shared/retry.ts";

Deno.test("Google error classification", () => {
  assertEquals(classify(401, "authError"), "auth");
  assertEquals(classify(403, "quotaExceeded"), "quota");
  assertEquals(classify(403, "dailyLimitExceeded"), "quota");
  assertEquals(classify(403, "rateLimitExceeded"), "rate");
  assertEquals(classify(429, "x"), "rate");
  assertEquals(classify(503, "backendError"), "transient");
  assertEquals(classify(400, "badRequest"), "unsupported");
  assertEquals(classify(403, "forbidden"), "forbidden");
});

Deno.test("withRetry retries transient errors, not unsupported ones", async () => {
  let n = 0;
  const v = await withRetry(async () => {
    if (++n < 3) throw new GoogleApiError(503, "backendError", "transient", "x");
    return "ok";
  }, 3, 1);
  assertEquals([v, n], ["ok", 3]);

  let m = 0;
  try {
    await withRetry(async () => {
      m++;
      throw new GoogleApiError(400, "badRequest", "unsupported", "x");
    }, 3, 1);
  } catch { /* expected */ }
  assertEquals(m, 1);
});

Deno.test("next Pacific midnight is in the future and within ~24h", () => {
  const now = new Date("2026-12-12T21:00:00Z"); // 13:00 PST
  const t = nextPacificMidnight(now);
  const hours = (t.getTime() - now.getTime()) / 3_600_000;
  assert(hours > 10.9 && hours < 11.1, `got ${hours}`);
});
