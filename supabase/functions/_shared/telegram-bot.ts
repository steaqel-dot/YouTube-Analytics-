// Outgoing Telegram Bot API messages to the owner (alerts, reports).

export interface SendResult {
  ok: boolean;
  messageId: number | null;
  error: string | null;
}

export async function sendOwnerMessage(html: string, replyMarkup?: unknown): Promise<SendResult> {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const chatId = Deno.env.get("OWNER_TELEGRAM_ID");
  if (!token || !chatId) return { ok: false, messageId: null, error: "TELEGRAM_BOT_TOKEN или OWNER_TELEGRAM_ID не заданы" };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId, text: html, parse_mode: "HTML", disable_web_page_preview: true,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.ok) {
      const err = `${res.status} ${body?.description ?? ""}`.trim();
      console.error("telegram sendMessage", err);
      return { ok: false, messageId: null, error: err };
    }
    return { ok: true, messageId: body.result?.message_id ?? null, error: null };
  } catch (e) {
    console.error("telegram sendMessage failed", e);
    return { ok: false, messageId: null, error: String(e) };
  }
}

export async function notifyOwner(html: string): Promise<boolean> {
  return (await sendOwnerMessage(html)).ok;
}
