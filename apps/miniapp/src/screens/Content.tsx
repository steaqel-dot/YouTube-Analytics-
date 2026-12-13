import { useEffect, useState } from "react";
import { ApiError, apiGet, type MeResponse, type VideoRow } from "../lib/api";
import { compact, dateTime, duration, num, signed } from "../lib/format";
import { Badge, Card, SectionTitle, Spinner } from "../design/ui";
import { VideoDetail } from "./VideoDetail";
import { haptic } from "../lib/telegram";
import { Icon } from "../design/icons";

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
  // "Video of the week": most views in the last 24 h among what we already have; display only.
  const hero = live.reduce<VideoRow | null>((b, v) => ((v.views_24h ?? -1) > (b?.views_24h ?? -1) ? v : b), null);
  const toggle = (id: string) => { haptic("tap"); setOpen(open === id ? null : id); };
  return (
    <div>
      <div className="mt-3 px-1 text-[28px] font-extrabold tracking-tight">Видео</div>
      {hero && hero.views_24h !== null && hero.views_24h > 0 && (
        <button onClick={() => toggle(hero.video_id)}
          className="relative mt-3 block w-full overflow-hidden rounded-[24px] p-5 text-left"
          style={{ background: "linear-gradient(135deg,#ff5c8a,#8b5cf6 55%,#3b82f6)" }}>
          {hero.thumb && <img src={hero.thumb} alt="" className="absolute inset-0 h-full w-full object-cover opacity-25 mix-blend-overlay" />}
          <div className="relative">
            <div className="text-[11px] font-bold tracking-[0.2em] text-white/80">ЛИДЕР СУТОК</div>
            <div className="mt-2 line-clamp-2 pr-14 text-[20px] font-extrabold leading-tight">{hero.title}</div>
            <div className="tabular mt-3 text-sm font-semibold text-white/90">
              {signed(hero.views_24h)} за 24 ч · {num(hero.view_count)} всего
            </div>
          </div>
          <span className="absolute bottom-5 right-5 flex h-12 w-12 items-center justify-center rounded-full bg-white text-black">
            <Icon name="play" size={20} fill />
          </span>
        </button>
      )}
      <SectionTitle hint={`${live.length} шт.`}>Все публикации</SectionTitle>
      {live.length === 0 && <Card><p className="text-sm text-muted">Видео пока не найдено.</p></Card>}
      <div className="space-y-2">
        {live.map((v, i) => (
          <Card key={v.video_id} className="p-3">
            <button className="block w-full text-left" onClick={() => toggle(v.video_id)}>
            <div className="flex items-center gap-3">
              <div className="tabular w-6 shrink-0 text-center text-[17px] font-extrabold text-muted">{i + 1}</div>
              {v.thumb
                ? <img src={v.thumb} alt="" className="h-14 w-14 shrink-0 rounded-[14px] object-cover" />
                : <div className="h-14 w-14 shrink-0 rounded-[14px] kairo-gradient" />}
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 text-[14px] font-semibold leading-snug">{v.title}</div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                  {TYPE[v.content_type] && <Badge>{TYPE[v.content_type]}</Badge>}
                  {v.privacy_status && v.privacy_status !== "public" && <Badge tone="warn">{v.privacy_status}</Badge>}
                  {v.published_at && <span>{dateTime(v.published_at, me.settings.timezone)}</span>}
                  {v.duration_seconds !== null && <span>· {duration(v.duration_seconds)}</span>}
                </div>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-4 gap-2 rounded-[14px] bg-surface-2/60 py-2 text-center">
              <Stat label="Просмотры" value={num(v.view_count)} />
              <Stat label="За час" value={signed(v.views_1h)} />
              <Stat label="За 24 ч" value={signed(v.views_24h)} />
              <Stat label="Лайки" value={compact(v.like_count)} />
            </div>
            <div className="mt-2 text-center text-[11px] font-semibold text-muted">{open === v.video_id ? "Скрыть детали ▲" : "Подробнее ▼"}</div>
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
      <div className="text-[10px] font-medium text-muted">{label}</div>
      <div className="tabular text-sm font-bold">{value ?? <span className="text-muted/40">—</span>}</div>
    </div>
  );
}
