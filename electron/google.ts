// Google sign-in (OAuth 2.0 for desktop apps: loopback redirect + PKCE), YouTube Analytics reports
// and resumable video uploads. Each signed-in YouTube channel is one "account" (brand accounts too).
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { shell } from "electron";
import { all, get, getSetting, run, setSetting } from "./db";
import { decrypt, encrypt } from "./secrets";
import type { AnalyticsOverview, AnalyticsRange, GoogleAccount, GoogleConfig, Report, TopVideo, UploadParams, VideoAnalytics } from "../shared/types";

const AUTH_URL = process.env.CS_GOOGLE_AUTH || "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = process.env.CS_GOOGLE_TOKEN || "https://oauth2.googleapis.com/token";
const API = process.env.CS_GOOGLE_API || "https://www.googleapis.com";
const ANALYTICS = process.env.CS_GOOGLE_ANALYTICS || "https://youtubeanalytics.googleapis.com/v2/reports";

export const SCOPES = [
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
  "https://www.googleapis.com/auth/yt-analytics-monetary.readonly",
];

// ------------------------------------------------------------------ client config

export function getConfig(): GoogleConfig {
  return { clientId: getSetting("googleClientId") || "", hasSecret: !!getSetting("googleClientSecret") };
}

export function setConfig(clientId: string, clientSecret: string | null): GoogleConfig {
  setSetting("googleClientId", clientId.trim());
  if (clientSecret !== null) setSetting("googleClientSecret", clientSecret.trim() ? encrypt(clientSecret.trim()) : "");
  return getConfig();
}

function client(): { id: string; secret: string } {
  const id = getSetting("googleClientId") || "";
  const secret = decrypt(getSetting("googleClientSecret"));
  if (!id) throw new Error("Спочатку вкажи OAuth Client ID і Client Secret у Налаштуваннях → Google.");
  return { id, secret };
}

const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// ------------------------------------------------------------------ accounts & tokens

function toAccount(r: any): GoogleAccount {
  return { channelId: r.channel_id, title: r.title, thumbnail: r.thumbnail || "", scopes: (r.scopes || "").split(" ").filter(Boolean), addedAt: r.added_at, error: r.error || "" };
}

export function listAccounts(): GoogleAccount[] {
  return all<any>("SELECT * FROM google_accounts ORDER BY added_at").map(toAccount);
}

