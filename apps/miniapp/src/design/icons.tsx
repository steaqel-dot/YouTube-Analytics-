// Line icons for navigation and actions (24×24, stroke = currentColor).
const P: Record<string, string> = {
  overview: "M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M8 12h2l1.5-3 2.5 6 1.5-3H16",
  content: "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM10 9l5 3-5 3z",
  audience: "M9 11a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5c1.8.8 3 2.8 3 5.5",
  analyst: "M12 3l1.8 4.9L19 9.5l-4.1 3 1.4 5.2L12 14.8l-4.3 2.9 1.4-5.2L5 9.5l5.2-1.6z",
  settings: "M5 12h.01M12 12h.01M19 12h.01",
  play: "M8 5.5v13l10.5-6.5z",
  heart: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
  chevron: "M9 6l6 6-6 6",
  back: "M15 6l-6 6 6 6",
  hub: "M5 4h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM14 4h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM5 13h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1zM14 13h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z",
};

export function Icon({ name, size = 24, className = "", fill = false }: {
  name: keyof typeof P | string; size?: number; className?: string; fill?: boolean;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden
      fill={fill ? "currentColor" : "none"} stroke="currentColor"
      strokeWidth={name === "settings" ? 3.2 : 1.9} strokeLinecap="round" strokeLinejoin="round">
      <path d={P[name]} />
    </svg>
  );
}
