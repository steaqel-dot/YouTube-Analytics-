// Outgoing Telegram Bot API messages to the owner (alerts, reports).

export async function notifyOwner(html: string): Promise<boolean> {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const chatId = Deno.env.get("OWNER_TELEGRAM_ID");
  if (!token || !chatId) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: html, parse_mode: "HTML", disable_web_page_preview: true }),
    });
    if (!res.ok) console.error("telegram sendMessage", res.status, await res.text());
    return res.ok;
  } catch (e) {
    console.error("telegram sendMessage failed", e);
    return false;
  }
}
