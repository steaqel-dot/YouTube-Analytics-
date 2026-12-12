import { assertEquals } from "jsr:@std/assert@1";
import { addDays, isoDurationSeconds, pacificToday, toObjects } from "../functions/_shared/sync.ts";

Deno.test("ISO 8601 durations", () => {
  assertEquals(isoDurationSeconds("PT59S"), 59);
  assertEquals(isoDurationSeconds("PT1M"), 60);
  assertEquals(isoDurationSeconds("PT1H2M3S"), 3723);
  assertEquals(isoDurationSeconds("P1DT1S"), 86401);
  assertEquals(isoDurationSeconds("P0D"), 0);
  assertEquals(isoDurationSeconds(undefined), null);
  assertEquals(isoDurationSeconds("garbage"), null);
});

Deno.test("date math crosses month/year/leap boundaries", () => {
  assertEquals(addDays("2026-12-31", 1), "2027-01-01");
  assertEquals(addDays("2028-03-01", -1), "2028-02-29");
  assertEquals(addDays("2026-01-10", -35), "2025-12-06");
});

Deno.test("Pacific date lags UTC in the evening", () => {
  assertEquals(pacificToday(new Date("2026-12-13T05:00:00Z")), "2026-12-12");
  assertEquals(pacificToday(new Date("2026-12-13T09:00:00Z")), "2026-12-13");
});

Deno.test("analytics rows map to column names", () => {
  const r = toObjects({ columnHeaders: [{ name: "day" }, { name: "views" }], rows: [["2026-12-01", 5]] });
  assertEquals(r, [{ day: "2026-12-01", views: 5 }]);
  assertEquals(toObjects({}), []);
});
