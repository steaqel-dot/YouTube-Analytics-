import { assert, assertAlmostEquals, assertEquals } from "jsr:@std/assert@1";
import { fitHolt, fitLogGrowth, linearFit, mape, median, robustZ } from "../functions/_shared/stats.ts";

Deno.test("median", () => {
  assertEquals(median([3, 1, 2]), 2);
  assertEquals(median([4, 1, 2, 3]), 2.5);
});

Deno.test("robustZ flags outliers, null on tiny/flat baseline", () => {
  const base = [100, 104, 98, 101, 97, 103, 99, 102];
  assert(robustZ(200, base)! > 10);
  assert(Math.abs(robustZ(101, base)!) < 1);
  assertEquals(robustZ(5, [1, 2]), null);
  assertEquals(robustZ(5, [0, 0, 0, 0]), null);
});

Deno.test("linearFit recovers a line", () => {
  const f = linearFit([0, 1, 2, 3, 4], [1, 3, 5, 7, 9])!;
  assertAlmostEquals(f.a, 1, 1e-9);
  assertAlmostEquals(f.b, 2, 1e-9);
  assertAlmostEquals(f.sigma, 0, 1e-9);
});

Deno.test("mape skips zero actuals", () => {
  assertAlmostEquals(mape([100, 0, 200], [110, 5, 180])!, 0.1, 1e-9);
  assertEquals(mape([0, 0], [1, 1]), null);
});

Deno.test("fitLogGrowth: needs span, recovers log curve, never below last value", () => {
  const pts = (n: number, step: number) =>
    Array.from({ length: n }, (_, i) => ({ t: 1 + i * step, y: 50 + 300 * Math.log1p(1 + i * step) }));
  assertEquals(fitLogGrowth(pts(12, 0.2)), null); // 2.2 h span
  const f = fitLogGrowth(pts(40, 0.25))!; // ~10 h
  const want = 50 + 300 * Math.log1p(168);
  assertAlmostEquals(f.predict(168).y, want, 1);
  assert(f.backtestMape !== null && f.backtestMape < 0.01);
  const last = pts(40, 0.25).at(-1)!.y;
  assert(f.predict(0).y >= last);
});

Deno.test("fitHolt: refuses thin data, follows a trend", () => {
  assertEquals(fitHolt(Array(40).fill(0), 7), null);
  assertEquals(fitHolt([1, 2, 3], 7), null);
  const y = Array.from({ length: 60 }, (_, i) => 100 + 2 * i + (i % 3) - 1);
  const f = fitHolt(y, 14)!;
  assertEquals(f.forecast.length, 14);
  assert(f.forecast[0].y > 200 && f.forecast[0].y < 240);
  assert(f.forecast.every((p) => p.lo <= p.y && p.y <= p.hi && p.lo >= 0));
  assert(f.backtestMape !== null && f.backtestMape < 0.05);
});
