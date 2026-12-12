import type { MeResponse } from "../lib/api";
import { Card, SectionTitle } from "../design/ui";

export function Content({ me }: { me: MeResponse }) {
  return (
    <div>
      <SectionTitle>Видео, Shorts, эфиры</SectionTitle>
      <Card>
        <div className="font-semibold">Список публикаций пуст</div>
        <p className="mt-2 text-sm text-muted">
          {me.youtube.status === "active"
            ? "Видео появятся после первой синхронизации."
            : "Видео появятся после подключения YouTube и первой синхронизации."}
        </p>
      </Card>
    </div>
  );
}
