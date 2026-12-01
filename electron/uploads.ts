// Upload queue: one video at a time, progress + speed + ETA, then the custom thumbnail,
// then the calendar slot is marked published.
import { all, get, run, getSetting, setSetting } from "./db";
import * as google from "./google";
import * as rec from "./recorder";
import * as cal from "./calendar";
import type { UploadJob, UploadParams } from "../shared/types";

let emit: (u: UploadJob) => void = () => undefined;
let notify: (u: UploadJob) => void = () => undefined;
export function init(onChange: (u: UploadJob) => void, onDone: (u: UploadJob) => void): void {
  emit = onChange;
  notify = onDone;
  run("UPDATE uploads SET state = 'error', error = 'Програму закрили під час завантаження' WHERE state IN ('queued','uploading','thumbnail')");
}

const live = new Map<string, { speed: number; eta: number | null }>();
let working = false;
let cancelled = new Set<string>();

function toJob(r: any): UploadJob {
  const l = live.get(r.id);
  return {
    id: r.id, recordingId: r.recording_id, channelId: r.channel_id, state: r.state, progress: r.progress || 0,
    videoId: r.video_id || "", error: r.error || "", warning: r.warning || "", params: JSON.parse(r.params || "{}"),
    createdAt: r.created_at, finishedAt: r.finished_at || 0, speed: l?.speed || 0, etaSec: l?.eta ?? null,
  };
}

export function list(): UploadJob[] {
  return all<any>("SELECT * FROM uploads ORDER BY created_at DESC LIMIT 100").map(toJob);
}

export function getJob(id: string): UploadJob | null {
  const r = get<any>("SELECT * FROM uploads WHERE id = ?", [id]);
  return r ? toJob(r) : null;
}

function update(id: string, patch: Record<string, unknown>): void {
  const keys = Object.keys(patch);
  run(`UPDATE uploads SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`, [...keys.map((k) => patch[k] as any), id]);
  const j = getJob(id);
  if (j) emit(j);
}

export function enqueue(params: UploadParams): UploadJob {
  const r = rec.getRecording(params.recordingId);
  if (!r) throw new Error("Запис не знайдено");
  if (!google.listAccounts().some((a) => a.channelId === params.channelId)) throw new Error("Цей канал не підключений до Google.");
  const id = "u" + Date.now().toString(36);
  run("INSERT INTO uploads (id, recording_id, channel_id, state, progress, video_id, error, warning, params, created_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    [id, params.recordingId, params.channelId, "queued", 0, "", "", "", JSON.stringify(params), Date.now(), 0]);
  const j = getJob(id)!;
  emit(j);
  void pump();
  return j;
}

export function cancel(id: string): void {
  const j = getJob(id);
  if (!j) return;
  if (j.state === "queued") update(id, { state: "cancelled", finished_at: Date.now() });
  else cancelled.add(id);
}

/** Resolves when this upload finishes (for the production pipeline). */
export function waitFor(id: string, onProgress?: (j: UploadJob) => void): Promise<UploadJob> {
  return new Promise((resolve) => {
    const t = setInterval(() => {
      const j = getJob(id);
      if (!j) { clearInterval(t); return; }
      onProgress?.(j);
      if (["done", "error", "cancelled"].includes(j.state)) { clearInterval(t); resolve(j); }
    }, 700);
  });
}

async function pump(): Promise<void> {
  if (working) return;
  const next = get<any>("SELECT id FROM uploads WHERE state = 'queued' ORDER BY created_at LIMIT 1");
  if (!next) return;
  working = true;
  const id = next.id as string;
  const job = getJob(id)!;
  const p = job.params;
  try {
    update(id, { state: "uploading", progress: 0 });
    const started = Date.now();
    let lastEmit = 0;
    const videoId = await google.uploadVideo(job.channelId, p, ({ sent, total }) => {
      const now = Date.now();
      const sec = (now - started) / 1000;
      const speed = sec > 1 ? sent / sec : 0;
      live.set(id, { speed, eta: speed > 0 ? Math.round((total - sent) / speed) : null });
      if (now - lastEmit > 500 || sent === total) { lastEmit = now; update(id, { progress: total ? sent / total : 0 }); }
    }, () => cancelled.has(id));
    // remember the real speed for the next ETA
    const mbps = (job.params.fileBytes || 0) / Math.max(1, (Date.now() - started) / 1000);
    if (mbps > 0) setSetting("uploadSpeed", String(mbps));
    update(id, { state: "thumbnail", video_id: videoId, progress: 1 });
    let warning = "";
    if (p.thumbnail) warning = await google.setThumbnail(job.channelId, videoId, p.thumbnail);
    if (p.slotId) {
      const ts = Number(p.slotId.split("|")[1]);
      const slot = cal.listSlots(ts - 1, ts + 1).find((s) => s.id === p.slotId);
      if (slot) cal.updateSlot({ ...slot, status: "published", title: p.title, note: `https://youtu.be/${videoId}` });
    }
    update(id, { state: "done", warning, finished_at: Date.now() });
  } catch (e: any) {
    update(id, { state: cancelled.has(id) ? "cancelled" : "error", error: String(e?.message || e), finished_at: Date.now() });
  } finally {
    cancelled.delete(id);
    live.delete(id);
    working = false;
    const j = getJob(id);
    if (j) notify(j);
    void pump();
  }
}

/** Seconds an upload of this size will probably take (measured speed, else ~2 MB/s). */
export function estimateSeconds(bytes: number): number {
  const speed = Number(getSetting("uploadSpeed") || 2e6);
  return Math.round(bytes / Math.max(2e5, speed)) + 15;
}
