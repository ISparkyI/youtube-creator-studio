// One recording at a time: writes a job for the Unity bridge, starts Unity if it isn't open,
// follows Library/CreatorStudio/status.json and turns it into progress with an ETA.
import fs from "node:fs";
import path from "node:path";
import { spawn, ChildProcess } from "node:child_process";
import { all, get, getSetting, run, setSetting } from "./db";
import * as unity from "./unity";
import type { Chapter, JobProgress, Recording, RecordingHints, RecordingState, RecordSettings, UnityProject, VideoMeta } from "../shared/types";

interface BridgeStatus {
  id: string;
  state: string;
  message: string;
  index: number;
  total: number;
  item: string;
  simTime: number;
  maxDuration: number;
  videoTime: number;
  wallTime: number;
  output: string;
  outputExists: boolean;
  outputBytes: number;
  hints?: RecordingHints;
  chapters: (Omit<Chapter, "startFrame" | "endFrame"> & { startFrame: string; endFrame: string })[];
}

interface Active {
  recordingId: string;
  project: UnityProject;
  order: string[];
  folder: string;
  framesDir: string;
  started: number;
  launched: boolean;
  proc: ChildProcess | null;
  procExited: number;     // timestamp, 0 while running
  takenAt: number;        // when the bridge first answered
  recordingAt: number;
  last: BridgeStatus | null;
  timer: NodeJS.Timeout;
}

let active: Active | null = null;
let lastProgress: JobProgress | null = null;
let emit: (j: JobProgress | null) => void = () => undefined;
let onFinished: (r: Recording) => void = () => undefined;

export function init(onProgress: (j: JobProgress | null) => void, finished: (r: Recording) => void): void {
  emit = onProgress;
  onFinished = finished;
  // anything still "running" from a previous session can't be followed any more
  run("UPDATE recordings SET state = 'error', error = 'Програму закрили під час запису' WHERE state = 'running'");
}

const progressListeners = new Set<(j: JobProgress | null) => void>();
const finishListeners = new Set<(r: Recording) => void>();
/** Extra observers (the production pipeline). Returns an unsubscribe function. */
export function listen(onProgress: (j: JobProgress | null) => void, onFinish: (r: Recording) => void): () => void {
  progressListeners.add(onProgress);
  finishListeners.add(onFinish);
  return () => { progressListeners.delete(onProgress); finishListeners.delete(onFinish); };
}

export function current(): JobProgress | null {
  return lastProgress;
}

const pad = (n: number) => String(n).padStart(2, "0");

