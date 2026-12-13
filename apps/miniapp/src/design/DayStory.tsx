import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { haptic } from "../lib/telegram";
import { PulseWave, type PulseWaveHandle } from "./PulseWave";
import { CountUp } from "./CountUp";

export interface StorySlide {
  kicker: string;
  /** Big number (animated) or text headline. */
  value?: number | null;
  fmt?: (n: number) => string | null;
  title?: string;
  caption?: ReactNode;
  mood?: number;
}

const SLIDE_MS = 4500;

/** Full-screen "day recap" in stories format: tap right/left to move, hold to pause. */
export function DayStory({ slides, onClose }: { slides: StorySlide[]; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [p, setP] = useState(0);
  const paused = useRef(false);
  const wave = useRef<PulseWaveHandle>(null);

  useEffect(() => {
    let raf = 0, last = performance.now(), acc = 0;
    const tick = (now: number) => {
      if (!paused.current) acc += now - last;
      last = now;
      const k = Math.min(1, acc / SLIDE_MS);
      setP(k);
      if (k >= 1) {
        if (i < slides.length - 1) setI(i + 1);
        else onClose();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    wave.current?.burst();
    return () => cancelAnimationFrame(raf);
  }, [i, slides.length, onClose]);

  const go = (d: number) => {
    haptic("select");
    const n = i + d;
    if (n < 0) return;
    if (n >= slides.length) onClose();
    else setI(n);
  };
  const s = slides[i];

  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white"
      style={{ paddingTop: "calc(var(--tg-safe-area-inset-top, 0px) + var(--tg-content-safe-area-inset-top, 0px) + 10px)" }}
      onPointerDown={() => { paused.current = true; }}
      onPointerUp={(e) => {
        paused.current = false;
        const x = e.clientX / window.innerWidth;
        go(x < 0.3 ? -1 : 1);
      }}>
      <div className="flex gap-1 px-3">
        {slides.map((_, k) => (
          <div key={k} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/20">
            <div className="h-full rounded-full bg-white" style={{ width: `${k < i ? 100 : k === i ? p * 100 : 0}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-between px-4">
        <div className="text-sm font-extrabold">Итоги дня</div>
        <button aria-label="Закрыть" className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-lg"
          onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => { e.stopPropagation(); onClose(); }}>✕</button>
      </div>
      <div className="relative flex flex-1 flex-col items-center justify-center px-6 text-center">
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-90">
          <PulseWave ref={wave} size={Math.min(420, window.innerWidth + 40)} energy={0.7} mood={s.mood ?? 0} />
        </div>
        <div key={i} className="kairo-pop relative">
          <div className="text-xs font-bold tracking-[0.2em] text-white/80">{s.kicker.toUpperCase()}</div>
          {s.value !== undefined ? (
            <div className="tabular mt-2 text-[64px] font-extrabold leading-none tracking-tight drop-shadow-[0_2px_18px_rgba(0,0,0,0.45)]">
              {s.value === null ? "—" : <CountUp value={s.value} fmt={s.fmt ?? ((n) => String(n))} ms={1100} />}
            </div>
          ) : (
            <div className="mt-3 text-[28px] font-extrabold leading-tight drop-shadow-[0_2px_18px_rgba(0,0,0,0.45)]">{s.title}</div>
          )}
          {s.caption && <div className="mx-auto mt-4 max-w-[300px] text-[15px] font-semibold leading-snug text-white/85">{s.caption}</div>}
        </div>
      </div>
      <div className="pb-8 text-center text-[11px] text-white/50">Нажмите, чтобы листать · удерживайте для паузы</div>
    </div>,
    document.body,
  );
}
