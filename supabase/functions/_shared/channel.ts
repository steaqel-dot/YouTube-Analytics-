// Channel metadata + point-in-time snapshot from YouTube Data API v3 (channels.list, 1 quota unit).
import { db } from "./db.ts";
import { youtubeData } from "./google.ts";

interface ChannelsList {
  items?: Array<{
    id: string;
    snippet: {
      title: string;
      description?: string;
      customUrl?: string;
      publishedAt?: string;
      country?: string;
      defaultLanguage?: string;
      thumbnails?: unknown;
    };
    contentDetails?: { relatedPlaylists?: { uploads?: string } };
    statistics?: {
      viewCount?: string;
      subscriberCount?: string;
      hiddenSubscriberCount?: boolean;
      videoCount?: string;
    };
  }>;
}

export type YtChannel = NonNullable<ChannelsList["items"]>[number];

export async function fetchMyChannels(accessToken?: string): Promise<YtChannel[]> {
  const r = await youtubeData<ChannelsList>("channels", {
    part: "snippet,contentDetails,statistics",
    mine: "true",
    maxResults: "50",
  }, 1, accessToken);
  return r.items ?? [];
}

/** Upserts channel metadata and writes one snapshot row. Returns channel id. */
export async function syncChannel(connectionId: string | null, ch: YtChannel) {
  const sql = db();
  const s = ch.snippet;
  await sql`
    insert into kairo.channels (channel_id, connection_id, title, handle, custom_url, description, published_at,
                                country, default_language, uploads_playlist_id, thumbnails, raw, updated_at)
    values (${ch.id}, ${connectionId}, ${s.title}, ${s.customUrl ?? null}, ${s.customUrl ?? null},
            ${s.description ?? null}, ${s.publishedAt ?? null}, ${s.country ?? null}, ${s.defaultLanguage ?? null},
            ${ch.contentDetails?.relatedPlaylists?.uploads ?? null}, ${sql.json((s.thumbnails ?? null) as never)},
            ${sql.json(ch as never)}, now())
    on conflict (channel_id) do update set
      connection_id = coalesce(excluded.connection_id, kairo.channels.connection_id),
      title = excluded.title, handle = excluded.handle, custom_url = excluded.custom_url,
      description = excluded.description, published_at = excluded.published_at, country = excluded.country,
      default_language = excluded.default_language, uploads_playlist_id = excluded.uploads_playlist_id,
      thumbnails = excluded.thumbnails, raw = excluded.raw, updated_at = now()`;
  const st = ch.statistics ?? {};
  await sql`
    insert into kairo.channel_snapshots (channel_id, captured_at, subscriber_count, view_count, video_count,
                                         hidden_subscriber_count)
    values (${ch.id}, now(), ${st.hiddenSubscriberCount ? null : st.subscriberCount ?? null}, ${st.viewCount ?? null},
            ${st.videoCount ?? null}, ${st.hiddenSubscriberCount ?? null})
    on conflict do nothing`;
  return ch.id;
}
