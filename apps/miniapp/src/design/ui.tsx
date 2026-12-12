import type { ReactNode } from "react";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-line bg-surface p-4 ${className}`}>{children}</div>;
}

export function SectionTitle({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="mb-2 mt-6 flex items-baseline justify-between px-1">
      <h2 className="text-[13px] font-semibold uppercase tracking-wider text-muted">{children}</h2>
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </div>
  );
}

type Tone = "neutral" | "good" | "warn" | "bad" | "accent";
const toneClass: Record<Tone, string> = {
  neutral: "bg-surface-2 text-muted",
  good: "bg-good/15 text-good",
  warn: "bg-warn/15 text-warn",
  bad: "bg-bad/15 text-bad",
  accent: "bg-accent/20 text-violet-300",
};

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${toneClass[tone]}`}>
      {children}
    </span>
  );
}

/** A metric slot that never shows invented numbers: value is either real or explicitly unavailable. */
export function MetricTile({
  label,
  value,
  unavailableReason,
}: {
  label: string;
  value?: string | null;
  unavailableReason?: string;
}) {
  const hasValue = value !== undefined && value !== null;
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <div className="text-xs text-muted">{label}</div>
      {hasValue ? (
        <div className="tabular mt-1 text-2xl font-semibold">{value}</div>
      ) : (
        <>
          <div className="mt-1 text-2xl font-semibold text-line">—</div>
          <div className="mt-1 text-[11px] leading-tight text-muted">{unavailableReason ?? "Нет данных"}</div>
        </>
      )}
    </div>
  );
}

export function Spinner() {
  return <div className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-accent" />;
}

export function Button({
  children,
  onClick,
  disabled,
  variant = "primary",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "primary" | "ghost";
}) {
  const base = "w-full rounded-xl px-4 py-3 text-[15px] font-semibold transition active:scale-[0.98] disabled:opacity-40";
  const v = variant === "primary" ? "kairo-gradient text-white" : "border border-line bg-surface-2 text-text";
  return (
    <button className={`${base} ${v}`} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}