export function removeAccount(channelId: string): void {
  const r = get<any>("SELECT token FROM google_accounts WHERE channel_id = ?", [channelId]);
  const refresh = r ? decrypt(r.token) : "";
  run("DELETE FROM google_accounts WHERE channel_id = ?", [channelId]);
  tokens.delete(channelId);
  // best effort: also revoke the grant at Google
  if (refresh && !process.env.CS_GOOGLE_API) void fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refresh)}`, { method: "POST" }).catch(() => undefined);
}

const tokens = new Map<string, { access: string; expires: number }>();

async function tokenRequest(body: Record<string, string>): Promise<any> {
  const res = await fetch(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e: any = new Error(j.error_description || j.error || `Google: ${res.status}`);
    e.code = j.error;
    throw e;
  }
  return j;
}

export async function accessToken(channelId: string): Promise<string> {
  const t = tokens.get(channelId);
  if (t && t.expires > Date.now() + 60e3) return t.access;
  const r = get<any>("SELECT token FROM google_accounts WHERE channel_id = ?", [channelId]);
  if (!r) throw new Error("Канал не підключений до Google. Увійди в Налаштуваннях → Google.");
  const refresh = decrypt(r.token);
  if (!refresh) throw new Error("Вхід Google не читається на цьому компʼютері — увійди ще раз.");
  const c = client();
  try {
    const j = await tokenRequest({ client_id: c.id, client_secret: c.secret, refresh_token: refresh, grant_type: "refresh_token" });
    tokens.set(channelId, { access: j.access_token, expires: Date.now() + (Number(j.expires_in) || 3600) * 1000 });
    if (j.refresh_token) run("UPDATE google_accounts SET token = ? WHERE channel_id = ?", [encrypt(j.refresh_token), channelId]);
    run("UPDATE google_accounts SET error = '' WHERE channel_id = ?", [channelId]);
    return j.access_token;
  } catch (e: any) {
    if (e.code === "invalid_grant") {
      const msg = "Вхід Google застарів або відкликаний — увійди ще раз. (Поки застосунок Google у режимі «Testing», Google скидає вхід кожні 7 днів.)";
      run("UPDATE google_accounts SET error = ? WHERE channel_id = ?", [msg, channelId]);
      throw new Error(msg);
    }
    throw e;
  }
}

async function gfetch(channelId: string, url: string, init: RequestInit = {}): Promise<Response> {
  const token = await accessToken(channelId);
  const headers = new Headers(init.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  return fetch(url, { ...init, headers });
}

function googleError(j: any, status: number): Error {
  const reason = j?.error?.errors?.[0]?.reason || j?.error?.status || "";
  const msg = j?.error?.message || `HTTP ${status}`;
  const map: Record<string, string> = {
    quotaExceeded: "Вичерпано денну квоту YouTube API. Вона оновиться опівночі за тихоокеанським часом (10:00 за Києвом).",
    uploadLimitExceeded: "YouTube тимчасово обмежив кількість завантажень для цього каналу.",
    forbidden: "Немає доступу (перевір, що увійшов потрібним каналом).",
    insufficientPermissions: "Бракує дозволів — увійди в Google ще раз і постав усі галочки.",
    ACCESS_TOKEN_SCOPE_INSUFFICIENT: "Бракує дозволів — увійди в Google ще раз і постав усі галочки.",
  };
  const e: any = new Error(map[reason] || msg);
  e.reason = reason;
  e.status = status;
  return e;
}

async function gjson(channelId: string, url: string, init: RequestInit = {}): Promise<any> {
  const res = await gfetch(channelId, url, init);
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok) throw googleError(j, res.status);
  return j;
}

/** Opens the browser for Google sign-in; resolves with the channel that was connected. */
export async function signIn(): Promise<GoogleAccount> {
  const c = client();
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));

  const { code, redirect } = await new Promise<{ code: string; redirect: string }>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url || "/", "http://127.0.0.1");
      if (u.pathname !== "/") { res.writeHead(404); res.end(); return; }
      const err = u.searchParams.get("error");
      const ok = !err && u.searchParams.get("state") === state && u.searchParams.get("code");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>Creator Studio</title><body style="font-family:system-ui;background:#0f1115;color:#eee;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h2>${ok ? "Готово ✓" : "Не вдалося увійти"}</h2><p>${ok ? "Можна закрити цю вкладку й повернутися в Creator Studio." : (err || "Спробуй ще раз з програми.")}</p></div>`);
      clearTimeout(timer);
      server.close();
      if (ok) resolve({ code: u.searchParams.get("code")!, redirect });
      else reject(new Error(err === "access_denied" ? "Вхід скасовано." : "Не вдалося увійти: " + (err || "невідома помилка")));
    });
    let redirect = "";
    const timer = setTimeout(() => { server.close(); reject(new Error("Минуло 5 хвилин, а вхід так і не завершився.")); }, 5 * 60e3);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as any).port;
      redirect = `http://127.0.0.1:${port}`;
      const url = `${AUTH_URL}?` + new URLSearchParams({
        client_id: c.id, redirect_uri: redirect, response_type: "code", scope: SCOPES.join(" "),
        code_challenge: challenge, code_challenge_method: "S256", state, access_type: "offline",
        prompt: "consent select_account", include_granted_scopes: "true",
      }).toString();
      if (process.env.CS_GOOGLE_AUTO) void fetch(`${redirect}/?code=test-code&state=${state}`).catch(() => undefined); // tests
      else void shell.openExternal(url);
    });
  });

  const t = await tokenRequest({ client_id: c.id, client_secret: c.secret, code, code_verifier: verifier, redirect_uri: redirect, grant_type: "authorization_code" });
  if (!t.refresh_token) throw new Error("Google не видав постійний доступ (refresh token). Прибери Creator Studio в myaccount.google.com/permissions і увійди ще раз.");
  const r = await fetch(`${API}/youtube/v3/channels?part=snippet&mine=true`, { headers: { Authorization: `Bearer ${t.access_token}` } });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw googleError(j, r.status);
  const ch = j.items?.[0];
  if (!ch) throw new Error("У цього Google-акаунта немає YouTube-каналу. Вибери при вході потрібний канал (бренд-акаунт).");
  const exists = get<any>("SELECT channel_id FROM google_accounts WHERE channel_id = ?", [ch.id]);
  const vals = [ch.snippet?.title || ch.id, ch.snippet?.thumbnails?.default?.url || "", encrypt(t.refresh_token), t.scope || SCOPES.join(" ")];
  if (exists) run("UPDATE google_accounts SET title = ?, thumbnail = ?, token = ?, scopes = ?, error = '' WHERE channel_id = ?", [...vals, ch.id]);
  else run("INSERT INTO google_accounts (title, thumbnail, token, scopes, channel_id, added_at, error) VALUES (?,?,?,?,?,?,'')", [...vals, ch.id, Date.now()]);
  tokens.set(ch.id, { access: t.access_token, expires: Date.now() + (Number(t.expires_in) || 3600) * 1000 });
  return toAccount(get<any>("SELECT * FROM google_accounts WHERE channel_id = ?", [ch.id]));
}