function stamp(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}`;
}

function readStatus(projectPath: string): BridgeStatus | null {
  try {
    const txt = fs.readFileSync(path.join(unity.bridgeDir(projectPath), "status.json"), "utf8");
    return JSON.parse(txt.replace(/^﻿/, "")) as BridgeStatus;
  } catch { return null; }
}

function launchUnity(project: UnityProject): ChildProcess {
  const fake = process.env.CS_FAKE_UNITY; // automated tests: a script that behaves like the bridge
  const proc = fake
    ? spawn(process.execPath, [fake, project.path], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: "ignore" })
    : spawn(project.editorPath, ["-projectPath", project.path], { detached: true, stdio: "ignore" });
  proc.unref();
  return proc;
}

/** Opens the project in Unity without a job (first connection, or just to work on it). */
export function openInUnity(project: UnityProject): { ok: boolean; error?: string } {
  if (project.unityOpen) return { ok: true };
  if (!project.editorFound && !process.env.CS_FAKE_UNITY) return { ok: false, error: `Не знайшов Unity ${project.unityVersion}. Вкажи шлях до Unity.exe.` };
  try { launchUnity(project); return { ok: true }; }
  catch (e: any) { return { ok: false, error: String(e?.message || e) }; }
}

export interface StartOverride { order?: string[]; options?: RecordSettings["options"] }

export function start(project: UnityProject, override: StartOverride = {}): { ok: boolean; error?: string; recordingId?: string } {
  if (active) return { ok: false, error: "Уже йде запис. Дочекайся кінця або зупини його." };
  const s: RecordSettings = { ...project.settings, order: override.order ?? project.settings.order, options: override.options ?? project.settings.options };
  const order = s.order.filter((id) => project.items.some((i) => i.id === id));
  if (!project.bridge) return { ok: false, error: "Проєкт ще не підключений: відкрий його в Unity один раз, щоб міст створив список симуляцій." };
  if (!order.length) return { ok: false, error: "Вибери хоча б одну симуляцію." };
  const open = project.unityOpen;
  if (!open && !project.editorFound && !process.env.CS_FAKE_UNITY)
    return { ok: false, error: `Не знайшов Unity ${project.unityVersion}. Вкажи шлях до Unity.exe у картці проєкту.` };

  const id = "r" + Date.now().toString(36);
  const folder = path.join(s.outputDir, project.name, stamp());
  const framesDir = path.join(folder, "frames");
  try {
    fs.mkdirSync(framesDir, { recursive: true });
    const dir = unity.bridgeDir(project.path);
    fs.mkdirSync(dir, { recursive: true });
    for (const f of ["status.json", "cancel"]) fs.rmSync(path.join(dir, f), { force: true });
    const options: { key: string; value: string }[] = [];
    for (const itemId of order) {
      const item = project.items.find((i) => i.id === itemId)!;
      for (const o of item.options) options.push({ key: o.key, value: unity.optionValue(s, item, o.key) ?? o.value });
    }
    const job = {
      id, items: order, options, output: path.join(folder, "video"),
      width: s.width, height: s.height, fps: s.fps, bitrateMbps: s.bitrateMbps, audio: s.audio,
      frames: true, framesDir, autoExit: !open, seed: 0,
    };
    fs.writeFileSync(path.join(dir, "job.json.tmp"), JSON.stringify(job, null, 2));
    fs.renameSync(path.join(dir, "job.json.tmp"), path.join(dir, "job.json"));
  } catch (e: any) {
    return { ok: false, error: "Не вдалося підготувати запис: " + (e?.message || e) };
  }

  run(`INSERT INTO recordings (id, project_id, created_at, state, error, folder, video, video_bytes, duration, chapters, thumbnail, meta, slot_id, settings)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, project.id, Date.now(), "running", "", folder, path.join(folder, "video.mp4"), 0, 0, "[]", "", "", null, JSON.stringify({ ...s, order })]);

  let proc: ChildProcess | null = null;
  if (!open) {
    try { proc = launchUnity(project); }
    catch (e: any) {
      finish("error", "Не вдалося запустити Unity: " + (e?.message || e), null);
      return { ok: false, error: "Не вдалося запустити Unity." };
    }
  }

  active = {
    recordingId: id, project: { ...project, settings: s }, order, folder, framesDir, started: Date.now(), launched: !open, proc,
    procExited: 0, takenAt: 0, recordingAt: 0, last: null, timer: setInterval(poll, 500),
  };
  proc?.on("exit", () => { if (active && active.proc === proc) active.procExited = Date.now(); });
  poll();
  return { ok: true, recordingId: id };
}

export function cancel(): void {
  if (!active) return;
  const a = active;
  try { fs.writeFileSync(path.join(unity.bridgeDir(a.project.path), "cancel"), "1"); } catch { /* ignore */ }
  // the bridge hasn't taken the job yet: withdraw it ourselves
  if (!a.takenAt) {
    fs.rmSync(path.join(unity.bridgeDir(a.project.path), "job.json"), { force: true });
    finish("cancelled", "Запис скасовано", null);
  }
}

