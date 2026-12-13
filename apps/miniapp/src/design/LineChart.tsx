import { useId, useRef, useState } from "react";

/** Single-series line with a tap/drag crosshair. x and y are numbers; labels come from formatters. */
export function LineChart({ points, fmtX, fmtY, yMax, refY, refLabel }: {
  points: Array<{ x: number; y: number }>;
  fmtX: (x: number) => string;
  fmtY: (y: number) => string;
  yMax?: number;
  refY?: number;
  refLabel?: string;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const gid = useId().replace(/:/g, "");
  if (points.length < 2) return null;
  const W = 340, H = 150, top = 14, bottom = 20, left = 2, right = 2;
  const x0 = points[0].x, x1 = points[points.length - 1].x;
  const ymax = yMax ?? (Math.max(...points.map((p) => p.y)) * 1.08 || 1);
  const ymin = yMax !== undefined ? 0 : Math.min(...points.map((p) => p.y));
  const sx = (x: number) => left + ((x - x0) / (x1 - x0 || 1)) * (W - left - right);
  const sy = (y: number) => top + (H - top - bottom) * (1 - (y - ymin) / (ymax - ymin || 1));
  const d = points.map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ");
  const pick = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const xv = x0 + ((clientX - r.left) / r.width) * (x1 - x0);
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(points[i].x - xv) < Math.abs(points[best].x - xv)) best = i;
    setActive(best);
  };
  const a = active !== null ? points[active] : null;
  return (
    <div className="select-none">
      <div className="mb-1 h-5 text-xs text-muted">
        {a ? <span><span className="tabular font-semibold text-text">{fmtY(a.y)}</span> · {fmtX(a.x)}</span>
          : <span>Проведите по графику, чтобы увидеть значения</span>}
      </div>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="w-full touch-none" role="img"
        onPointerDown={(e) => pick(e.clientX)} onPointerMove={(e) => e.buttons && pick(e.clientX)}
        onPointerLeave={() => setActive(null)}>
        <defs>
          <linearGradient id={`ls${gid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#3b82f6" /><stop offset="0.5" stopColor="#8b5cf6" /><stop offset="1" stopColor="#ff5c8a" />
          </linearGradient>
          <linearGradient id={`la${gid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#8b5cf6" stopOpacity="0.35" /><stop offset="1" stopColor="#8b5cf6" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1="0" x2={W} y1={H - bottom} y2={H - bottom} stroke="var(--color-line)" />
        {refY !== undefined && refY <= ymax && refY >= ymin && (
          <>
            <line x1="0" x2={W} y1={sy(refY)} y2={sy(refY)} stroke="var(--color-line)" strokeDasharray="2 3" />
            {refLabel && <text x={W} y={sy(refY) - 4} textAnchor="end" fontSize="10" fill="var(--color-muted)">{refLabel}</text>}
          </>
        )}
        <path d={`${d} L${sx(x1).toFixed(1)},${H - bottom} L${sx(x0).toFixed(1)},${H - bottom} Z`} fill={`url(#la${gid})`} />
        <path d={d} fill="none" stroke={`url(#ls${gid})`} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {a && (
          <>
            <line x1={sx(a.x)} x2={sx(a.x)} y1={top} y2={H - bottom} stroke="var(--color-text)" strokeOpacity="0.35" />
            <circle cx={sx(a.x)} cy={sy(a.y)} r="5" fill="var(--color-bg)" stroke="#ff5c8a" strokeWidth="2" />
          </>
        )}
        <text x="0" y={H - 5} fontSize="10" fill="var(--color-muted)">{fmtX(x0)}</text>
        <text x={W} y={H - 5} textAnchor="end" fontSize="10" fill="var(--color-muted)">{fmtX(x1)}</text>
      </svg>
    </div>
  );
}
