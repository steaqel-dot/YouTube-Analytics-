import { useEffect, useState } from "react";
import { apiGet, type HealthResponse, type MeResponse } from "../lib/api";
import { Badge, Card, SectionTitle } from "../design/ui";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-line py-3 last:border-0">
      <span className="text-sm text-muted">{label}</span>
      <span className="text-sm">{children}</span>
    </div>
  );
}

export function Settings({ me }: { me: MeResponse }) {
  const [health, setHealth] = useState<HealthResponse | "error" | null>(null);
  useEffect(() => {
    apiGet<HealthResponse>("/health", { auth: false }).then(setHealth).catch(() => setHealth("error"));
  }, []);

  const yt = me.youtube;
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
          {yt.status === "active" && <Badge tone="good">активно</Badge>}
          {yt.status === "not_connected" && <Badge tone="warn">не подключено</Badge>}
          {(yt.status === "revoked" || yt.status === "error") && <Badge tone="bad">требует переподключения</Badge>}
        </Row>
        {yt.status !== "not_connected" && <Row label="Аккаунт Google">{yt.google_email ?? "—"}</Row>}
        <Row label="Канал">{me.channel?.title ?? "—"}</Row>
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
        <Row label="Часовой пояс">{me.settings.timezone}</Row>
        <Row label="Версия">0.1.0 · Фаза 1</Row>
      </Card>
    </div>
  );
}
