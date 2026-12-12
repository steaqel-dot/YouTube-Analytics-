import { useEffect, useState } from "react";
import { ApiError, apiGet, type MeResponse, type VideoRow } from "../lib/api";
import { compact, dateTime, duration, num, signed } from "../lib/format";
import { Badge, Card, SectionTitle, Spinner } from "../design/ui";
import { VideoDetail } from "./VideoDetail";
import { haptic } from "../lib/telegram";

const TYPE: Record<string, string> = { short: "Shorts", video: "Видео", live: "Эфир", premiere: "Премьера" };

export function Content({ me }: { me: MeResponse }) {
  const [rows, setRows] = useState<VideoRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (!me.channel) return;
    const ac = new AbortController();
    apiGet<{ videos: VideoRow[] }>("/videos", { signal: ac.signal })
      .then((r) => setRows(r.videos))
      .catch((e) => { if (!ac.signal.aborted) setErr(e instanceof ApiError ? e.message : "Ошибка загрузки"); });
    return () => ac.abort();
  }, [me.channel]);

  if (!me.channel) {
    return (
      <Card className="mt-5">
        <div className="font-semibold">Список публикаций пуст</div>
        <p className="mt-2 text-sm text-muted">Видео появятся после подключения YouTube и первой синхронизации.</p>
      </Card>
    );
  }
  if (err) return <Card className="mt-5"><p className="text-sm text-bad">{err}</p></Card>;
  if (!rows) return <div className="mt-10 flex justify-center"><Spinner /></div>;

  const live = rows.filter((v) => !v.removed_at);
  return (
    <div>
      <SectionTitle hint={`${live.length} шт.`}>Публикации</SectionTitle>
      {live.length === 0 && <Card><p className="text-sm text-muted">Видео пока не найдено.</p></Card>}
      <div className="space-y-3">
        {live.map((v) => (
          <Card key={v.video_id} className="p-3">
            <button className="block w-full text-left" onClick={() => { haptic("tap"); setOpen(open === v.video_id ? null : v.video_id); }}>
            <div className="flex gap-3">
              {v.thumb && <img src={v.thumb} alt="" className="h-16 w-28 shrink-0 rounded-lg object-cover" />}
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 text-sm font-medium leading-snug">{v.title}</div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                  {TYPE[v.content_type] && <Badge>{TYPE[v.content_type]}</Badge>}
                  {v.privacy_status && v.privacy_status !== "public" && <Badge tone="warn">{v.privacy_status}</Badge>}
                  {v.published_at && <span>{dateTime(v.published_at, me.settings.timezone)}</span>}
                  {v.duration_seconds !== null && <span>· {duration(v.duration_seconds)}</span>}
                </div>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-4 gap-2 border-t border-line pt-2 text-center">
              <Stat label="Просмотры" value={num(v.view_count)} />
              <Stat label="За час" value={signed(v.views_1h)} />
              <Stat label="За 24 ч" value={signed(v.views_24h)} />
              <Stat label="Лайки" value={compact(v.like_count)} />
            </div>
            <div className="mt-2 text-center text-[11px] text-muted">{open === v.video_id ? "Скрыть детали ▲" : "Подробнее ▼"}</div>
            </button>
            {open === v.video_id && <VideoDetail videoId={v.video_id} tz={me.settings.timezone} />}
          </Card>
        ))}
      </div>
      <p className="mt-3 px-1 text-[11px] text-muted">
        Счётчики — YouTube Data API, свежие видео обновляются каждые 10 минут. «—» значит, что истории снимков пока мало.
        Тип Shorts/видео YouTube API для вашего канала пока не отдаёт, поэтому метка показывается только когда известна точно.
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <div className="text-[10px] text-muted">{label}</div>
      <div className="tabular text-sm font-semibold">{value ?? <span className="text-line">—</span>}</div>
    </div>
  );
}
