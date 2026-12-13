import { useEffect, useState } from "react";
import { ApiError, apiGet, apiPost, type HealthResponse, type MeResponse, type SyncStatus } from "../lib/api";
import { dateTime, num, shortDate } from "../lib/format";
import { haptic, webApp } from "../lib/telegram";
import { Badge, Button, Card, Pills, SectionTitle } from "../design/ui";
import { getThemePref, setThemePref, type ThemePref } from "../lib/theme";

const SCOPE_MONETARY = "https://www.googleapis.com/auth/yt-analytics-monetary.readonly";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-line py-3 last:border-0">
      <span className="text-sm text-muted">{label}</span>
      <span className="text-right text-sm">{children}</span>
    </div>
  );
}

export function Settings({ me, onChanged }: { me: MeResponse; onChanged: () => void }) {
  const [health, setHealth] = useState<HealthResponse | "error" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  const [sync, setSync] = useState<SyncStatus | null>(null);
  const loadSync = () => {
    if (me.youtube.status !== "not_connected") apiGet<SyncStatus>("/sync/status").then(setSync).catch(() => setSync(null));
  };
  useEffect(() => {
    apiGet<HealthResponse>("/health", { auth: false }).then(setHealth).catch(() => setHealth("error"));
    loadSync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (key: string, path: string, okText: string) => {
    haptic("tap");
    setBusy(key);
    setMsg(null);
    try {
      await apiPost(path);
      setMsg(okText);
      haptic("success");
      onChanged();
      if (key === "sync") setTimeout(loadSync, 15_000);
    } catch (e) {
      setMsg(e instanceof ApiError ? `${e.message} (${e.code})` : "Ошибка");
      haptic("error");
    } finally {
      setBusy(null);
      setConfirm(false);
    }
  };

  const yt = me.youtube;
  const active = yt.status === "active";
  return (
    <div>
      <ProfileHead name={me.user.first_name} username={me.user.username} />
      <SectionTitle>Оформление</SectionTitle>
      <ThemePicker />

      <SectionTitle>Доступ</SectionTitle>
      <Card>
        <Row label="Владелец">
          <Badge tone="good">подтверждён</Badge>
        </Row>
        <Row label="Telegram ID">
          <span className="tabular">{me.user.id}</span>
        </Row>
      </Card>

      <SectionTitle>YouTube</SectionTitle>
      <Card>
        <Row label="Подключение">
          {active && <Badge tone="good">активно</Badge>}
          {yt.status === "not_connected" && <Badge tone="warn">не подключено</Badge>}
          {(yt.status === "revoked" || yt.status === "error") && <Badge tone="bad">требует переподключения</Badge>}
        </Row>
        <Row label="Канал">{me.channel?.title ?? "—"}</Row>
        {yt.status !== "not_connected" && (
          <>
            <Row label="Доступ к доходам">
              {yt.scopes.includes(SCOPE_MONETARY) ? "разрешён" : "не разрешён"}
            </Row>
            <Row label="Токен обновлён">
              {yt.last_refreshed_at ? dateTime(yt.last_refreshed_at, me.settings.timezone) : "—"}
            </Row>
            {yt.last_error && <Row label="Последняя ошибка">{yt.last_error}</Row>}
          </>
        )}
        {active && (
          <div className="mt-3 flex flex-col gap-2">
            <Button variant="ghost" disabled={busy !== null} onClick={() => run("refresh", "/channel/refresh", "Данные канала обновлены")}>
              {busy === "refresh" ? "Обновляю…" : "Обновить данные канала"}
            </Button>
            {!confirm ? (
              <Button variant="ghost" disabled={busy !== null} onClick={() => setConfirm(true)}>Отключить YouTube</Button>
            ) : (
              <Button disabled={busy !== null} onClick={() => run("disc", "/connection/disconnect", "YouTube отключён")}>
                {busy === "disc" ? "Отключаю…" : "Точно отключить? Сохранённая история останется"}
              </Button>
            )}
          </div>
        )}
        {msg && <p className="mt-3 text-sm text-muted">{msg}</p>}
      </Card>

      {sync && (
        <>
          <SectionTitle>Синхронизация</SectionTitle>
          <Card>
            <Row label="Расписание">
              {sync.scheduler_active ? <Badge tone="good">каждые 10 мин</Badge> : <Badge tone="bad">выключено</Badge>}
            </Row>
            <Row label="Последний успешный сбор">
              {sync.last_success_at ? dateTime(sync.last_success_at, me.settings.timezone) : "—"}
            </Row>
            <Row label="Аналитика есть по">{sync.analytics_last_date ? shortDate(sync.analytics_last_date) : "—"}</Row>
            <Row label="Квота Data API сегодня">
              <span className="tabular">{num(sync.quota_used_today)} / {num(sync.quota_limit)}</span>
            </Row>
            <Row label="Задачи">
              <span className="tabular text-xs">
                в очереди {sync.counts.queued ?? 0} · ошибки {sync.counts.failed ?? 0}
              </span>
            </Row>
            {sync.recent.filter((j) => j.status === "failed").slice(0, 3).map((j, i) => (
              <p key={i} className="mt-2 break-words text-[11px] text-bad">{j.job_type}: {j.last_error}</p>
            ))}
            {active && (
              <div className="mt-3">
                <Button variant="ghost" disabled={busy !== null}
                  onClick={() => run("sync", "/sync/run", "Сбор запущен — данные обновятся в течение минуты")}>
                  {busy === "sync" ? "Запускаю…" : "Синхронизировать сейчас"}
                </Button>
              </div>
            )}
          </Card>
        </>
      )}


      <SectionTitle>Система</SectionTitle>
      <Card>
        <Row label="Сервер и база">
          {health === null && <span className="text-muted">проверка…</span>}
          {health === "error" && <Badge tone="bad">недоступно</Badge>}
          {health !== null && health !== "error" && (
            <Badge tone={health.ok ? "good" : "bad"}>{health.ok ? "работает" : "ошибка БД"}</Badge>
          )}
        </Row>
        <Row label="Ключи Google">
          {me.setup.google_configured ? <Badge tone="good">заданы</Badge> : <Badge tone="warn">не заданы</Badge>}
        </Row>
        <Row label="Часовой пояс">{me.settings.timezone}</Row>
        <Row label="Версия">0.5.0 · Фаза 5</Row>
      </Card>
    </div>
  );
}

const THEMES = [["system", "Как в Telegram"], ["dark", "Тёмная"], ["light", "Светлая"]] as const;

function ThemePicker() {
  const [pref, setPref] = useState<ThemePref>(getThemePref);
  return (
    <Pills fill items={THEMES} value={pref} onChange={(v) => { setPref(v); setThemePref(v); }} />
  );
}

function ProfileHead({ name, username }: { name: string | null; username: string | null }) {
  const photo = webApp()?.initDataUnsafe.user?.photo_url;
  return (
    <div className="mt-4 flex items-center gap-4 px-1">
      <div className="h-16 w-16 shrink-0 overflow-hidden rounded-full">
        {photo
          ? <img src={photo} alt="" className="h-full w-full object-cover" />
          : <div className="kairo-gradient flex h-full w-full items-center justify-center text-2xl font-extrabold text-white">
              {(name ?? "?").slice(0, 1).toUpperCase()}
            </div>}
      </div>
      <div className="min-w-0">
        <div className="truncate text-[24px] font-extrabold leading-tight tracking-tight">{name ?? "Профиль"}</div>
        <div className="truncate text-sm text-muted">{username ? `@${username} · владелец канала` : "Владелец канала"}</div>
      </div>
    </div>
  );
}
