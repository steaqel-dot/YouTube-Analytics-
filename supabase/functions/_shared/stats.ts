// Pure statistics for the rules-based analyst and forecasts. No I/O, fully unit-tested.

export function median(a: number[]): number {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Robust z-score of x against a baseline (median / scaled MAD). null when the baseline has no spread. */
export function robustZ(x: number, baseline: number[]): number | null {
  if (baseline.length < 3) return null;
  const med = median(baseline);
  const mad = median(baseline.map((v) => Math.abs(v - med))) * 1.4826;
  if (mad > 0) return (x - med) / mad;
  // Flat baseline: fall back to mean absolute deviation, else undefined.
  const mean = baseline.reduce((s, v) => s + v, 0) / baseline.length;
  const meanAbs = baseline.reduce((s, v) => s + Math.abs(v - mean), 0) / baseline.length;
  return meanAbs > 0 ? (x - med) / (meanAbs * 1.2533) : null;
}

export interface LinFit {
  a: number; // intercept
  b: number; // slope
  sigma: number; // residual standard deviation
  n: number;
  xMean: number;
  sxx: number;
}

export function linearFit(xs: number[], ys: number[]): LinFit | null {
  const n = xs.length;
  if (n < 3 || ys.length !== n) return null;
  const xMean = xs.reduce((s, v) => s + v, 0) / n;
  const yMean = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] - xMean) ** 2;
    sxy += (xs[i] - xMean) * (ys[i] - yMean);
  }
  if (sxx === 0) return null;
  const b = sxy / sxx;
  const a = yMean - b * xMean;
  let sse = 0;
  for (let i = 0; i < n; i++) sse += (ys[i] - (a + b * xs[i])) ** 2;
  return { a, b, sigma: Math.sqrt(sse / Math.max(1, n - 2)), n, xMean, sxx };
}

/** Point prediction with an approximate 95% prediction interval (OLS formula). */
export function linPredict(f: LinFit, x: number): { y: number; lo: number; hi: number } {
  const y = f.a + f.b * x;
  const se = f.sigma * Math.sqrt(1 + 1 / f.n + (x - f.xMean) ** 2 / f.sxx);
  return { y, lo: y - 1.96 * se, hi: y + 1.96 * se };
}

/** Mean absolute percentage error over pairs with a non-zero actual; null if none. */
export function mape(actual: number[], predicted: number[]): number | null {
  let s = 0, n = 0;
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] !== 0) {
      s += Math.abs((actual[i] - predicted[i]) / actual[i]);
      n++;
    }
  }
  return n ? s / n : null;
}

// ---------- cumulative video views: y = a + b·ln(1 + hours since publish) ----------

export interface Point { t: number; y: number } // t = hours since publish

export interface GrowthForecast {
  model: "log_growth";
  fit: LinFit;
  backtestMape: number | null;
  predict: (hours: number) => { y: number; lo: number; hi: number };
}

/**
 * Fits cumulative views against log time. Requires ≥ 8 points spanning ≥ 6 hours.
 * Predictions never go below the last observed value (views cannot decrease).
 */
export function fitLogGrowth(points: Point[]): GrowthForecast | null {
  const p = points.filter((q) => q.t >= 0 && Number.isFinite(q.y)).sort((a, b) => a.t - b.t);
  if (p.length < 8 || p[p.length - 1].t - p[0].t < 6) return null;
  const tx = (t: number) => Math.log1p(t);
  const fit = linearFit(p.map((q) => tx(q.t)), p.map((q) => q.y));
  if (!fit) return null;
  // Backtest: fit on the first 70% of the span, check the remaining points.
  const cut = p[0].t + (p[p.length - 1].t - p[0].t) * 0.7;
  const train = p.filter((q) => q.t <= cut), test = p.filter((q) => q.t > cut);
  let backtestMape: number | null = null;
  if (train.length >= 5 && test.length >= 1) {
    const f2 = linearFit(train.map((q) => tx(q.t)), train.map((q) => q.y));
    if (f2) backtestMape = mape(test.map((q) => q.y), test.map((q) => f2.a + f2.b * tx(q.t)));
  }
  const last = p[p.length - 1].y;
  return {
    model: "log_growth",
    fit,
    backtestMape,
    predict: (h) => {
      const r = linPredict(fit, tx(h));
      return { y: Math.max(last, r.y), lo: Math.max(last, r.lo), hi: Math.max(last, r.hi) };
    },
  };
}

// ---------- daily series: damped Holt (level + trend) ----------

export interface HoltForecast {
  model: "holt_damped";
  alpha: number;
  beta: number;
  phi: number;
  sigma: number;
  backtestMape: number | null;
  forecast: Array<{ y: number; lo: number; hi: number }>;
}

function holtRun(y: number[], alpha: number, beta: number, phi: number) {
  let level = y[0], trend = y.length > 1 ? y[1] - y[0] : 0, sse = 0;
  for (let i = 1; i < y.length; i++) {
    const pred = level + phi * trend;
    sse += (y[i] - pred) ** 2;
    const prevLevel = level;
    level = alpha * y[i] + (1 - alpha) * (level + phi * trend);
    trend = beta * (level - prevLevel) + (1 - beta) * phi * trend;
  }
  return { level, trend, sse };
}

function holtForecast(y: number[], alpha: number, beta: number, phi: number, h: number) {
  const { level, trend, sse } = holtRun(y, alpha, beta, phi);
  const sigma = Math.sqrt(sse / Math.max(1, y.length - 2));
  const out: Array<{ y: number; lo: number; hi: number }> = [];
  let damp = 0;
  for (let k = 1; k <= h; k++) {
    damp += phi ** k;
    const v = Math.max(0, level + damp * trend);
    const w = 1.96 * sigma * Math.sqrt(k);
    out.push({ y: v, lo: Math.max(0, v - w), hi: v + w });
  }
  return { out, sigma };
}

/** Requires ≥ 28 days with at least 14 non-zero days. Parameters chosen by grid search on one-step SSE. */
export function fitHolt(y: number[], horizon: number): HoltForecast | null {
  if (y.length < 28 || y.filter((v) => v > 0).length < 14) return null;
  const phi = 0.9;
  let best = { alpha: 0.3, beta: 0.1, sse: Infinity };
  for (const alpha of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
    for (const beta of [0.01, 0.05, 0.1, 0.2, 0.3]) {
      const { sse } = holtRun(y, alpha, beta, phi);
      if (sse < best.sse) best = { alpha, beta, sse };
    }
  }
  const bt = holtForecast(y.slice(0, -7), best.alpha, best.beta, phi, 7).out.map((p) => p.y);
  const backtestMape = mape(y.slice(-7), bt);
  const { out, sigma } = holtForecast(y, best.alpha, best.beta, phi, horizon);
  return { model: "holt_damped", alpha: best.alpha, beta: best.beta, phi, sigma, backtestMape, forecast: out };
}

export function pctChange(cur: number, prev: number): number | null {
  return prev > 0 ? (cur - prev) / prev : null;
}
