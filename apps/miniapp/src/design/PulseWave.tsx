import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { createWaveGL } from "./waveGL";

export interface PulseWaveHandle { burst(): void }

type RGB = [number, number, number];
// Palette per mood: [pink, violet, orange, highlight]. Neutral → warm (growth) → cold (decline).
const NEUTRAL: RGB[] = [[255, 79, 154], [146, 84, 255], [255, 138, 76], [255, 214, 236]];
const WARM: RGB[] = [[255, 72, 128], [214, 76, 255], [255, 160, 64], [255, 226, 200]];
const COLD: RGB[] = [[120, 110, 255], [86, 80, 230], [64, 170, 255], [210, 225, 255]];

const mix = (a: RGB, b: RGB, k: number): RGB => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const rgba = (c: RGB, a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

/** Smooth closed curve through points (Catmull-Rom converted to cubic Béziers). */
function smoothPath(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>) {
  const n = pts.length;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    ctx.bezierCurveTo(
      p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6,
      p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6,
      p2[0], p2[1],
    );
  }
  ctx.closePath();
}

/**
 * Living organic "wave": a voluminous liquid drop whose contour flows (stretches, squeezes, bends),
 * a moving pink/violet/orange gradient inside, slowly deforming orbit lines and a soft glow.
 * Canvas 2D, ~10 fills per frame, paused when hidden or off-screen. `energy` (0..1) sets the pace,
 * `mood` (-1..1) tints it cold/warm, burst() makes it swell. Decorative only.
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
  // A canvas that got a WebGL context cannot switch to 2D, so a failed GL setup remounts a fresh one.
  const [noGL, setNoGL] = useState(false);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    // Preferred path: GPU shader ("Моя волна"-style soft sun). The edge is soft anyway, so 1.5x is plenty.
    const glDraw = noGL ? null : createWaveGL(c, Math.round(size * Math.min(1.25, window.devicePixelRatio || 1)));
    if (!noGL && !glDraw) { setNoGL(true); return; }
    if (glDraw) {
      let raf = 0, t = 0, last = performance.now(), m = moodRef.current, visible = true, beat = 1.5;
      const frame = (now: number) => {
        raf = 0;
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        kick.current *= Math.pow(0.03, dt);
        // Soft automatic "beat": a gentle swell every ~2–3 s, livelier when the channel is busy.
        beat -= dt;
        if (beat <= 0) { kick.current = Math.max(kick.current, 0.1 + energyRef.current * 0.1); beat = 3.2 - energyRef.current * 0.8; }
        m += (moodRef.current - m) * Math.min(1, dt * 2);
        t += dt * (0.85 + energyRef.current * 0.6 + kick.current * 1.2);
        glDraw({ t: t + 10, kick: kick.current, mood: m, energy: energyRef.current });
        if (!still && visible && document.visibilityState === "visible") raf = requestAnimationFrame(frame);
      };
      const resume = () => {
        if (raf || still || !visible || document.visibilityState !== "visible") return;
        last = performance.now();
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
      document.addEventListener("visibilitychange", resume);
      const io = typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(([en]) => { visible = en.isIntersecting; resume(); })
        : null;
      io?.observe(c);
      return () => { cancelAnimationFrame(raf); document.removeEventListener("visibilitychange", resume); io?.disconnect(); };
    }

    // Fallback without WebGL: Canvas 2D liquid drop.
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = size * dpr;
    c.height = size * dpr;
    ctx.scale(dpr, dpr);
    const s = size, cx = s / 2, cy = s / 2;

    // Contour: K control points, each radius driven by a few slow, incommensurate sines (smooth noise).
    const K = 12;
    const seeds = Array.from({ length: K }, (_, i) => [
      0.6 + ((i * 37) % 11) / 20, 0.37 + ((i * 53) % 7) / 25, i * 2.399, i * 1.13,
    ]);
    const contour = (t: number, R: number, amp: number, phase: number, sx: number, sy: number, rot: number) => {
      const pts: Array<[number, number]> = [];
      for (let i = 0; i < K; i++) {
        const [w1, w2, p1, p2] = seeds[i];
        const n = Math.sin(t * w1 + p1 + phase) * 0.6 + Math.sin(t * w2 * 1.7 + p2 - phase) * 0.4;
        const a = (i / K) * Math.PI * 2 + Math.sin(t * 0.21 + i) * 0.06;
        const r = R * (1 + n * 0.055 * amp);
        const x = Math.cos(a) * r * sx, y = Math.sin(a) * r * sy;
        pts.push([cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)]);
      }
      return pts;
    };

    let raf = 0, t = 0, last = performance.now(), m = moodRef.current, visible = true;
    const draw = (now: number) => {
      raf = 0;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      kick.current *= Math.pow(0.02, dt);
      const e = energyRef.current, kk = kick.current;
      m += (moodRef.current - m) * Math.min(1, dt * 2);
      t += dt * (0.45 + e * 0.6 + kk * 1.6);
      const tgt = m >= 0 ? WARM : COLD, mk = Math.abs(m);
      const [pink, violet, orange, hi] = NEUTRAL.map((n, i) => mix(n, tgt[i], mk));

      // Global stretch/squeeze that slowly rotates: the drop "breathes" and leans.
      const R = s * 0.33 * (1 + kk * 0.1 + Math.sin(t * 0.9) * 0.02);
      const st = 0.055 * Math.sin(t * 0.63) * (1 + kk);
      const sx = 1 + st, sy = 1 - st, rot = t * 0.12;
      const amp = 1 + e * 0.5 + kk * 1.5;

      ctx.clearRect(0, 0, s, s);

      // Soft outer glow.
      const glow = ctx.createRadialGradient(cx, cy, R * 0.5, cx, cy, R * 1.5);
      glow.addColorStop(0, rgba(violet, 0.55));
      glow.addColorStop(0.45, rgba(pink, 0.18));
      glow.addColorStop(1, rgba(orange, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, s, s);

      // Orbit lines: tilted, slowly rotating, each deforming on its own.
      for (let k = 0; k < 4; k++) {
        const pts = contour(t * (0.6 + k * 0.1), R * (1.12 + k * 0.07), 0.55 + k * 0.15, k * 2.1,
          1.09 + 0.04 * Math.sin(t * 0.4 + k), 0.92 - 0.03 * Math.sin(t * 0.4 + k), -t * (0.05 + k * 0.025) + k * 0.8);
        smoothPath(ctx, pts);
        ctx.strokeStyle = `rgba(255,${210 - k * 20},${235 - k * 10},${0.26 - k * 0.05})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }

      // Body.
      const body = contour(t, R, amp, 0, sx, sy, rot);
      ctx.save();
      smoothPath(ctx, body);
      ctx.clip();
      ctx.fillStyle = rgba(violet, 1);
      ctx.fillRect(0, 0, s, s);
      // Flowing colour pools inside (normal blending keeps colours saturated, no wash-out).
      const pools: Array<[RGB, number, number, number, number]> = [
        [pink, 0.0, 0.55, 0.62, 0.95], [orange, 2.2, -0.47, 0.62, 1], [violet, 4.1, 0.38, 0.55, 0.8], [orange, 5.3, -0.66, 0.4, 0.75],
      ];
      for (const [cc, ph, sp, rr, a] of pools) {
        const x = cx + Math.cos(t * sp + ph) * R * 0.55, y = cy + Math.sin(t * sp * 1.27 + ph * 0.7) * R * 0.5;
        const g = ctx.createRadialGradient(x, y, 0, x, y, R * rr * 1.6);
        g.addColorStop(0, rgba(cc, a));
        g.addColorStop(0.55, rgba(cc, a * 0.45));
        g.addColorStop(1, rgba(cc, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, s, s);
      }
      // Volume: specular highlight up-left, shadowed lower-right rim.
      const hx = cx - R * 0.35 + Math.sin(t * 0.5) * R * 0.08, hy = cy - R * 0.42;
      const spec = ctx.createRadialGradient(hx, hy, 0, hx, hy, R * 0.75);
      spec.addColorStop(0, rgba(hi, 0.55));
      spec.addColorStop(1, rgba(hi, 0));
      ctx.fillStyle = spec;
      ctx.fillRect(0, 0, s, s);
      const rim = ctx.createRadialGradient(cx - R * 0.2, cy - R * 0.25, R * 0.55, cx, cy, R * 1.12);
      rim.addColorStop(0, "rgba(20,8,40,0)");
      rim.addColorStop(1, "rgba(20,8,40,0.5)");
      ctx.fillStyle = rim;
      ctx.fillRect(0, 0, s, s);
      // Calmer centre so the number stays readable.
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.7);
      core.addColorStop(0, "rgba(30,10,50,0.22)");
      core.addColorStop(1, "rgba(30,10,50,0)");
      ctx.fillStyle = core;
      ctx.fillRect(0, 0, s, s);
      ctx.restore();

      // Thin rim light on the edge.
      smoothPath(ctx, body);
      ctx.strokeStyle = "rgba(255,230,245,0.28)";
      ctx.lineWidth = 1.2;
      ctx.stroke();

      if (!still && visible && document.visibilityState === "visible") raf = requestAnimationFrame(draw);
    };
    const resume = () => {
      if (raf || still || !visible || document.visibilityState !== "visible") return;
      last = performance.now();
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    const onVis = () => resume();
    document.addEventListener("visibilitychange", onVis);
    const io = typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(([en]) => { visible = en.isIntersecting; resume(); })
      : null;
    io?.observe(c);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVis);
      io?.disconnect();
    };
  }, [size, noGL]);

  return <canvas key={noGL ? "2d" : "gl"} ref={canvas} style={{ width: size, height: size }} aria-hidden />;
}
