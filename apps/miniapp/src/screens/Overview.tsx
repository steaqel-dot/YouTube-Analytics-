import { useState } from "react";
import { ApiError, apiPost, type MeResponse } from "../lib/api";
import { dateTime, num } from "../lib/format";
import { haptic, openExternal } from "../lib/telegram";
import { Badge, Button, Card, MetricTile, SectionTitle } from "../design/ui";

export function ConnectCard({ me }: { me: MeResponse }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = me.youtube.status;

  const connect = async () => {
    haptic("tap");
    setBusy(true);
    setError(null);
    try {
      const { url } = await apiPost<{ url: string }>("/connection/start");
      openExternal(url);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Ошибка");
      haptic("error");
    } finally {
      setBusy(false);
    }
  };

  const revoked = status === "revoked" || status === "error";
  return (
    <Card className="mt-5">
      <div className="flex items-center justify-between">
        <div className="font-semibold">{revoked ? "Доступ к YouTube потерян" : "YouTube не подключён"}</div>
        <Badge tone={revoked ? "bad" : "warn"}>Нужно действие</Badge>
      </div>
      <p className="mt-2 text-sm text-muted">
        {me.setup.google_configured
          ? "Откроется Safari: войдите в Google-аккаунт с каналом KAIRO WORLD и разрешите доступ на чтение. Потом вернитесь в Telegram."
          : "Ключи Google в секретах Supabase заданы неверно:"}
      </p>
      {!me.setup.google_configured && (
        <ul className="mt-2 list-disc pl-5 text-sm text-warn">
          {(me.setup.google_problems ?? ["Не заданы GOOGLE_CLIENT_ID и GOOGLE_CLIENT_SECRET"]).map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      {error && <p className="mt-2 text-sm text-bad">{error}</p>}
      <div className="mt-4">
        <Button onClick={connect} disabled={busy || !me.setup.google_configured}>
          {busy ? "Открываю…" : revoked ? "Подключить заново" : "Подключить YouTube"}
        </Button>
      </div>
    </Card>
  );
}

export function Overview({ me }: { me: MeResponse }) {
  const connected = me.youtube.status === "active";
  const snap = me.snapshot;
  const analyticsReason = connected ? "Появится после загрузки аналитики (следующий этап)" : "Подключите YouTube";
  return (
    <div>
      <div className="mt-2 px-1">
        <div className="text-2xl font-bold">
          {me.channel?.title ?? (me.user.first_name ? `Привет, ${me.user.first_name}` : "Привет")}
        </div>
        <div className="mt-1 text-sm text-muted">
          {me.channel?.handle ?? "Сводка канала"}
        </div>
      </div>

      {!connected && <ConnectCard me={me} />}

      {snap && (
        <>
          <SectionTitle hint={dateTime(snap.captured_at, me.settings.timezone)}>Канал сейчас</SectionTitle>
          <div className="grid grid-cols-3 gap-3">
            <MetricTile
              label="Подписчики"
              value={snap.hidden_subscriber_count ? null : num(snap.subscriber_count)}
              unavailableReason="Скрыты в настройках канала"
            />
            <MetricTile label="Просмотры" value={num(snap.view_count)} />
            <MetricTile label="Видео" value={num(snap.video_count)} />
          </div>
          <p className="mt-2 px-1 text-[11px] text-muted">
            Источник: YouTube Data API. Число подписчиков YouTube отдаёт округлённым.
          </p>
        </>
      )}

      <SectionTitle hint="28 дней">Аналитика</SectionTitle>
      <div className="grid grid-cols-2 gap-3">
        <MetricTile label="Просмотры" unavailableReason={analyticsReason} />
        <MetricTile label="Время просмотра, ч" unavailableReason={analyticsReason} />
        <MetricTile label="Подписки +/−" unavailableReason={analyticsReason} />
        <MetricTile label="Ср. длительность" unavailableReason={analyticsReason} />
      </div>

      <SectionTitle>Охват</SectionTitle>
      <div className="grid grid-cols-2 gap-3">
        <MetricTile label="Показы значков" unavailableReason="Доступность через API проверим после подключения" />
        <MetricTile label="CTR значков" unavailableReason="Доступность через API проверим после подключения" />
      </div>
    </div>
  );
}
