import { useEffect, useState } from "react";
import { ApiError, apiGet, type MeResponse, type VideoRow } from "../lib/api";
import { compact, signed } from "../lib/format";
import { Card, Pills, Spinner } from "../design/ui";
import { openVideo } from "../design/NowPlaying";
import { haptic } from "../lib/telegram";

const TYPE: Record<string, string> = { short: "Shorts", video: "Видео", live: "Эфир", premiere: "Премьера" };

type Sort = "new" | "views" | "day";
const SORTS = [["new", "Новые"], ["views", "Популярные"], ["day", "За сутки"]] as const;

export function Content({ me }: { me: MeResponse }) {
  const [rows, setRows] = useState<VideoRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>("new");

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
  const sorted = sort === "new" ? live
    : [...live].sort((a, b) => sort === "views" ? (b.view_count ?? -1) - (a.view_count ?? -1) : (b.views_24h ?? -1) - (a.views_24h ?? -1));
  return (
    <div>
      <div className="mt-3 px-1 text-[28px] font-extrabold tracking-tight">Видео</div>
      <div className="mb-3 mt-1 px-1 text-sm text-muted">{live.length} публикаций</div>
      {live.length === 0 && <Card><p className="text-sm text-muted">Видео пока не найдено.</p></Card>}
      <Pills items={SORTS} value={sort} onChange={setSort} className="mb-2" />
      <div>
        {sorted.map((v, i) => (
          <button key={v.video_id} className="flex w-full items-center gap-3 py-2 text-left active:opacity-70"
            onClick={() => { haptic("tap"); openVideo(v.video_id); }}>
            <div className="tabular w-5 shrink-0 text-center text-[15px] font-bold text-muted">{i + 1}</div>
            {v.thumb
              ? <img src={v.thumb} alt="" className="h-[52px] w-[52px] shrink-0 rounded-[10px] object-cover" />
              : <div className="kairo-gradient h-[52px] w-[52px] shrink-0 rounded-[10px]" />}
            <div className="min-w-0 flex-1">
              <div className="line-clamp-2 text-[15px] font-semibold leading-snug">{v.title}</div>
              <div className="tabular mt-0.5 flex items-center gap-1.5 truncate text-[12.5px] text-muted">
                {TYPE[v.content_type] && <span>{TYPE[v.content_type]} ·</span>}
                <span>{compact(v.view_count) ?? "—"} просмотров</span>
                {v.views_24h !== null && v.views_24h > 0 && <span className="font-semibold text-good">{signed(v.views_24h)}</span>}
              </div>
            </div>
            <span className="shrink-0 text-muted">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
            </span>
          </button>
        ))}
      </div>
      <p className="mt-3 px-1 text-[11px] text-muted">
        Счётчики — YouTube Data API, свежие видео обновляются каждые 10 минут. «—» значит, что истории снимков пока мало.
        Тип Shorts/видео YouTube API для вашего канала пока не отдаёт, поэтому метка показывается только когда известна точно.
      </p>
    </div>
  );
}
