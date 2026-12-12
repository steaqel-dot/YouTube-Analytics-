import type { MeResponse } from "../lib/api";
import { Badge, Button, Card, MetricTile, SectionTitle } from "../design/ui";

const NOT_CONNECTED = "Подключите YouTube";

export function Overview({ me, onOpenSettings }: { me: MeResponse; onOpenSettings: () => void }) {
  const connected = me.youtube.status === "active";
  const reason = connected ? "Первая синхронизация ещё не выполнена" : NOT_CONNECTED;
  return (
    <div>
      <div className="mt-2 px-1">
        <div className="text-2xl font-bold">
          {me.user.first_name ? `Привет, ${me.user.first_name}` : "Привет"}
        </div>
        <div className="mt-1 text-sm text-muted">Сводка канала за последние 28 дней</div>
      </div>

      {!connected && (
        <Card className="mt-5">
          <div className="flex items-center justify-between">
            <div className="font-semibold">YouTube не подключён</div>
            <Badge tone="warn">Нужно действие</Badge>
          </div>
          <p className="mt-2 text-sm text-muted">
            Аналитика появится после подключения канала через Google. Подключение будет доступно на следующем
            этапе разработки.
          </p>
          <div className="mt-4">
            <Button variant="ghost" onClick={onOpenSettings}>Статус системы</Button>
          </div>
        </Card>
      )}

      <SectionTitle>Ключевые показатели</SectionTitle>
      <div className="grid grid-cols-2 gap-3">
        <MetricTile label="Просмотры" unavailableReason={reason} />
        <MetricTile label="Время просмотра, ч" unavailableReason={reason} />
        <MetricTile label="Подписчики" unavailableReason={reason} />
        <MetricTile label="Ср. длительность" unavailableReason={reason} />
      </div>

      <SectionTitle>Охват</SectionTitle>
      <div className="grid grid-cols-2 gap-3">
        <MetricTile label="Показы значков" unavailableReason="Доступность через API проверим после подключения" />
        <MetricTile label="CTR значков" unavailableReason="Доступность через API проверим после подключения" />
      </div>
    </div>
  );
}
