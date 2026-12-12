import type { MeResponse } from "../lib/api";
import { Card, SectionTitle } from "../design/ui";

const SECTIONS = ["География", "Возраст и пол", "Устройства", "Источники трафика", "Подписчики и не подписчики"];

export function Audience({ me }: { me: MeResponse }) {
  const note = me.youtube.status === "active" ? "Ожидает синхронизации" : "Нужно подключить YouTube";
  return (
    <div>
      <SectionTitle>Аудитория</SectionTitle>
      <div className="flex flex-col gap-3">
        {SECTIONS.map((s) => (
          <Card key={s}>
            <div className="flex items-center justify-between">
              <span className="font-medium">{s}</span>
              <span className="text-xs text-muted">{note}</span>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
