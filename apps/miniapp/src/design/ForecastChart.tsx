import { useRef, useState } from "react";

interface P { x: number; y: number }

/**
 * Actual history (solid) + forecast (dashed) with a 95% range band, one measure, one axis.
 * Fact vs forecast is encoded by line style and named in the legend, not by colour alone.
 */
export function ForecastChart({ actual, forecast, fmtX, fmtY }: {
  actual: P[];
  forecast: Array<P & { lo: number; hi: number }>;
  fmtX: (x: number) => string;
  fmtY: (y: number) => string;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [active, setActive] = useState<{ kind: "fact" | "fc"; i: number } | null>(null);
  if (actual.length + forecast.length < 2) return null;
  const W = 340, H = 160, top = 12, bottom = 20, left = 2, right = 2;
  const xs = [...actual.map((p) => p.x), ...forecast.map((p) => p.x)];
  const ys = [...actual.map((p) => p.y), ...forecast.map((p) => p.hi), ...forecast.map((p) => p.lo)];
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const ymin = Math.min(0, ...ys), ymax = Math.max(...ys) * 1.06 || 1;
  const sx = (x: number) => left + ((x - x0) / (x1 - x0 || 1)) * (W - left - right);
  const sy = (y: number) => top + (H - top - bottom) * (1 - (y - ymin) / (ymax - ymin || 1));
  const path = (pts: P[]) => pts.map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ");
  const band = forecast.length
    ? `M${forecast.map((p) => `${sx(p.x).toFixed(1)},${sy(p.hi).toFixed(1)}`).join(" L")} L${[...forecast].reverse()
      .map((p) => `${sx(p.x).toFixed(1)},${sy(p.lo).toFixed(1)}`).join(" L")} Z`
    : "";
  // Forecast line starts from the last actual point so the two read as one continuous story.
  const fcLine = actual.length && forecast.length ? [actual[actual.length - 1], ...forecast] : forecast;

  const pick = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const xv = x0 + ((clientX - r.left) / r.width) * (x1 - x0);
    let best: { kind: "fact" | "fc"; i: number; d: number } | null = null;
    actual.forEach((p, i) => { const d = Math.abs(p.x - xv); if (!best || d < best.d) best = { kind: "fact", i, d }; });
    forecast.forEach((p, i) => { const d = Math.abs(p.x - xv); if (!best || d < best.d) best = { kind: "fc", i, d }; });
    if (best) setActive({ kind: (best as { kind: "fact" | "fc" }).kind, i: (best as { i: number }).i });
  };
  const a = active ? (active.kind === "fact" ? actual[active.i] : forecast[active.i]) : null;
  const af = active?.kind === "fc" ? forecast[active.i] : null;

  return (
    <div className="select-none">
      <div className="mb-1 h-5 text-xs text-muted">
        {a ? (
          <span>
            <span className="tabular font-semibold text-text">{fmtY(a.y)}</span>
            {af && <span className="tabular"> ({fmtY(af.lo)} – {fmtY(af.hi)})</span>}
            {" · "}{fmtX(a.x)} · {af ? "прогноз" : "факт"}
          </span>
        ) : <span>Проведите по графику, чтобы увидеть значения</span>}
      </div>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="w-full touch-none" role="img"
        aria-label="Факт и прогноз"
        onPointerDown={(e) => pick(e.clientX)} onPointerMove={(e) => e.buttons && pick(e.clientX)}
        onPointerLeave={() => setActive(null)}>
        <line x1="0" x2={W} y1={H - bottom} y2={H - bottom} stroke="var(--color-line)" />
        {band && <path d={band} fill="#8b5cf6" fillOpacity="0.14" />}
        {actual.length > 1 && <path d={path(actual)} fill="none" stroke="#8b5cf6" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
        {actual.length === 1 && <circle cx={sx(actual[0].x)} cy={sy(actual[0].y)} r="4" fill="#8b5cf6" />}
        {fcLine.length > 1 && <path d={path(fcLine)} fill="none" stroke="#8b5cf6" strokeWidth="2" strokeDasharray="5 4" strokeLinecap="round" />}
        {a && (
          <>
            <line x1={sx(a.x)} x2={sx(a.x)} y1={top} y2={H - bottom} stroke="var(--color-muted)" />
            <circle cx={sx(a.x)} cy={sy(a.y)} r="4.5" fill="#8b5cf6" stroke="var(--color-surface)" strokeWidth="2" />
          </>
        )}
        <text x="0" y={H - 5} fontSize="10" fill="var(--color-muted)">{fmtX(x0)}</text>
        <text x={W} y={H - 5} textAnchor="end" fontSize="10" fill="var(--color-muted)">{fmtX(x1)}</text>
      </svg>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
        <span className="flex items-center gap-1.5"><svg width="18" height="6"><line x1="0" x2="18" y1="3" y2="3" stroke="#8b5cf6" strokeWidth="2" /></svg>Факт</span>
        <span className="flex items-center gap-1.5"><svg width="18" height="6"><line x1="0" x2="18" y1="3" y2="3" stroke="#8b5cf6" strokeWidth="2" strokeDasharray="5 4" /></svg>Прогноз</span>
        <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-4 rounded-sm bg-accent/15" />Диапазон 95%</span>
      </div>
    </div>
  );
}
