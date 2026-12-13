import { useEffect, useState } from "react";
import { apiGet, type VideoRow } from "../lib/api";
import { compact, signed } from "../lib/format";
import { haptic } from "../lib/telegram";
import { Icon } from "./icons";

/** Ask the app to open a video's details on the "Видео" tab (used by the mini player and shelves). */
export function openVideo(id: string) {
  window.dispatchEvent(new CustomEvent<string>("kairo:open-video", { detail: id }));
}

/**
 * Music-app style mini player docked above the tab bar: shows the video that gained the most
 * views in the last 24 h. The thin line is its share of all 24 h views across the channel.
 */
export function NowPlaying({ enabled }: { enabled: boolean }) {
  const [rows, setRows] = useState<VideoRow[] | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const ac = new AbortController();
    const load = () => apiGet<{ videos: VideoRow[] }>("/videos", { signal: ac.signal }).then((r) => setRows(r.videos)).catch(() => {});
    void load();
    const id = window.setInterval(load, 5 * 60_000);
    return () => { ac.abort(); window.clearInterval(id); };
  }, [enabled]);

  const live = (rows ?? []).filter((v) => !v.removed_at);
  const top = live.reduce<VideoRow | null>((b, v) => ((v.views_24h ?? -1) > (b?.views_24h ?? -1) ? v : b), null);
  if (!top || !top.views_24h || top.views_24h <= 0) return null;
  const total = live.reduce((s, v) => s + Math.max(0, v.views_24h ?? 0), 0);
  const share = total > 0 ? top.views_24h / total : 0;

  return (
    <button onClick={() => { haptic("tap"); openVideo(top.video_id); }}
      className="kairo-rise relative mx-2 mb-1 flex w-[calc(100%-1rem)] items-center gap-3 overflow-hidden rounded-[14px] bg-[#1c1c1e] p-2 pr-3 text-left active:scale-[0.99]">
      {top.thumb
        ? <img src={top.thumb} alt="" className="h-10 w-10 shrink-0 rounded-[8px] object-cover" />
        : <div className="kairo-gradient h-10 w-10 shrink-0 rounded-[8px]" />}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] font-semibold">{top.title}</div>
        <div className="tabular truncate text-[11.5px] text-muted">
          Лидер суток · {signed(top.views_24h)} за 24 ч · {compact(top.view_count)}
        </div>
      </div>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-black">
        <Icon name="play" size={15} fill />
      </span>
      <span className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-white/10">
        <span className="kairo-gradient block h-full rounded-full" style={{ width: `${Math.max(4, Math.round(share * 100))}%` }} />
      </span>
    </button>
  );
}