// ------------------------------------------------------------------ analytics

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

async function report(channelId: string, p: { start: string; end: string; metrics: string; dimensions?: string; sort?: string; max?: number; filters?: string }): Promise<Report> {
  const q = new URLSearchParams({ ids: "channel==MINE", startDate: p.start, endDate: p.end, metrics: p.metrics });
  if (p.dimensions) q.set("dimensions", p.dimensions);
  if (p.sort) q.set("sort", p.sort);
  if (p.max) q.set("maxResults", String(p.max));
  if (p.filters) q.set("filters", p.filters);
  const j = await gjson(channelId, `${ANALYTICS}?${q}`);
  const cols: string[] = (j.columnHeaders || []).map((c: any) => c.name);
  return { columns: cols, rows: (j.rows || []).map((r: any[]) => Object.fromEntries(cols.map((c, i) => [c, r[i]]))) };
}

async function settle<T>(p: Promise<T>): Promise<{ data: T | null; error: string }> {
  try { return { data: await p, error: "" }; } catch (e: any) { return { data: null, error: String(e?.message || e) }; }
}

const created = new Map<string, string>();

/** The day the channel was created (for "all time"). */
async function channelCreated(channelId: string): Promise<string> {
  if (created.has(channelId)) return created.get(channelId)!;
  const j = await gjson(channelId, `${API}/youtube/v3/channels?part=snippet&mine=true`);
  const d = j.items?.[0]?.snippet?.publishedAt ? isoDay(new Date(j.items[0].snippet.publishedAt)) : "2006-01-01";
  created.set(channelId, d);
  return d;
}

