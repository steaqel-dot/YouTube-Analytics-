import { useEffect, useState } from "react";
import { ApiError, apiGet, type AudienceResponse, type MeResponse } from "../lib/api";
import { shortDate } from "../lib/format";
import { haptic } from "../lib/telegram";
import { Card, SectionTitle, Spinner } from "../design/ui";
import { ShareBars } from "../design/ShareBars";

const PERIODS = [["28", "28 дн"], ["90", "90 дн"], ["all", "Всё время"]] as const;

const TRAFFIC: Record<string, string> = {
  SHORTS: "Лента Shorts", YT_SEARCH: "Поиск YouTube", SUBSCRIBER: "Подписки", BROWSE: "Главная и рекомендации",
  RELATED_VIDEO: "Похожие видео", YT_CHANNEL: "Страница канала", EXT_URL: "Внешние сайты", NO_LINK_OTHER: "Прямые/неизвестно",
  NOTIFICATION: "Уведомления", PLAYLIST: "Плейлисты", YT_PLAYLIST_PAGE: "Страница плейлиста", YT_OTHER_PAGE: "Другие страницы YouTube",
  END_SCREEN: "Конечные заставки", ANNOTATION: "Подсказки", HASHTAGS: "Хэштеги", SOUND_PAGE: "Страница звука",
  CAMPAIGN_CARD: "Карточки кампаний", ADVERTISING: "Реклама", LIVE_REDIRECT: "Переход с эфира", PRODUCT_PAGE: "Страница товара",
  NO_LINK_EMBEDDED: "Встроенный плеер", VIDEO_REMIXES: "Ремиксы", IMMERSIVE_LIVE: "Иммерсивный эфир",
};
const DEVICE: Record<string, string> = { MOBILE: "Телефон", DESKTOP: "Компьютер", TABLET: "Планшет", TV: "ТВ", GAME_CONSOLE: "Консоль", UNKNOWN_PLATFORM: "Неизвестно" };
const SUBS: Record<string, string> = { SUBSCRIBED: "Подписчики", UNSUBSCRIBED: "Не подписаны" };
const PLAYBACK: Record<string, string> = { WATCH: "Страница просмотра", EMBEDDED: "Встроенный плеер", CHANNEL: "Страница канала",
  BROWSE: "Главная/лента", SEARCH: "Поиск", SHORTS: "Лента Shorts", YT_OTHER: "Другое на YouTube", EXTERNAL_APP: "Внешние приложения", MOBILE: "Мобильное" };
const GENDER: Record<string, string> = { female: "Ж", male: "М", user_specified: "Другое" };
const regionName = (() => {
  try {
    const dn = new Intl.DisplayNames(["ru"], { type: "region" });
    return (c: string) => dn.of(c) ?? c;
  } catch {
    return (c: string) => c;
  }
})();

type Dim = AudienceResponse["dimensions"][string];

function byViews(d: Dim | undefined, label: (v: string) => string, metric = "views") {
  const rows = (d?.rows ?? []).map((r) => ({ label: label(r.value), value: r.metrics[metric] ?? 0 })).filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value);
  return { rows, total: rows.reduce((s, r) => s + r.value, 0) };
}

function Section({ title, data, dimKey, children }: {
  title: string; data: AudienceResponse; dimKey: string; children: (d: Dim) => React.ReactNode;
}) {
  const d = data.dimensions[dimKey];
  const av = data.availability[dimKey];
  const empty = !d || d.rows.length === 0;
  return (
    <>
      <SectionTitle hint={d ? `${shortDate(d.period_start)} – ${shortDate(d.period_end)}` : undefined}>{title}</SectionTitle>
      <Card>
        {empty ? (
          <p className="text-sm text-muted">
            {av?.status === "unsupported" ? "YouTube API не отдаёт этот отчёт для канала."
              : av ? "YouTube пока не отдаёт данные: мало просмотров за период или сработал порог приватности."
              : "Ожидает первой синхронизации."}
          </p>
        ) : children(d)}
      </Card>
    </>
  );
}

