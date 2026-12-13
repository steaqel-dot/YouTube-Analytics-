import { useId, useRef, useState } from "react";
import { num, shortDate } from "../lib/format";

interface Point {
  date: string;
  value: number | null;
  final: boolean;
}

/** Single-series daily bars. Tap/drag shows the exact value; preliminary days are drawn lighter. */
export function DailyBars({ points, unit }: { points: Point[]; unit: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const gid = useId().replace(/:/g, "");
  const W = 340, H = 150, top = 18, bottom = 22;
  const max = Math.max(1, ...points.map((p) => p.value ?? 0));
  const slot = W / Math.max(points.length, 1);
  const gap = points.length > 60 ? 1 : 2;
  const barW = Math.max(1, slot - gap);
  const y = (v: number) => top + (H - top - bottom) * (1 - v / max);

  const pick = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const i = Math.floor(((clientX - r.left) / r.width) * points.length);
    setActive(Math.min(points.length - 1, Math.max(0, i)));
  };
  const a = active !== null ? points[active] : null;

  return (
    <div className="relative select-none">
      <div className="mb-1 h-5 text-xs text-muted">
        {a ? (
          <span>
            <span className="text-text tabular font-semibold">{a.value === null ? "нет данных" : num(a.value)}</span>{" "}
            {unit} · {shortDate(a.date)}{!a.final && " · предварительно"}
          </span>
        ) : (
          <span>Нажмите на столбец, чтобы увидеть значение</span>
        )}
      </div>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-none"
        role="img"
        aria-label={`Ежедневно, ${unit}`}
        onPointerDown={(e) => pick(e.clientX)}
        onPointerMove={(e) => e.buttons && pick(e.clientX)}
        onPointerLeave={() => setActive(null)}
      >
        <defs>
          <linearGradient id={`db${gid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ff5c8a" /><stop offset="0.55" stopColor="#8b5cf6" /><stop offset="1" stopColor="#3b82f6" />
          </linearGradient>
        </defs>
        <line x1="0" x2={W} y1={y(max)} y2={y(max)} stroke="var(--color-line)" strokeDasharray="2 3" />
        <text x={W} y={y(max) - 4} textAnchor="end" fontSize="10" fill="var(--color-muted)">{num(max)}</text>
        <line x1="0" x2={W} y1={H - bottom} y2={H - bottom} stroke="var(--color-line)" />
        {points.map((p, i) => {
          if (!p.value) return null;
          const yy = y(p.value);
          const h = H - bottom - yy;
          const r = Math.min(4, barW / 2, h);
          const x = i * slot + gap / 2;
          const d = `M${x},${H - bottom} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + barW - r} Q${x + barW},${yy} ${x + barW},${yy + r} V${H - bottom} Z`;
          return (
            <path key={p.date} d={d} fill={`url(#db${gid})`} opacity={active === null || active === i ? (p.final ? 1 : 0.55) : 0.35} />
          );
        })}
        {a && <line x1={active! * slot + slot / 2} x2={active! * slot + slot / 2} y1={top} y2={H - bottom}
          stroke="var(--color-muted)" strokeWidth="1" />}
        {points.length > 0 && (
          <>
            <text x="0" y={H - 6} fontSize="10" fill="var(--color-muted)">{shortDate(points[0].date)}</text>
            <text x={W} y={H - 6} textAnchor="end" fontSize="10" fill="var(--color-muted)">
              {shortDate(points[points.length - 1].date)}
            </text>
          </>
        )}
      </svg>
    </div>
  );
}
