// Client for the `api` Edge Function. The only "secret" the client holds is Telegram initData,
// which the server verifies on every request.
import { webApp } from "./telegram";

export const API_BASE: string =
  import.meta.env.VITE_API_URL ?? "https://mikqsmpzwvsvccciffpa.supabase.co/functions/v1/api";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export function apiGet<T>(path: string, opts: { auth?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  return request<T>("GET", path, opts);
}

export function apiPost<T>(path: string, opts: { signal?: AbortSignal; body?: unknown } = {}): Promise<T> {
  return request<T>("POST", path, opts);
}

async function request<T>(
  method: "GET" | "POST",
  path: string,
  opts: { auth?: boolean; signal?: AbortSignal; body?: unknown },
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.auth !== false) {
    const initData = webApp()?.initData;
    if (!initData) throw new ApiError(0, "no_telegram", "Откройте приложение через Telegram-бота");
    headers["X-Telegram-Init-Data"] = initData;
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method, headers, signal: opts.signal,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, "network", "Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = body?.error ?? {};
    throw new ApiError(res.status, err.code ?? "http_" + res.status, err.message ?? `Ошибка ${res.status}`, err);
  }
  return body as T;
}

export interface MeResponse {
  user: { id: number; first_name: string | null; username: string | null };
  youtube:
    | { status: "not_connected" }
    | {
      status: "active" | "revoked" | "error";
      google_email: string | null;
      scopes: string[];
      last_refreshed_at: string | null;
      last_error: string | null;
    };
  channel: {
    channel_id: string;
    title: string | null;
    handle: string | null;
    monetization_status: string;
    updated_at: string;
  } | null;
  snapshot: {
    captured_at: string;
    subscriber_count: string | null;
    view_count: string | null;
    video_count: number | null;
    hidden_subscriber_count: boolean | null;
  } | null;
  settings: { timezone: string };
  setup: { google_configured: boolean; google_problems?: string[] };
}

export interface HealthResponse {
  ok: boolean;
  db: boolean;
  time: string;
}

export interface LiveBlock {
  captured_at: string;
  videos: number;
  views: number;
  likes: number;
  comments: number;
  views_last_hour: number | null;
  views_last_24h: number | null;
}

export interface PeriodTotals {
  days: number;
  views: number | null;
  engaged_views: number | null;
  watch_hours: number | null;
  avg_view_duration_s: number | null;
  avg_view_pct: number | null;
  subs_gained: number | null;
  subs_lost: number | null;
  subs_net: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  revenue: number | null;
}

export interface Availability {
  metric_key: string;
  status: string;
  reason: string | null;
}

export interface OverviewResponse {
  has_data: boolean;
  live?: LiveBlock | null;
  availability?: Record<string, Availability>;
  period?: { start: string; end: string; prev_start: string; prev_end: string; days: number; first_available: string };
  current?: PeriodTotals;
  previous?: PeriodTotals;
  series?: Array<{ date: string; views: number | null; minutes: number | null; subs_net: number | null; is_final: boolean }>;
  top?: Array<{ video_id: string; title: string; content_type: string; thumb: string | null; views: number | null }>;
}

export interface VideoRow {
  video_id: string;
  title: string;
  content_type: string;
  published_at: string | null;
  duration_seconds: number | null;
  privacy_status: string | null;
  removed_at: string | null;
  thumb: string | null;
  view_count: number | null;
  like_count: number | null;
  comment_count: number | null;
  captured_at: string | null;
  views_28: number | null;
  avg_pct: number | null;
  views_1h: number | null;
  views_24h: number | null;
}

export interface SyncStatus {
  counts: Record<string, number>;
  recent: Array<{ job_type: string; status: string; attempts: number; last_error: string | null; finished_at: string | null; next_run_at: string }>;
  quota_used_today: number;
  quota_limit: number;
  last_success_at: string | null;
  analytics_last_date: string | null;
  analytics_fetched_at: string | null;
  scheduler_active: boolean;
}

export interface AudienceResponse {
  dimensions: Record<string, { period_start: string; period_end: string; rows: Array<{ value: string; metrics: Record<string, number> }> }>;
  availability: Record<string, { status: string; reason: string | null }>;
}

export interface VideoDetail {
  video: { video_id: string; title: string; published_at: string | null; duration_seconds: number | null };
  daily: Array<{ date: string; views: number | null; minutes: number | null; avg_pct: number | null; subs: number | null; is_final: boolean }>;
  snapshots: Array<{ at: string; views: number | null }>;
  retention: Array<{ x: number; y: number | null; rel: number | null }>;
  retention_period: { period_start: string; period_end: string } | null;
}

export type InsightTone = "positive" | "negative" | "neutral";
export interface RuleStatus { id: string; label: string; status: "fired" | "quiet" | "insufficient"; reason?: string }
export interface ForecastPoint { y: number; lo: number; hi: number; date?: string; at?: string; hours?: number }
export interface Forecast {
  target_scope: "channel" | "video";
  target_id: string;
  metric: "views_cumulative" | "views_daily" | "subscribers";
  model: string;
  generated_at: string;
  training_from: string;
  training_to: string;
  horizon_days: number;
  points: ForecastPoint[];
  backtest_mape: number | null;
  title: string | null;
  actual: Array<{ x: string; y: number }>;
}
export interface AnalystResponse {
  run: null | {
    generated_at: string;
    rules: RuleStatus[];
    insights: Array<{ kind: string; tone: InsightTone; title: string; body: string }>;
  };
  forecasts: Forecast[];
}
export interface ReportSettings {
  timezone: string;
  report_daily_enabled: boolean;
  report_daily_time: string;
  report_weekly_enabled: boolean;
  report_weekly_dow: number;
  report_monthly_enabled: boolean;
}
export interface ReportsResponse {
  settings: ReportSettings;
  reports: Array<{ id: number; kind: string; period_start: string; period_end: string; status: string;
    generated_at: string; delivered_at: string | null; error: string | null }>;
}
