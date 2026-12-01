// YouTube Data API v3 (public data only — no sign-in needed, just an API key).
// Quota: channels/playlistItems/videos list calls cost 1 unit each; the free daily quota is 10,000.
import { all, get, run, transaction } from "./db";
import { getApiKey } from "./secrets";
import type { Channel, ChannelDetail, ChannelSnapshot, Video } from "../shared/types";

const API = "https://www.googleapis.com/youtube/v3";
const MAX_VIDEOS = 200;

class YtError extends Error { reason = ""; }

async function call(endpoint: string, params: Record<string, string>): Promise<any> {
  const key = getApiKey();
  if (!key) throw new YtError("Спершу додай ключ YouTube API у Налаштуваннях.");
  const qs = new URLSearchParams({ ...params, key }).toString();
  const res = await fetch(`${API}/${endpoint}?${qs}`);
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = body?.error?.errors?.[0]?.reason || body?.error?.status || res.status;
    if (reason === "quotaExceeded") throw new YtError("Денна квота YouTube API вичерпана. Спробуй завтра.");
    if (reason === "keyInvalid" || res.status === 400 && String(body?.error?.message || "").includes("API key"))
      throw new YtError("Ключ YouTube API недійсний. Перевір його в Налаштуваннях.");
    const e = new YtError(`YouTube API: ${String(body?.error?.message || reason).replace(/<[^>]+>/g, "")}`);
    e.reason = String(reason);
    throw e;
  }
  return body;
}

/** Accepts almost any YouTube link (or a bare @handle / channel id) and returns a lookup query. */
export function parseLink(input: string): { kind: "id" | "handle" | "username" | "video" | "custom"; value: string } | null {
  const s = input.trim();
  if (!s) return null;
  if (/^UC[\w-]{22}$/.test(s)) return { kind: "id", value: s };
  if (/^@[\w.\-]+$/.test(s)) return { kind: "handle", value: s };
  let url: URL;
  try { url = new URL(s.startsWith("http") ? s : "https://" + s); } catch { return null; }
  const host = url.hostname.replace(/^www\.|^m\./, "");
  if (host === "youtu.be") return { kind: "video", value: url.pathname.slice(1) };
  if (!host.endsWith("youtube.com")) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (url.searchParams.get("v")) return { kind: "video", value: url.searchParams.get("v")! };
  if (parts[0] === "shorts" && parts[1]) return { kind: "video", value: parts[1] };
  if (parts[0]?.startsWith("@")) return { kind: "handle", value: decodeURIComponent(parts[0]) };
  if (parts[0] === "channel" && parts[1]) return { kind: "id", value: parts[1] };
  if (parts[0] === "user" && parts[1]) return { kind: "username", value: parts[1] };
  if (parts[0] === "c" && parts[1]) return { kind: "custom", value: parts[1] };
  return null;
}

async function resolveChannelId(link: string): Promise<string> {
  const q = parseLink(link);
  if (!q) throw new YtError("Не впізнав посилання. Встав посилання на канал, @нікнейм або відео.");
  if (q.kind === "id") return q.value;
  if (q.kind === "video") {
    const r = await call("videos", { part: "snippet", id: q.value });
    const id = r.items?.[0]?.snippet?.channelId;
    if (!id) throw new YtError("Відео не знайдено.");
    return id;
  }
  if (q.kind === "handle" || q.kind === "custom") {
    const handle = q.value.startsWith("@") ? q.value : "@" + q.value;
    const r = await call("channels", { part: "id", forHandle: handle });
    if (r.items?.[0]?.id) return r.items[0].id;
    if (q.kind === "handle") throw new YtError("Канал з таким @нікнеймом не знайдено.");
  }
  const r = await call("channels", { part: "id", forUsername: q.value });
  if (r.items?.[0]?.id) return r.items[0].id;
  throw new YtError("Канал не знайдено.");
}

function parseDuration(iso: string): number {
  const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || "");
  if (!m) return 0;
  return (+(m[1] || 0)) * 86400 + (+(m[2] || 0)) * 3600 + (+(m[3] || 0)) * 60 + (+(m[4] || 0));
}