export function Audience({ me }: { me: MeResponse }) {
  const [period, setPeriod] = useState<string>("28");
  const [data, setData] = useState<AudienceResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!me.channel) return;
    const ac = new AbortController();
    setData(null);
    apiGet<AudienceResponse>(`/audience?period=${period}`, { signal: ac.signal })
      .then(setData)
      .catch((e) => { if (!ac.signal.aborted) setErr(e instanceof ApiError ? e.message : "Ошибка загрузки"); });
    return () => ac.abort();
  }, [period, me.channel]);

  if (!me.channel) return <Card className="mt-5"><p className="text-sm text-muted">Подключите YouTube.</p></Card>;

  return (
    <div>
      <div className="mt-2 flex items-center justify-between px-1">
        <div className="text-xl font-bold">Аудитория</div>
        <div className="flex rounded-lg border border-line bg-surface p-0.5">
          {PERIODS.map(([id, label]) => (
            <button key={id} onClick={() => { haptic("tap"); setPeriod(id); }}
              className={`rounded-md px-2.5 py-1 text-xs ${period === id ? "bg-surface-2 text-text" : "text-muted"}`}>{label}</button>
          ))}
        </div>
      </div>
      <p className="mt-1 px-1 text-[11px] text-muted">
        Источник: YouTube Analytics API, обновляется раз в сутки. Данные приходят с задержкой 1–3 дня.
      </p>
      {err && <Card className="mt-4"><p className="text-sm text-bad">{err}</p></Card>}
      {!data && !err && <div className="mt-10 flex justify-center"><Spinner /></div>}
      {data && (
        <>
          <Section title="Источники трафика" data={data} dimKey="insightTrafficSourceType">
            {(d) => { const b = byViews(d, (v) => TRAFFIC[v] ?? v); return <ShareBars {...b} unit="просм." />; }}
          </Section>
          <Section title="География" data={data} dimKey="country">
            {(d) => { const b = byViews(d, regionName); return <ShareBars {...b} unit="просм." />; }}
          </Section>
          <Section title="Возраст и пол" data={data} dimKey="ageGroup,gender">
            {(d) => {
              const rows = d.rows.map((r) => {
                const [age, g] = r.value.split("|");
                return { label: `${age.replace("age", "").replace("-", "–")} · ${GENDER[g] ?? g}`, value: r.metrics.viewerPercentage ?? 0 };
              }).filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
              return (
                <>
                  <ShareBars rows={rows} total={100} limit={10} />
                  <p className="mt-3 text-[11px] text-muted">Доля просмотров среди зрителей, вошедших в аккаунт.</p>
                </>
              );
            }}
          </Section>
          <Section title="Подписчики и не подписчики" data={data} dimKey="subscribedStatus">
            {(d) => { const b = byViews(d, (v) => SUBS[v] ?? v); return <ShareBars {...b} unit="просм." />; }}
          </Section>
          <Section title="Устройства" data={data} dimKey="deviceType">
            {(d) => { const b = byViews(d, (v) => DEVICE[v] ?? v); return <ShareBars {...b} unit="просм." />; }}
          </Section>
          <Section title="Операционные системы" data={data} dimKey="operatingSystem">
            {(d) => { const b = byViews(d, (v) => v.replace(/_/g, " ")); return <ShareBars {...b} unit="просм." />; }}
          </Section>
          <Section title="Где смотрят" data={data} dimKey="insightPlaybackLocationType">
            {(d) => { const b = byViews(d, (v) => PLAYBACK[v] ?? v); return <ShareBars {...b} unit="просм." />; }}
          </Section>
          <Section title="Куда делятся" data={data} dimKey="sharingService">
            {(d) => { const b = byViews(d, (v) => v.replace(/_/g, " ").toLowerCase(), "shares"); return <ShareBars {...b} unit="раз" />; }}
          </Section>
        </>
      )}
    </div>
  );
}