function poll(): void {
  const a = active;
  if (!a) return;
  const st = readStatus(a.project.path);
  const now = Date.now();

  if (st && st.id === a.recordingId) {
    if (!a.takenAt) {
      a.takenAt = now;
      if (a.launched) {
        const launchSec = (now - a.started) / 1000;
        const prev = Number(getSetting("unityLaunchSec") || 0);
        setSetting("unityLaunchSec", String(prev ? prev * 0.6 + launchSec * 0.4 : launchSec));
      }
    }
    if (st.state === "recording" && !a.recordingAt) a.recordingAt = now;
    a.last = st;
    if (st.state === "done") return finish("done", "", st);
    if (st.state === "error") return finish("error", st.message || "Помилка в Unity", st);
    if (st.state === "cancelled") return finish("cancelled", st.message || "Запис зупинено", st);
  }

  // Unity went away without reporting an end
  if (a.procExited && now - a.procExited > 4000) {
    return finish("error", a.takenAt ? "Unity закрився до завершення запису" : "Unity закрився, не почавши запис (можливо, помилки компіляції?)", a.last);
  }
  if (!a.takenAt && now - a.started > (a.launched ? 6 : 2) * 60e3) {
    fs.rmSync(path.join(unity.bridgeDir(a.project.path), "job.json"), { force: true });
    return finish("error", a.launched
      ? "Unity так і не почав запис за 6 хвилин. Перевір, чи проєкт відкрився без помилок."
      : "Відкритий Unity не взяв завдання за 2 хвилини. Вийди з Play mode і перевір консоль на помилки.", null);
  }
  if (a.takenAt && now - a.takenAt > 3 * 3600e3) return finish("error", "Запис триває понад 3 години — зупинено", a.last);

  publish(progressFor(a));
}

function progressFor(a: Active): JobProgress {
  const st = a.last;
  const now = Date.now();
  const byId = new Map(a.project.items.map((i) => [i.id, i]));
  const est = a.order.map((id) => unity.estimateSeconds(byId.get(id), a.project.settings));
  const chapters = st?.chapters || [];
  const videoSec = st?.videoTime || 0;

  let stage: JobProgress["stage"] = "preparing";
  let message = "";
  if (!a.takenAt) {
    stage = a.launched ? "launching" : "waiting";
    message = a.launched ? "Запускаю Unity…" : (now - a.started > 8000 ? "Чекаю на Unity (вийди з Play mode, якщо він увімкнений)…" : "Передаю завдання в Unity…");
  } else if (st) {
    stage = st.state === "recording" ? "recording" : st.state === "finalizing" ? "finalizing" : "preparing";
    message = stage === "recording" ? "Записую" : stage === "finalizing" ? "Зберігаю відео…" : "Готую сцену…";
  }

  if (a.project.mode === "single") return singleProgress(a, stage, message, est[0], chapters, videoSec);

  const items = a.order.map((id, i) => {
    const ch = chapters[i];
    const title = byId.get(id)?.title || id;
    if (!ch) return { id, title, state: "pending" as const, seconds: est[i], progress: 0 };
    const isLast = i === chapters.length - 1;
    const ended = ch.end >= 0 || !isLast;
    const elapsed = Math.max(0, (ended ? (ch.end >= 0 ? ch.end : chapters[i + 1].start) : videoSec) - ch.start);
    if (ended && stage !== "recording") return { id, title, state: "done" as const, seconds: elapsed, progress: 1 };
    if (ended) return { id, title, state: "done" as const, seconds: elapsed, progress: 1 };
    const expect = ch.finish >= 0 ? ch.finish - ch.start + 4 : Math.max(est[i], elapsed + 2);
    return { id, title, state: "active" as const, seconds: elapsed, progress: Math.min(0.99, elapsed / expect) };
  });

  // remaining video seconds
  let remaining = 0;
  let done = 0;
  items.forEach((it, i) => {
    if (it.state === "done") done += it.seconds;
    else if (it.state === "active") {
      const ch = chapters[i];
      const expect = ch.finish >= 0 ? ch.finish - ch.start + 4 : Math.max(est[i], it.seconds + 2);
      done += it.seconds;
      remaining += Math.max(0.5, expect - it.seconds);
    } else remaining += est[i];
  });

  const wall = st?.wallTime || 0;
  const speed = wall > 4 && videoSec > 2 ? Math.max(0.05, videoSec / wall) : 1;
  const launchLeft = stage === "launching"
    ? Math.max(5, Number(getSetting("unityLaunchSec") || 60) - (now - a.started) / 1000)
    : stage === "waiting" || stage === "preparing" ? 5 : 0;
  const etaSec = stage === "finalizing" ? 3 : launchLeft + remaining / speed + 3;
  const overall = done + remaining > 0 ? done / (done + remaining) : 0;

  return {
    recordingId: a.recordingId, projectId: a.project.id, stage, message,
    index: Math.max(0, chapters.length - 1), total: a.order.length, items,
    overall: stage === "finalizing" ? 0.995 : Math.min(0.99, overall),
    etaSec: Math.round(etaSec), elapsedSec: Math.round((now - a.started) / 1000), videoSec, speed,
  };
}

