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

export function apiPost<T>(path: string, opts: { signal?: AbortSignal } = {}): Promise<T> {
  return request<T>("POST", path, opts);
}

async function request<T>(
  method: "GET" | "POST",
  path: string,
  opts: { auth?: boolean; signal?: AbortSignal },
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.auth !== false) {
    const initData = webApp()?.initData;
    if (!initData) throw new ApiError(0, "no_telegram", "Откройте приложение через Telegram-бота");
    headers["X-Telegram-Init-Data"] = initData;
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { method, headers, signal: opts.signal });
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