export async function overview(channelId: string, range: AnalyticsRange): Promise<AnalyticsOverview> {
  const today = isoDay(new Date());
  let startStr: string, endStr: string;
  if (range.kind === "days") { startStr = isoDay(new Date(Date.now() - range.days * 86400e3)); endStr = today; }
  else if (range.kind === "all") { startStr = await channelCreated(channelId); endStr = today; }
  else {
    startStr = range.start <= range.end ? range.start : range.end;
    endStr = range.start <= range.end ? range.end : range.start;
    if (endStr > today) endStr = today;
  }
  const start = new Date(startStr + "T00:00:00Z");
  const end = new Date(endStr + "T00:00:00Z");
  const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400e3));
  const hasPrevious = range.kind !== "all";
  const prevStart = new Date(start.getTime() - days * 86400e3);
  const base = { start: startStr, end: endStr };
  const core = "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost,likes,comments,shares";
  const [totals, prev, daily, revenue, revenueDaily, top, traffic, countries, devices, contentType] = await Promise.all([
    settle(report(channelId, { ...base, metrics: core })),
    hasPrevious ? settle(report(channelId, { start: isoDay(prevStart), end: isoDay(new Date(start.getTime() - 86400e3)), metrics: core })) : Promise.resolve({ data: null, error: "" }),
    settle(report(channelId, { ...base, metrics: "views,estimatedMinutesWatched,subscribersGained,subscribersLost", dimensions: "day", sort: "day" })),
    settle(report(channelId, { ...base, metrics: "estimatedRevenue,playbackBasedCpm,monetizedPlaybacks" })),
    settle(report(channelId, { ...base, metrics: "estimatedRevenue", dimensions: "day", sort: "day" })),
    settle(report(channelId, { ...base, metrics: "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,subscribersGained", dimensions: "video", sort: "-views", max: 25 })),
    settle(report(channelId, { ...base, metrics: "views,estimatedMinutesWatched", dimensions: "insightTrafficSourceType", sort: "-views" })),
    settle(report(channelId, { ...base, metrics: "views,estimatedMinutesWatched", dimensions: "country", sort: "-views", max: 10 })),
    settle(report(channelId, { ...base, metrics: "views", dimensions: "deviceType", sort: "-views" })),
    settle(report(channelId, { ...base, metrics: "views,estimatedMinutesWatched", dimensions: "creatorContentType", sort: "-views" })),
  ]);
  // titles for the top videos
  let videos: Record<string, { title: string; thumbnail: string; publishedAt: number; durationSec: number }> = {};
  const ids = (top.data?.rows || []).map((r) => String(r.video));
  if (ids.length) {
    const v = await settle(gjson(channelId, `${API}/youtube/v3/videos?part=snippet,contentDetails&id=${ids.join(",")}`));
    for (const it of v.data?.items || []) {
      videos[it.id] = {
        title: it.snippet?.title || it.id, thumbnail: it.snippet?.thumbnails?.medium?.url || it.snippet?.thumbnails?.default?.url || "",
        publishedAt: Date.parse(it.snippet?.publishedAt) || 0, durationSec: isoDuration(it.contentDetails?.duration || ""),
      };
    }
  }
  if (totals.error && daily.error) throw new Error(totals.error);
  return {
    channelId, days, hasPrevious, start: base.start, end: base.end, fetchedAt: Date.now(),
    totals: totals.data?.rows[0] || null, previous: prev.data?.rows[0] || null,
    daily: daily.data?.rows || [], revenue: revenue.data?.rows[0] || null, revenueDaily: revenueDaily.data?.rows || [],
    revenueError: revenue.error, top: (top.data?.rows || []).map((r) => ({ ...r, ...(videos[String(r.video)] || {}) })) as TopVideo[],
    traffic: traffic.data?.rows || [], countries: countries.data?.rows || [], devices: devices.data?.rows || [], contentType: contentType.data?.rows || [],
    errors: [totals, daily, top, traffic].map((x) => x.error).filter(Boolean),
  };
}

function isoDuration(s: string): number {
  const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(s);
  if (!m) return 0;
  return (+(m[1] || 0)) * 86400 + (+(m[2] || 0)) * 3600 + (+(m[3] || 0)) * 60 + (+(m[4] || 0));
}

export async function videoReport(channelId: string, videoId: string, publishedAt: number): Promise<VideoAnalytics> {
  const end = isoDay(new Date());
  const start = isoDay(new Date(Math.max(publishedAt || 0, Date.now() - 365 * 86400e3) - 86400e3));
  const f = `video==${videoId}`;
  const [retention, daily, totals] = await Promise.all([
    settle(report(channelId, { start, end, metrics: "audienceWatchRatio,relativeRetentionPerformance", dimensions: "elapsedVideoTimeRatio", filters: f })),
    settle(report(channelId, { start, end, metrics: "views,estimatedMinutesWatched", dimensions: "day", sort: "day", filters: f })),
    settle(report(channelId, { start, end, metrics: "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,comments,subscribersGained", filters: f })),
  ]);
  return { videoId, retention: retention.data?.rows || [], daily: daily.data?.rows || [], totals: totals.data?.rows[0] || null, error: retention.error || daily.error };
}

// ------------------------------------------------------------------ upload

export interface UploadProgress { sent: number; total: number }

