import { useEffect, useState } from "react";
import { ApiError, apiGet, apiPost, type HealthResponse, type MeResponse } from "../lib/api";
import { dateTime } from "../lib/format";
import { haptic } from "../lib/telegram";
import { Badge, Button, Card, SectionTitle } from "../design/ui";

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

  useEffect(() => {
    apiGet<HealthResponse>("/health", { auth: false }).then(setHealth).catch(() => setHealth("error"));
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
        <Row label="Версия">0.2.0 · Фаза 2</Row>
      </Card>
    </div>
  );
}
