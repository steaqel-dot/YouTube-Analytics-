// Shared HTTP helpers: CORS restricted to the Mini App origin, JSON responses, typed errors.

const DEFAULT_ORIGIN = "https://steaqel-dot.github.io";

export function allowedOrigin(): string {
  return Deno.env.get("MINIAPP_ORIGIN") ?? DEFAULT_ORIGIN;
}

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin");
  const allowed = allowedOrigin();
  return {
    "Access-Control-Allow-Origin": origin === allowed ? origin : allowed,
    "Access-Control-Allow-Headers": "content-type, x-telegram-init-data",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

export function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(req),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string, public extra?: Record<string, unknown>) {
    super(message ?? code);
  }
}

export function errorResponse(req: Request, e: unknown): Response {
  if (e instanceof HttpError) {
    return json(req, e.status, { error: { code: e.code, message: e.message, ...e.extra } });
  }
  console.error("unhandled", e);
  return json(req, 500, { error: { code: "internal", message: "Внутренняя ошибка сервера" } });
}
