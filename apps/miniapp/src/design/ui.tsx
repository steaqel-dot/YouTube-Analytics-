import type { ReactNode } from "react";
import { haptic } from "../lib/telegram";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-[20px] bg-surface p-4 ${className}`}>{children}</div>;
}

/** Section header like a music app shelf: bold title, optional chevron when the shelf opens a page. */
export function SectionTitle({ children, hint, onMore }: { children: ReactNode; hint?: ReactNode; onMore?: () => void }) {
  const title = (
    <h2 className="flex items-center gap-0.5 text-[21px] font-extrabold tracking-tight">
      {children}
      {onMore && <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"
        strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 text-muted"><path d="M9 6l6 6-6 6" /></svg>}
    </h2>
  );
  return (
    <div className="mb-3 mt-8 flex items-baseline justify-between px-1">
      {onMore ? <button onClick={() => { haptic("tap"); onMore(); }} className="text-left active:opacity-70">{title}</button> : title}
      {hint && <span className="text-xs font-medium text-muted">{hint}</span>}
    </div>
  );
}

type Tone = "neutral" | "good" | "warn" | "bad" | "accent";
const toneClass: Record<Tone, string> = {
  neutral: "bg-surface-2 text-muted",
  good: "bg-good/15 text-good",
  warn: "bg-warn/15 text-warn",
  bad: "bg-bad/15 text-bad",
  accent: "bg-pink/15 text-[#ffc2dc]",
};

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${toneClass[tone]}`}>
      {children}
    </span>
  );
}

/** Pill switcher (periods, tabs): active pill is white on black, like a music app. */
export function Pills<T extends string | number>({ items, value, onChange, className = "", fill = false }: {
  items: ReadonlyArray<readonly [T, string]>;
  value: T;
  onChange: (v: T) => void;
  className?: string;
  /** Stretch the pills to fill the row equally (for short fixed sets). */
  fill?: boolean;
}) {
  return (
    <div className={`no-scrollbar flex gap-2 overflow-x-auto ${className}`}>
      {items.map(([id, label]) => (
        <button key={String(id)} onClick={() => { haptic("tap"); onChange(id); }}
          className={`${fill ? "min-w-0 flex-1 px-1" : "shrink-0 px-4"} rounded-full py-2 text-[13px] font-semibold transition active:scale-95 ${
            value === id ? "bg-white text-black" : "bg-surface-2 text-text/80"}`}>
          {label}
        </button>
      ))}
    </div>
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
    <div className="rounded-[20px] bg-surface p-4">
      <div className="text-xs font-medium text-muted">{label}</div>
      {hasValue ? (
        <div className="tabular mt-1 text-[22px] font-extrabold tracking-tight">{value}</div>
      ) : (
        <>
          <div className="mt-1 text-[22px] font-extrabold text-surface-2">—</div>
          <div className="mt-1 text-[11px] leading-tight text-muted">{unavailableReason ?? "Нет данных"}</div>
        </>
      )}
    </div>
  );
}

export function Spinner() {
  return <div className="h-7 w-7 animate-spin rounded-full border-[3px] border-surface-2 border-t-pink" />;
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
  const base = "w-full rounded-full px-5 py-3.5 text-[15px] font-bold transition active:scale-[0.98] disabled:opacity-40";
  const v = variant === "primary" ? "bg-white text-black" : "bg-surface-2 text-text";
  return (
    <button className={`${base} ${v}`} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

/** Soft blurred pink/violet/blue blob, the app's "pulse" visual. Purely decorative. */
export function Wave({ size = 280, className = "" }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 300 300" width={size} height={size} className={className} aria-hidden>
      <defs>
        <filter id="kw-b1" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="16" /></filter>
        <filter id="kw-b2" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="9" /></filter>
      </defs>
      <circle cx="150" cy="150" r="138" fill="none" stroke="#ffffff" strokeOpacity="0.05" />
      <circle cx="150" cy="150" r="118" fill="none" stroke="#ffffff" strokeOpacity="0.07" />
      <g className="kairo-wave">
        <path filter="url(#kw-b1)" fill="#3b82f6" opacity="0.85"
          d="M150 52c44 0 70 22 84 58s6 78-26 100-76 30-106 12-46-52-40-88 44-82 88-82z" />
        <path filter="url(#kw-b1)" fill="#8b5cf6" opacity="0.9"
          d="M170 70c34 10 52 40 50 76s-30 64-66 70-70-14-80-46 8-70 40-90 34-20 56-10z" />
        <path filter="url(#kw-b2)" fill="#ff5c8a" opacity="0.85"
          d="M120 92c30-14 70-4 86 26s4 66-24 82-64 10-80-14-12-80 18-94z" />
        <path filter="url(#kw-b2)" fill="#ffc2dc" opacity="0.55"
          d="M138 118c20-8 44 0 50 18s-6 40-26 44-40-8-42-26 0-30 18-36z" />
      </g>
    </svg>
  );
}
