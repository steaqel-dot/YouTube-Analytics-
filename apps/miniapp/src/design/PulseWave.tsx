import { useEffect, useImperativeHandle, useRef, type Ref } from "react";

export interface PulseWaveHandle { burst(): void }

type RGB = [number, number, number];
// Three colour stops per mood: neutral, warm (growth), cold (decline).
const NEUTRAL: RGB[] = [[255, 92, 138], [139, 92, 246], [59, 130, 246]];
const WARM: RGB[] = [[255, 140, 90], [255, 72, 140], [192, 80, 255]];
const COLD: RGB[] = [[34, 211, 238], [59, 130, 246], [99, 70, 229]];

const mix = (a: RGB, b: RGB, k: number): RGB => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * k)) as RGB;
const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

/**
 * Living "wave": a dense liquid blob with a morphing edge, flowing colour inside and thin contour
 * lines around it. `energy` (0..1) sets how lively it moves, `mood` (-1..1) shifts the colours from
 * cold (falling) to warm (growing); burst() makes it swell on tap. Decorative only.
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
    const s = size, cx = s / 2, cy = s / 2;
    const N = 120;
    // Harmonics of the edge: [frequency, amplitude, speed, phase].
    const H = [[2, 0.028, 0.6, 0], [3, 0.022, -0.8, 1.7], [4, 0.014, 1.1, 3.1], [5, 0.009, -1.4, 0.6], [7, 0.005, 1.9, 2.2]];

    const blob = (t: number, base: number, amp: number, shift: number) => {
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        let r = 1;
        for (const [f, A, w, p] of H) r += A * amp * Math.sin(f * a + p + shift + t * w);
        const x = cx + Math.cos(a) * base * r, y = cy + Math.sin(a) * base * r;
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.closePath();
    };

    let raf = 0, t = 0, last = performance.now(), m = moodRef.current;
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      kick.current *= 0.93;
      const e = energyRef.current, kk = kick.current;
      m += (moodRef.current - m) * Math.min(1, dt * 2.5);
      t += dt * (0.55 + e * 1.1 + kk * 2.5);
      const target = m >= 0 ? WARM : COLD, mk = Math.abs(m);
      const col = NEUTRAL.map((n, i) => mix(n, target[i], mk));
      const R = s * 0.36 * (1 + kk * 0.12 + Math.sin(t * 1.6) * 0.015 * (0.5 + e));
      const amp = 1 + e * 0.6 + kk * 2.4;

      ctx.clearRect(0, 0, s, s);

      // Outer glow.
      const glow = ctx.createRadialGradient(cx, cy, R * 0.6, cx, cy, R * 1.38);
      glow.addColorStop(0, rgba(col[1], 0.45));
      glow.addColorStop(0.5, rgba(col[0], 0.14));
      glow.addColorStop(1, rgba(col[2], 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, s, s);

      // Contour lines that breathe around the blob.
      ctx.lineWidth = 1.2;
      for (let k = 0; k < 3; k++) {
        blob(t * (0.8 + k * 0.15), R * (1.08 + k * 0.07), amp * (1.4 + k * 0.5), k * 1.9);
        ctx.strokeStyle = `rgba(255,255,255,${0.2 - k * 0.05})`;
        ctx.stroke();
      }

      // Dense body: rotating linear gradient.
      ctx.save();
      blob(t, R, amp, 0);
      const ang = t * 0.35;
      const gx = Math.cos(ang) * R, gy = Math.sin(ang) * R;
      const body = ctx.createLinearGradient(cx - gx, cy - gy, cx + gx, cy + gy);
      body.addColorStop(0, rgba(col[0], 1));
      body.addColorStop(0.5, rgba(col[1], 1));
      body.addColorStop(1, rgba(col[2], 1));
      ctx.fillStyle = body;
      ctx.fill();
      ctx.clip();

      // Liquid colour flowing inside.
      ctx.globalCompositeOperation = "lighter";
      const flows: Array<[RGB, number, number, number]> = [[col[0], 0.0, 0.7, 0.55], [col[2], 2.1, -0.9, 0.5], [[255, 255, 255], 4.2, 0.5, 0.22]];
      for (const [cc, ph, sp, a] of flows) {
        const x = cx + Math.cos(t * sp + ph) * R * 0.5, y = cy + Math.sin(t * sp * 1.3 + ph) * R * 0.45;
        const g = ctx.createRadialGradient(x, y, 0, x, y, R * 0.75);
        g.addColorStop(0, rgba(cc, a));
        g.addColorStop(1, rgba(cc, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, s, s);
      }
      // Soft shading: highlight on top, deeper towards the bottom, calmer centre for the number.
      ctx.globalCompositeOperation = "source-over";
      const shade = ctx.createLinearGradient(0, cy - R, 0, cy + R);
      shade.addColorStop(0, "rgba(255,255,255,0.18)");
      shade.addColorStop(0.45, "rgba(0,0,0,0)");
      shade.addColorStop(1, "rgba(10,6,30,0.35)");
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, s, s);
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.8);
      core.addColorStop(0, "rgba(20,10,40,0.28)");
      core.addColorStop(1, "rgba(20,10,40,0)");
      ctx.fillStyle = core;
      ctx.fillRect(0, 0, s, s);
      ctx.restore();

      // Crisp rim light.
      blob(t, R, amp, 0);
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.lineWidth = 1.5;
      ctx.stroke();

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
