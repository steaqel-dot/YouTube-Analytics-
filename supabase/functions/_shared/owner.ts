// Owner-only access: every request must carry valid Telegram initData of OWNER_TELEGRAM_ID.
import { HttpError } from "./http.ts";
import { type TelegramUser, verifyInitData } from "./telegram-auth.ts";
import { audit } from "./db.ts";

const MAX_AGE_SECONDS = 24 * 60 * 60;

export async function requireOwner(req: Request): Promise<TelegramUser> {
  const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!botToken) {
    throw new HttpError(503, "not_configured", "Сервер не настроен: не задан TELEGRAM_BOT_TOKEN", {
      missing: ["TELEGRAM_BOT_TOKEN"],
    });
  }

  const result = await verifyInitData(req.headers.get("x-telegram-init-data"), botToken, MAX_AGE_SECONDS);
  if (!result.ok) {
    if (result.reason !== "missing") await audit("auth_invalid_initdata", null, { reason: result.reason });
    const message = result.reason === "expired"
      ? "Сессия устарела — закройте и снова откройте приложение"
      : "Откройте приложение через Telegram-бота";
    throw new HttpError(401, `initdata_${result.reason}`, message);
  }

  const ownerRaw = Deno.env.get("OWNER_TELEGRAM_ID");
  if (!ownerRaw) {
    // Signature is valid, so echoing the caller's own id back is safe and helps first-time setup.
    throw new HttpError(403, "owner_not_configured", "Не задан OWNER_TELEGRAM_ID", { your_id: result.user.id });
  }
  if (String(result.user.id) !== ownerRaw.trim()) {
    await audit("auth_denied", result.user.id, { username: result.user.username ?? null });
    throw new HttpError(403, "forbidden", "Доступ закрыт");
  }
  return result.user;
}
