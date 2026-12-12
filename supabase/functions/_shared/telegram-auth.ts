// Verification of Telegram Mini App initData.
// Algorithm: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
//   secret_key = HMAC_SHA256(key = "WebAppData", msg = bot_token)
//   hash       = hex(HMAC_SHA256(key = secret_key, msg = data_check_string))
// data_check_string = all fields except `hash`, sorted by key, "key=value" joined by "\n".

export interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  photo_url?: string;
}

export type InitDataResult =
  | { ok: true; user: TelegramUser; authDate: number }
  | { ok: false; reason: "missing" | "malformed" | "bad_signature" | "expired" | "no_user" };

const enc = new TextEncoder();

async function hmac(key: Uint8Array<ArrayBuffer>, msg: string): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signInitData(fields: Record<string, string>, botToken: string): Promise<string> {
  const dataCheckString = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
  const secret = await hmac(enc.encode("WebAppData"), botToken);
  return toHex(await hmac(secret, dataCheckString));
}

export async function verifyInitData(
  initData: string | null,
  botToken: string,
  maxAgeSeconds: number,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<InitDataResult> {
  if (!initData) return { ok: false, reason: "missing" };
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(initData);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return { ok: false, reason: "malformed" };

  const fields: Record<string, string> = {};
  for (const [k, v] of params) if (k !== "hash") fields[k] = v;

  const expected = await signInitData(fields, botToken);
  if (!timingSafeEqualHex(expected, hash)) return { ok: false, reason: "bad_signature" };

  const authDate = Number(fields["auth_date"]);
  if (!Number.isFinite(authDate) || authDate <= 0) return { ok: false, reason: "malformed" };
  if (nowSeconds - authDate > maxAgeSeconds) return { ok: false, reason: "expired" };

  if (!fields["user"]) return { ok: false, reason: "no_user" };
  let user: TelegramUser;
  try {
    user = JSON.parse(fields["user"]);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (typeof user?.id !== "number") return { ok: false, reason: "no_user" };
  return { ok: true, user, authDate };
}