/** Resumable upload (chunks of 16 MB, resumes after network errors). Returns the new video id. */
export async function uploadVideo(channelId: string, p: UploadParams, onProgress: (u: UploadProgress) => void, isCancelled: () => boolean): Promise<string> {
  const total = fs.statSync(p.file).size;
  const status: any = { privacyStatus: p.publishAt ? "private" : p.privacy, selfDeclaredMadeForKids: p.madeForKids, embeddable: true };
  if (p.publishAt) status.publishAt = new Date(p.publishAt).toISOString();
  const meta = {
    snippet: { title: p.title.slice(0, 100), description: p.description.slice(0, 5000), tags: p.tags, categoryId: p.categoryId || "24", defaultLanguage: "en", defaultAudioLanguage: "en" },
    status,
  };
  const init = await gfetch(channelId, `${API}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": String(total), "X-Upload-Content-Type": "video/mp4" },
    body: JSON.stringify(meta),
  });
  if (!init.ok) throw googleError(await init.json().catch(() => ({})), init.status);
  const url = init.headers.get("location");
  if (!url) throw new Error("YouTube не повернув адресу для завантаження.");

  const CHUNK = 16 * 1024 * 1024; // multiple of 256 KB
  const fd = fs.openSync(p.file, "r");
  let offset = 0;
  let failures = 0;
  try {
    while (true) {
      if (isCancelled()) throw new Error("Завантаження скасовано");
      const len = Math.min(CHUNK, total - offset);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, offset);
      let res: Response;
      try {
        res = await gfetch(channelId, url, { method: "PUT", headers: { "Content-Length": String(len), "Content-Range": `bytes ${offset}-${offset + len - 1}/${total}` }, body: buf });
      } catch (e) {
        if (++failures > 8) throw e;
        await new Promise((r) => setTimeout(r, Math.min(60e3, 1000 * 2 ** failures)));
        offset = await resumeOffset(channelId, url, total);
        continue;
      }
      if (res.status === 308) {
        const range = res.headers.get("range");
        offset = range ? Number(range.split("-")[1]) + 1 : offset + len;
        failures = 0;
        onProgress({ sent: offset, total });
        continue;
      }
      if (res.status === 200 || res.status === 201) {
        onProgress({ sent: total, total });
        const j: any = await res.json();
        return j.id;
      }
      if (res.status >= 500 && ++failures <= 8) {
        await new Promise((r) => setTimeout(r, Math.min(60e3, 1000 * 2 ** failures)));
        offset = await resumeOffset(channelId, url, total);
        continue;
      }
      throw googleError(await res.json().catch(() => ({})), res.status);
    }
  } finally {
    fs.closeSync(fd);
  }
}

async function resumeOffset(channelId: string, url: string, total: number): Promise<number> {
  const res = await gfetch(channelId, url, { method: "PUT", headers: { "Content-Length": "0", "Content-Range": `bytes */${total}` } });
  if (res.status === 308) {
    const range = res.headers.get("range");
    return range ? Number(range.split("-")[1]) + 1 : 0;
  }
  if (res.status === 200 || res.status === 201) return total;
  throw googleError(await res.json().catch(() => ({})), res.status);
}

/** Custom thumbnail (needs a verified channel). Returns "" or a warning. */
export async function setThumbnail(channelId: string, videoId: string, file: string): Promise<string> {
  try {
    const body = fs.readFileSync(file);
    if (body.length > 2 * 1024 * 1024) return "Превʼю більше 2 МБ — YouTube його не прийме.";
    const res = await gfetch(channelId, `${API}/upload/youtube/v3/thumbnails/set?videoId=${videoId}&uploadType=media`, {
      method: "POST", headers: { "Content-Type": /\.png$/i.test(file) ? "image/png" : "image/jpeg" }, body,
    });
    if (res.ok) return "";
    const j: any = await res.json().catch(() => ({}));
    return res.status === 403
      ? "Відео завантажено, але YouTube не дав поставити своє превʼю: канал має бути підтверджений (youtube.com/verify)."
      : "Превʼю не встановилось: " + (j?.error?.message || res.status);
  } catch (e: any) {
    return "Превʼю не встановилось: " + String(e?.message || e);
  }
}
