// Classification of Google API errors and short in-request retries.
// Long waits (quota exhausted, many failures) are handled by the job queue, not here.

export type ErrorClass =
  | "auth" // 401: token expired/invalid -> refresh once
  | "quota" // daily quota exhausted -> stop until Pacific midnight
  | "rate" // rate limited -> back off
  | "transient" // 5xx / network -> back off
  | "unsupported" // 400 bad metric/dimension combination -> do not retry
  | "forbidden" // 403 other (e.g. monetary data not available)
  | "not_found"
  | "fatal";

export class GoogleApiError extends Error {
  constructor(
    public status: number,
    public reason: string,
    public cls: ErrorClass,
    message: string,
  ) {
    super(message);
  }
}

export function classify(status: number, reason: string): ErrorClass {
  if (status === 401) return "auth";
  if (status === 403 && (reason === "quotaExceeded" || reason === "dailyLimitExceeded")) return "quota";
  if (status === 429 || reason === "rateLimitExceeded" || reason === "userRateLimitExceeded") return "rate";
  if (status >= 500 || status === 0) return "transient";
  if (status === 400) return "unsupported";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  return "fatal";
}

export async function parseGoogleError(res: Response): Promise<GoogleApiError> {
  const body = await res.json().catch(() => null);
  const err = body?.error;
  const reason: string = err?.errors?.[0]?.reason ?? err?.status ?? (typeof err === "string" ? err : "unknown");
  const message: string = err?.message ?? body?.error_description ?? `HTTP ${res.status}`;
  return new GoogleApiError(res.status, reason, classify(res.status, reason), message);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retries rate/transient failures up to `attempts` times with exponential backoff + jitter. */
export async function withRetry<T>(fn: () => Promise<T>, attempts = 3, baseMs = 500): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      const retryable = e instanceof GoogleApiError ? e.cls === "rate" || e.cls === "transient" : e instanceof TypeError;
      if (!retryable || i === attempts - 1) throw e;
      await sleep(baseMs * 2 ** i + Math.random() * baseMs);
    }
  }
  throw last;
}

/** Next midnight in America/Los_Angeles (when the Data API daily quota resets). */
export function nextPacificMidnight(now = new Date()): Date {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const [h, m, s] = fmt.format(now).split(":").map(Number);
  const secondsSinceMidnight = (h % 24) * 3600 + m * 60 + s;
  return new Date(now.getTime() + (86400 - secondsSinceMidnight) * 1000 + 60_000);
}