/** One film per video: progress by time against the expected length, chapters (rounds) as the list. */
function singleProgress(a: Active, stage: JobProgress["stage"], message: string, est: number,
  chapters: BridgeStatus["chapters"], videoSec: number): JobProgress {
  const st = a.last;
  const now = Date.now();
  const items = chapters.map((c, i) => {
    const last = i === chapters.length - 1;
    const end = c.end >= 0 ? c.end : last ? videoSec : chapters[i + 1].start;
    return { id: c.title || c.id, title: c.title || c.id, state: (last && stage === "recording" ? "active" : "done") as "active" | "done", seconds: Math.max(0, end - c.start), progress: last ? 0.5 : 1 };
  });
  const wall = st?.wallTime || 0;
  const speed = wall > 4 && videoSec > 2 ? Math.max(0.05, videoSec / wall) : 1;
  const expect = Math.max(est, videoSec + 20);       // running long: always "a little more"
  const remaining = Math.max(0, expect - videoSec);
  const launchLeft = stage === "launching"
    ? Math.max(5, Number(getSetting("unityLaunchSec") || 60) - (now - a.started) / 1000)
    : stage === "waiting" || stage === "preparing" ? 5 : 0;
  return {
    recordingId: a.recordingId, projectId: a.project.id, stage, message,
    index: Math.max(0, chapters.length - 1), total: Math.max(1, chapters.length), items,
    overall: stage === "finalizing" ? 0.995 : Math.min(0.99, videoSec / expect),
    etaSec: Math.round(stage === "finalizing" ? 3 : launchLeft + remaining / speed + 3),
    elapsedSec: Math.round((now - a.started) / 1000), videoSec, speed,
  };
}

function publish(p: JobProgress | null): void {
  lastProgress = p;
  emit(p);
  for (const l of progressListeners) { try { l(p); } catch { /* listener */ } }
}

function finish(state: RecordingState, error: string, st: BridgeStatus | null): void {
  const a = active;
  if (!a) return;
  clearInterval(a.timer);
  active = null;

  const chapters: Chapter[] = (st?.chapters || []).map((c) => ({
    ...c,
    startFrame: c.startFrame ? path.join(a.framesDir, c.startFrame) : "",
    endFrame: c.endFrame ? path.join(a.framesDir, c.endFrame) : "",
  }));
  let videoBytes = 0;
  const video = st?.output || path.join(a.folder, "video.mp4");
  try { videoBytes = fs.statSync(video).size; } catch { /* missing */ }
  const duration = st?.videoTime || 0;
  if (state === "done") {
    if (a.project.mode === "single") {
      const item = a.project.items.find((i) => i.id === a.order[0]);
      const games = item ? Math.max(1, Number(unity.optionValue(a.project.settings, item, "games") || 1)) : 1;
      unity.recordDuration(a.project.id, a.order[0], duration / games);
    } else {
      chapters.forEach((c, i) => {
        const end = c.end >= 0 ? c.end : chapters[i + 1]?.start ?? duration;
        unity.recordDuration(a.project.id, c.id, end - c.start);
      });
    }
  }
  run("UPDATE recordings SET state = ?, error = ?, video = ?, video_bytes = ?, duration = ?, chapters = ?, hints = ? WHERE id = ?",
    [state, error, video, videoBytes, duration, JSON.stringify(chapters), st?.hints ? JSON.stringify(st.hints) : null, a.recordingId]);

  const last = progressFor({ ...a, last: st });
  publish({ ...last, stage: state === "done" ? "done" : state === "cancelled" ? "cancelled" : "error", message: error || "Готово", overall: state === "done" ? 1 : last.overall, etaSec: 0 });
  const rec = getRecording(a.recordingId);
  if (rec) {
    onFinished(rec);
    for (const l of finishListeners) { try { l(rec); } catch { /* listener */ } }
  }
}

