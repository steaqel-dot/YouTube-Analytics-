import { num } from "../lib/format";

/** Ranked horizontal bars: label, share of total and absolute value. One hue; text stays in text colours. */
export function ShareBars({ rows, total, unit, limit = 8 }: {
  rows: Array<{ label: string; value: number }>;
  total: number;
  unit?: string;
  limit?: number;
}) {
  const shown = rows.slice(0, limit);
  const rest = rows.slice(limit).reduce((s, r) => s + r.value, 0);
  const all = rest > 0 ? [...shown, { label: "Остальное", value: rest }] : shown;
  return (
    <div className="space-y-2.5">
      {all.map((r) => {
        const pct = total > 0 ? (r.value / total) * 100 : 0;
        return (
          <div key={r.label}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate">{r.label}</span>
              <span className="tabular shrink-0 text-muted">
                <span className="font-bold text-text">{pct.toFixed(pct < 10 ? 1 : 0).replace(".", ",")}%</span>
                {unit && <> · {num(Math.round(r.value))}</>}
              </span>
            </div>
            <div className="mt-1.5 h-2 rounded-full bg-surface-2">
              <div className="h-2 rounded-full" style={{ width: `${Math.max(pct, 1)}%`, background: "linear-gradient(90deg,#ff5c8a,#8b5cf6 60%,#3b82f6)" }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