function bestThumb(t: any): string {
  return t?.high?.url || t?.medium?.url || t?.default?.url || "";
}

/** Fetches the channel and its latest videos, stores them and a history snapshot. */
export async function syncChannel(channelId: string, opts: { own?: boolean } = {}): Promise<void> {
  const r = await call("channels", { part: "snippet,statistics,contentDetails", id: channelId });
  const c = r.items?.[0];
  if (!c) throw new YtError("Канал не знайдено або він прихований.");
  const now = Date.now();
  const stats = c.statistics || {};
  const uploads = c.contentDetails?.relatedPlaylists?.uploads || "";

  // latest uploads
  const ids: string[] = [];
  let pageToken = "";
  while (uploads && ids.length < MAX_VIDEOS) {
    let p: any;
    try {
      p = await call("playlistItems", { part: "contentDetails", playlistId: uploads, maxResults: "50", ...(pageToken ? { pageToken } : {}) });
    } catch (e: any) {
      // a channel with no public videos has no readable uploads playlist: just no videos
      if (e instanceof YtError && (e.reason === "playlistNotFound" || e.reason === "404" || /playlist/i.test(e.message))) break;
      throw e;
    }
    for (const it of p.items || []) ids.push(it.contentDetails.videoId);
    pageToken = p.nextPageToken || "";
    if (!pageToken) break;
  }
  const videos: any[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const v = await call("videos", { part: "snippet,statistics,contentDetails", id: ids.slice(i, i + 50).join(",") });
    videos.push(...(v.items || []));
  }

  transaction(() => {
    const exists = get("SELECT id FROM channels WHERE id = ?", [channelId]);
    const handle = c.snippet?.customUrl || "";
    const url = handle ? `https://www.youtube.com/${handle.startsWith("@") ? handle : "@" + handle}` : `https://www.youtube.com/channel/${channelId}`;
    if (exists) {
      run(`UPDATE channels SET title=?, handle=?, thumbnail=?, url=?, subscribers=?, views=?, video_count=?, hidden_subs=?,
           uploads_playlist=?, last_sync=? WHERE id=?`,
        [c.snippet.title, handle, bestThumb(c.snippet.thumbnails), url, +(stats.subscriberCount || 0), +(stats.viewCount || 0),
          +(stats.videoCount || 0), stats.hiddenSubscriberCount ? 1 : 0, uploads, now, channelId]);
    } else {
      run(`INSERT INTO channels (id, title, handle, thumbnail, url, subscribers, views, video_count, hidden_subs,
           uploads_playlist, added_at, last_sync, own) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [channelId, c.snippet.title, handle, bestThumb(c.snippet.thumbnails), url, +(stats.subscriberCount || 0),
          +(stats.viewCount || 0), +(stats.videoCount || 0), stats.hiddenSubscriberCount ? 1 : 0, uploads, now, now, opts.own ? 1 : 0]);
    }
    run("INSERT INTO channel_snapshots VALUES (?,?,?,?,?)",
      [channelId, now, +(stats.subscriberCount || 0), +(stats.viewCount || 0), +(stats.videoCount || 0)]);

    for (const v of videos) {
      const s = v.statistics || {};
      run(`INSERT INTO videos (id, channel_id, title, published_at, duration_sec, thumbnail, views, likes, comments, last_sync)
           VALUES (?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET title=excluded.title, thumbnail=excluded.thumbnail, views=excluded.views,
             likes=excluded.likes, comments=excluded.comments, duration_sec=excluded.duration_sec, last_sync=excluded.last_sync`,
        [v.id, channelId, v.snippet.title, Date.parse(v.snippet.publishedAt), parseDuration(v.contentDetails?.duration),
          bestThumb(v.snippet.thumbnails), +(s.viewCount || 0), +(s.likeCount || 0), +(s.commentCount || 0), now]);
      run("INSERT INTO video_snapshots VALUES (?,?,?,?,?)", [v.id, now, +(s.viewCount || 0), +(s.likeCount || 0), +(s.commentCount || 0)]);
    }
  });
}

export async function addChannel(link: string): Promise<Channel> {
  const id = await resolveChannelId(link);
  await syncChannel(id);
  return listChannels().find((c) => c.id === id)!;
}

export function removeChannel(id: string): void {
  transaction(() => {
    run("DELETE FROM video_snapshots WHERE video_id IN (SELECT id FROM videos WHERE channel_id = ?)", [id]);
    run("DELETE FROM videos WHERE channel_id = ?", [id]);
    run("DELETE FROM channel_snapshots WHERE channel_id = ?", [id]);
    run("DELETE FROM channels WHERE id = ?", [id]);
  });
}

function deltaSince(channelId: string, field: "subscribers" | "views", ms: number, current: number): number | null {
  const row = get<{ v: number; ts: number }>(
    `SELECT ${field} AS v, ts FROM channel_snapshots WHERE channel_id = ? AND ts <= ? ORDER BY ts DESC LIMIT 1`,
    [channelId, Date.now() - ms * 0.8]);
  return row ? current - row.v : null;
}

export function listChannels(): Channel[] {
  return all<any>("SELECT * FROM channels ORDER BY own DESC, added_at ASC").map((r) => ({
    id: r.id, title: r.title, handle: r.handle, thumbnail: r.thumbnail, url: r.url,
    subscribers: r.subscribers, views: r.views, videoCount: r.video_count, hiddenSubscribers: !!r.hidden_subs,
    addedAt: r.added_at, lastSync: r.last_sync, own: !!r.own,
    subs24h: deltaSince(r.id, "subscribers", 86400e3, r.subscribers),
    views24h: deltaSince(r.id, "views", 86400e3, r.views),
    views7d: deltaSince(r.id, "views", 7 * 86400e3, r.views),
  }));
}

export function setOwn(id: string, own: boolean): void {
  run("UPDATE channels SET own = ? WHERE id = ?", [own ? 1 : 0, id]);
}

export function channelDetail(id: string): ChannelDetail | null {
  const channel = listChannels().find((c) => c.id === id);
  if (!channel) return null;
  const rows = all<any>("SELECT * FROM videos WHERE channel_id = ? ORDER BY published_at DESC", [id]);
  const now = Date.now();
  const sorted = rows.map((r) => r.views).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const videos: Video[] = rows.map((r) => {
    const snaps = all<{ ts: number; views: number }>(
      "SELECT ts, views FROM video_snapshots WHERE video_id = ? ORDER BY ts DESC LIMIT 2", [r.id]);
    let vph: number;
    if (snaps.length === 2 && snaps[0].ts - snaps[1].ts > 30 * 60e3)
      vph = (snaps[0].views - snaps[1].views) / ((snaps[0].ts - snaps[1].ts) / 3600e3);
    else
      vph = r.views / Math.max(1, (now - r.published_at) / 3600e3);
    return {
      id: r.id, channelId: r.channel_id, title: r.title, publishedAt: r.published_at, durationSec: r.duration_sec,
      thumbnail: r.thumbnail, views: r.views, likes: r.likes, comments: r.comments,
      isShort: r.duration_sec > 0 && r.duration_sec <= 180, vph: Math.max(0, vph),
      outlier: median > 0 ? r.views / median : 0,
    };
  });
  const history = all<any>(
    "SELECT ts, subscribers, views, video_count FROM channel_snapshots WHERE channel_id = ? ORDER BY ts ASC", [id])
    .map((r): ChannelSnapshot => ({ ts: r.ts, subscribers: r.subscribers, views: r.views, videoCount: r.video_count }));
  return { channel, videos, history };
}

export function errorMessage(e: unknown): string {
  if (e instanceof YtError) return e.message;
  if (e instanceof Error && /fetch failed|ENOTFOUND|ECONN/.test(e.message)) return "Немає з'єднання з інтернетом.";
  return e instanceof Error ? e.message : String(e);
}