// ------------------------------------------------------------------ recordings

function toRecording(r: any): Recording {
  const project = get<any>("SELECT name FROM unity_projects WHERE id = ?", [r.project_id]);
  return {
    id: r.id, projectId: r.project_id, projectName: project?.name || "", createdAt: r.created_at, state: r.state,
    error: r.error || "", folder: r.folder, video: r.video, videoBytes: r.video_bytes || 0, durationSec: r.duration || 0,
    chapters: JSON.parse(r.chapters || "[]"), thumbnail: r.thumbnail || "", meta: r.meta ? JSON.parse(r.meta) : null,
    slotId: r.slot_id || null, settings: JSON.parse(r.settings || "{}") as RecordSettings,
    hints: r.hints ? (JSON.parse(r.hints) as RecordingHints) : null,
  };
}

export function listRecordings(projectId?: string): Recording[] {
  const rows = projectId
    ? all<any>("SELECT * FROM recordings WHERE project_id = ? ORDER BY created_at DESC", [projectId])
    : all<any>("SELECT * FROM recordings ORDER BY created_at DESC");
  return rows.map(toRecording);
}

export function getRecording(id: string): Recording | null {
  const r = get<any>("SELECT * FROM recordings WHERE id = ?", [id]);
  return r ? toRecording(r) : null;
}

export function deleteRecording(id: string, deleteFiles: boolean): void {
  const r = getRecording(id);
  if (!r || r.state === "running") return;
  if (deleteFiles && r.folder && fs.existsSync(r.folder)) {
    // only ever remove a folder this app created: it contains our frames dir or the video
    const ours = fs.existsSync(path.join(r.folder, "frames")) || fs.existsSync(r.video);
    if (ours) fs.rmSync(r.folder, { recursive: true, force: true });
  }
  run("DELETE FROM recordings WHERE id = ?", [id]);
}

export function saveThumbnail(id: string, dataUrl: string): string {
  const r = getRecording(id);
  if (!r) throw new Error("Запис не знайдено");
  const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(dataUrl);
  if (!m) throw new Error("Неправильне зображення");
  const file = path.join(r.folder, m[1] === "png" ? "thumbnail.png" : "thumbnail.jpg");
  fs.mkdirSync(r.folder, { recursive: true });
  fs.writeFileSync(file, Buffer.from(m[2], "base64"));
  run("UPDATE recordings SET thumbnail = ? WHERE id = ?", [file, id]);
  return file;
}

export function saveMeta(id: string, meta: VideoMeta): void {
  const r = getRecording(id);
  if (!r) return;
  run("UPDATE recordings SET meta = ? WHERE id = ?", [JSON.stringify(meta), id]);
  try {
    fs.writeFileSync(path.join(r.folder, "metadata.txt"),
      `НАЗВА\n${meta.title}\n\nОПИС\n${meta.description}\n\nТЕГИ\n${meta.tags.join(", ")}\n`, "utf8");
  } catch { /* folder gone */ }
}

export function setSlot(id: string, slotId: string | null): void {
  run("UPDATE recordings SET slot_id = ? WHERE id = ?", [slotId, id]);
}
