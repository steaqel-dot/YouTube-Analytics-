import { useEffect, useImperativeHandle, useRef, type Ref } from "react";

export interface PulseWaveHandle { burst(): void }

/**
 * Living "wave": soft pink/violet/blue blobs drifting on a canvas, like a music app's mood wave.
 * `energy` (0..1) sets how lively it moves, `mood` (-1..1) shifts it from cold blue (falling) to warm pink (growing);
 * burst() makes it swell on tap. Decorative only.
 */
export function PulseWave({ size = 320, energy = 0.5, mood = 0, ref }: {
  size?: number; energy?: number; mood?: number; ref?: Ref<PulseWaveHandle>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const kick = useRef(0);
  const energyRef = useRef(energy);
  energyRef.current = Math.max(0, Math.min(1, energy));
  const moodRef = useRef(mood);
  moodRef.current = Math.max(-1, Math.min(1, mood));
  useImperativeHandle(ref, () => ({ burst: () => { kick.current = 1; } }), []);

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = size * dpr;
    c.height = size * dpr;
    ctx.scale(dpr, dpr);
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    // Each blob: neutral colour, warm (growth) and cold (decline) variants.
    const blobs = [
      { col: [59, 130, 246], warm: [255, 120, 90], cold: [37, 99, 235], r: 0.36, a: 0.0, sp: 0.21, orb: 0.17 },
      { col: [139, 92, 246], warm: [236, 72, 153], cold: [79, 70, 229], r: 0.34, a: 2.1, sp: 0.27, orb: 0.15 },
      { col: [255, 92, 138], warm: [255, 92, 138], cold: [34, 211, 238], r: 0.3, a: 4.2, sp: 0.33, orb: 0.16 },
      { col: [255, 143, 177], warm: [255, 190, 120], cold: [125, 211, 252], r: 0.2, a: 1.0, sp: 0.45, orb: 0.24 },
      { col: [99, 102, 241], warm: [192, 80, 255], cold: [56, 120, 255], r: 0.22, a: 3.3, sp: 0.38, orb: 0.26 },
    ];
    let raf = 0, t = 0, last = performance.now(), m = moodRef.current;
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      kick.current *= 0.94;
      const e = energyRef.current;
      m += (moodRef.current - m) * Math.min(1, dt * 2.5);
      t += dt * (0.5 + e * 1.4 + kick.current * 3);
      const s = size, cx = s / 2, cy = s / 2;
      const swell = 1 + kick.current * 0.18 + Math.sin(t * 1.3) * 0.03 * (0.5 + e);
      ctx.clearRect(0, 0, s, s);
      ctx.globalCompositeOperation = "lighter";
      for (const b of blobs) {
        const ang = b.a + t * b.sp;
        const wob = 1 + 0.25 * Math.sin(t * b.sp * 2.3 + b.a);
        const x = cx + Math.cos(ang) * s * b.orb * wob;
        const y = cy + Math.sin(ang * 1.3) * s * b.orb * wob;
        const r = s * b.r * swell * (1 + 0.12 * Math.sin(t * 1.7 + b.a));
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        const to = m >= 0 ? b.warm : b.cold, k = Math.abs(m);
        const [R, G, B] = b.col.map((c, i) => Math.round(c + (to[i] - c) * k));
        g.addColorStop(0, `rgba(${R},${G},${B},0.7)`);
        g.addColorStop(0.55, `rgba(${R},${G},${B},0.28)`);
        g.addColorStop(1, `rgba(${R},${G},${B},0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
      // Darker core keeps the number readable over the glow.
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, s * 0.3);
      core.addColorStop(0, "rgba(13,13,16,0.45)");
      core.addColorStop(1, "rgba(13,13,16,0)");
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.3, 0, Math.PI * 2);
      ctx.fill();
      // Rings that ripple outwards, faster when the channel is busy.
      for (let i = 0; i < 3; i++) {
        const p = ((t * (0.12 + e * 0.12) + i / 3) % 1);
        ctx.strokeStyle = `rgba(255,255,255,${0.12 * (1 - p)})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(cx, cy, s * (0.3 + p * 0.2), 0, Math.PI * 2);
        ctx.stroke();
      }
      if (!still) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    const vis = () => {
      cancelAnimationFrame(raf);
      if (document.visibilityState === "visible" && !still) { last = performance.now(); raf = requestAnimationFrame(draw); }
    };
    document.addEventListener("visibilitychange", vis);
    return () => { cancelAnimationFrame(raf); document.removeEventListener("visibilitychange", vis); };
  }, [size]);

  return <canvas ref={canvas} style={{ width: size, height: size }} aria-hidden />;
}
