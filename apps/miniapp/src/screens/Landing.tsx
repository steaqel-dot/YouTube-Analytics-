// Shown when the page is opened outside Telegram (also serves as the public home page
// required by Google's OAuth consent screen). Contains no analytics data.
import { Logo } from "../App";

export function Landing() {
  const base = import.meta.env.BASE_URL;
  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col justify-center gap-6 px-6 py-12">
      <Logo />
      <p className="text-[15px] leading-relaxed text-muted">
        Частное приложение для аналитики YouTube-канала KAIRO WORLD. Работает только внутри Telegram и
        только для владельца канала.
      </p>
      <p className="text-[15px] leading-relaxed text-muted">
        Данные берутся из официальных YouTube Data API и YouTube Analytics API с доступом только на чтение.
      </p>
      <div className="flex gap-4 text-sm">
        <a className="text-accent-2 underline" href={`${base}privacy.html`}>Политика конфиденциальности</a>
        <a className="text-accent-2 underline" href={`${base}terms.html`}>Условия</a>
      </div>
    </div>
  );
}
