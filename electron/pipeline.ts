// One button: Claude makes the content → Unity recompiles → record → thumbnail → title/description → upload.
// Every step reports progress; the ETA comes from how long the same steps took before.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { all, getSetting, run, setSetting } from "./db";
import * as claude from "./claude";
import * as unity from "./unity";
import * as rec from "./recorder";
import * as uploads from "./uploads";
import * as cal from "./calendar";
import * as google from "./google";
import { buildContext, memoryKey } from "./assistant";
import { buildMeta, chapterLines, defaultTemplate } from "../shared/meta";
import type { PipelineConfig, PipelineRun, PipelineStep, PipelineStepId, UnityProject, VideoMeta } from "../shared/types";

let emit: (r: PipelineRun) => void = () => undefined;
let renderThumb: (recordingId: string) => Promise<{ ok: boolean; error?: string }> = async () => ({ ok: false, error: "no renderer" });

export function init(onChange: (r: PipelineRun) => void, thumb: typeof renderThumb): void {
  emit = onChange;
  renderThumb = thumb;
  run("DELETE FROM pipeline_runs WHERE started_at < ?", [Date.now() - 60 * 86400e3]);
}

let current: PipelineRun | null = null;
let cancelled = false;
let claudeRunId = "";
let uploadId = "";

export function state(): PipelineRun | null { return current; }

export function history(): PipelineRun[] {
  return all<any>("SELECT data FROM pipeline_runs ORDER BY started_at DESC LIMIT 20").map((r) => JSON.parse(r.data));
}

export function getConfig(): PipelineConfig | null {
  const raw = getSetting("pipelineConfig");
  return raw ? JSON.parse(raw) : null;
}

// ------------------------------------------------------------------ project instructions for Claude

const SIM_INSTRUCTIONS = `# Як додавати симуляції в цей проєкт

- Кожна симуляція — окремий клас у Assets/Simulations/Scripts/Sims/<Name>Sim.cs, успадкований від SimulationBase
  (подивись GhostSim.cs, VolcanoSim.cs, PortalSim.cs як приклади: Setup(), Tick(), OnContact(), Title, Stat, MaxDuration).
- Нову симуляцію треба зареєструвати в трьох місцях:
  1. enum SimId у Scripts/Core/SimulationBase.cs (наступний номер, не змінюй існуючі);
  2. switch у SimulationDirector.Create (Scripts/Core/SimulationDirector.cs);
  3. масив SimulationDirector.DefaultOrder (додай у кінець).
- Стиль каналу: чорний фон без світіння; Title — коротка фраза з одним ключовим словом через SimUtil.R("WORD");
  Stat — лічильник великими літерами ("BALLS: 1,234"); симуляція має природно закінчуватись через Finish()
  за 20–60 секунд і бути «задоволювальною» (заповнення, ланцюгові реакції, ріст).
- Звуки — тільки через SimAudio (у ньому вже є ліміти частоти), фізика — через SimWorld (W).
- Код має компілюватися в Unity 6 (C# 9). Не змінюй Library/, ProjectSettings/, сцени та .meta файли.
- Не запускай команди в терміналі. Коли закінчиш — коротко перелічи, що додав.
`;

const FILM_INSTRUCTIONS = `# Правила для цього проєкту

- Це проєкт, де кожне відео — окремий фільм (сцена). Міст Creator Studio (Editor/CreatorStudioBridge.cs) сам
  відкриває сцену і виставляє налаштування — його не чіпай без потреби.
- Змінюй тільки те, про що просить завдання. Код має компілюватися в Unity 6 (C# 9).
- Не змінюй Library/, ProjectSettings/, .meta файли; сцени — лише якщо завдання прямо цього вимагає.
- Не запускай команди в терміналі. Коли закінчиш — коротко перелічи, що змінив.
`;

function instructionsFile(projectId: string): string {
  return path.join(claude.memoryDir("projects"), `${projectId}.md`);
}

export function getInstructions(projectId: string): string {
  const f = instructionsFile(projectId);
  if (fs.existsSync(f)) return fs.readFileSync(f, "utf8");
  const p = unity.getProject(projectId);
  const sims = p && fs.existsSync(path.join(p.path, "Assets", "Simulations", "Scripts", "Sims"));
  return sims ? SIM_INSTRUCTIONS : FILM_INSTRUCTIONS;
}

export function setInstructions(projectId: string, text: string): void {
  fs.writeFileSync(instructionsFile(projectId), text, "utf8");
}

// ------------------------------------------------------------------ helpers

const TITLES: Record<PipelineStepId, string> = {
  claude: "Claude робить контент", compile: "Unity компілює зміни", record: "Запис відео",
  thumbnail: "Превʼю", meta: "Назва, опис, теги", upload: "Завантаження на YouTube",
};

const DEFAULT_EST: Record<PipelineStepId, number> = { claude: 480, compile: 60, record: 600, thumbnail: 8, meta: 5, upload: 300 };

function avgEst(id: PipelineStepId): number {
  const raw = getSetting("pipelineStepAvg");
  const m = raw ? JSON.parse(raw) : {};
  return m[id] || DEFAULT_EST[id];
}

function learn(id: PipelineStepId, sec: number): void {
  if (!(sec > 0)) return;
  const raw = getSetting("pipelineStepAvg");
  const m = raw ? JSON.parse(raw) : {};
  m[id] = m[id] ? m[id] * 0.6 + sec * 0.4 : sec;
  setSetting("pipelineStepAvg", JSON.stringify(m));
}

function step(id: PipelineStepId): PipelineStep {
  return current!.steps.find((s) => s.id === id)!;
}

let lastSave = 0;
function publish(force = false): void {
  if (!current) return;
  const r = current;
  const now = Date.now();
  let remaining = 0;
  let total = 0;
  let done = 0;
  for (const s of r.steps) {
    if (s.state === "skipped") continue;
    const est = Math.max(1, s.estSec);
    total += est;
    if (s.state === "done" || s.state === "error") done += est;
    else if (s.state === "running") {
      const elapsed = (now - s.startedAt) / 1000;
      const left = s.progress > 0.02 ? elapsed / s.progress - elapsed : Math.max(est - elapsed, est * 0.1);
      remaining += Math.max(1, left);
      done += est * s.progress;
    } else remaining += est;
  }
  r.overall = r.state === "done" ? 1 : total ? Math.min(0.99, done / total) : 0;
  r.etaSec = r.state === "running" ? Math.round(remaining) : null;
  emit(JSON.parse(JSON.stringify(r)));
  if (force || now - lastSave > 5000) {
    lastSave = now;
    run("INSERT OR REPLACE INTO pipeline_runs (id, data, started_at) VALUES (?,?,?)", [r.id, JSON.stringify(r), r.startedAt]);
  }
}

function log(id: PipelineStepId, line: string): void {
  const s = step(id);
  s.log.push(line);
  if (s.log.length > 200) s.log.splice(0, s.log.length - 200);
  s.detail = line;
}

function begin(id: PipelineStepId, est?: number): void {
  const s = step(id);
  s.state = "running";
  s.startedAt = Date.now();
  s.progress = 0;
  if (est) s.estSec = est;
  publish(true);
}

function finish(id: PipelineStepId, ok: boolean, detail?: string): void {
  const s = step(id);
  s.state = ok ? "done" : "error";
  s.endedAt = Date.now();
  s.progress = ok ? 1 : s.progress;
  if (detail) s.detail = detail;
  if (ok && id !== "record" && id !== "upload") learn(id, (s.endedAt - s.startedAt) / 1000);
  publish(true);
}

class Stop extends Error {}
function check(): void { if (cancelled) throw new Stop("Зупинено"); }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function editorLog(): string {
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Unity", "Editor", "Editor.log");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Logs", "Unity", "Editor.log");
  return path.join(os.homedir(), ".config", "unity3d", "Editor.log");
}

function fileSize(f: string): number { try { return fs.statSync(f).size; } catch { return 0; } }

function compileErrors(logFile: string, from: number): string[] {
  try {
    const size = fileSize(logFile);
    const start = size < from ? 0 : from; // log was rotated (Unity restarted)
    const fd = fs.openSync(logFile, "r");
    const len = Math.min(size - start, 2_000_000);
    const buf = Buffer.alloc(Math.max(0, len));
    fs.readSync(fd, buf, 0, buf.length, size - len);
    fs.closeSync(fd);
    const set = new Set<string>();
    for (const m of buf.toString("utf8").matchAll(/^(Assets\/[^\r\n]*\.cs\(\d+,\d+\): error CS\d+: [^\r\n]*)$/gm)) set.add(m[1]);
    return [...set].slice(0, 30);
  } catch { return []; }
}

function newestScript(dir: string, depth = 0): number {
  let t = 0;
  if (depth > 12) return 0;
  let entries: fs.Dirent[] = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) t = Math.max(t, newestScript(p, depth + 1));
    else if (e.name.endsWith(".cs")) { try { t = Math.max(t, fs.statSync(p).mtimeMs); } catch { /* gone */ } }
  }
  return t;
}

function manifestTime(p: UnityProject): number {
  try { return fs.statSync(path.join(unity.bridgeDir(p.path), "manifest.json")).mtimeMs; } catch { return 0; }
}

async function runClaudeStep(id: PipelineStepId, prompt: string, p: UnityProject, memKey: string): Promise<string> {
  const mem = claude.prepareMemory(memKey, buildContext(current!.config.channelId, p.id));
  const h = claude.runClaude({
    prompt, cwd: p.path, addDirs: [mem], permission: "acceptEdits", disallowedTools: ["Bash"], allowedTools: ["WebSearch", "WebFetch"],
  }, (e) => {
    const s = step(id);
    if (e.kind === "tool") { log(id, e.label); s.progress = Math.min(0.95, s.progress + 0.02); publish(); }
    if (e.kind === "text" && e.text.includes("\n")) publish();
  });
  claudeRunId = h.id;
  const timer = setInterval(() => {
    const s = step(id);
    const elapsed = (Date.now() - s.startedAt) / 1000;
    s.progress = Math.max(s.progress, Math.min(0.95, elapsed / Math.max(30, s.estSec)));
    publish();
  }, 2000);
  try {
    const r = await h.done;
    if (!r.ok) throw new Error(r.error || "Claude не впорався");
    return r.text;
  } finally {
    clearInterval(timer);
    claudeRunId = "";
  }
}

// ------------------------------------------------------------------ the run

export function start(config: PipelineConfig): { ok: boolean; error?: string } {
  if (current?.state === "running") return { ok: false, error: "Конвеєр уже працює" };
  const p = unity.getProject(config.projectId);
  if (!p) return { ok: false, error: "Проєкт не знайдено" };
  if (config.claude && !config.prompt.trim()) return { ok: false, error: "Напиши, що має зробити Claude" };
  if (config.claude && !claude.detect().found) return { ok: false, error: "Claude Code не знайдено (див. Асистент)" };
  if (config.upload && !google.listAccounts().some((a) => a.channelId === config.uploadChannelId)) return { ok: false, error: "Для завантаження підключи канал у Налаштуваннях → Google" };
  if (config.upload && !config.meta) return { ok: false, error: "Для завантаження потрібні назва й опис — увімкни цей крок" };
  if (!config.record && (config.thumbnail || config.meta || config.upload)) return { ok: false, error: "Превʼю, опис і завантаження працюють з новим записом — увімкни запис" };
  setSetting("pipelineConfig", JSON.stringify(config));

  const enabled: Record<PipelineStepId, boolean> = {
    claude: config.claude, compile: config.claude, record: config.record,
    thumbnail: config.record && config.thumbnail, meta: config.record && config.meta, upload: config.record && config.upload,
  };
  const recEst = p.settings.order.reduce((s, id) => s + unity.estimateSeconds(p.items.find((i) => i.id === id), p.settings), 0) + (p.unityOpen ? 10 : 60);
  current = {
    id: "pl" + Date.now().toString(36), config, state: "running", startedAt: Date.now(), endedAt: 0,
    recordingId: "", videoId: "", overall: 0, etaSec: null, error: "",
    steps: (Object.keys(TITLES) as PipelineStepId[]).map((id) => ({
      id, title: TITLES[id], state: enabled[id] ? "pending" : "skipped", progress: 0, detail: "", startedAt: 0, endedAt: 0,
      estSec: id === "record" ? recEst : id === "upload" ? uploads.estimateSeconds((p.settings.bitrateMbps || 40) * 125000 * recEst) : avgEst(id), log: [],
    })),
  };
  cancelled = false;
  publish(true);
  void execute().catch(() => undefined);
  return { ok: true };
}

export function cancel(): void {
  if (!current || current.state !== "running") return;
  cancelled = true;
  if (claudeRunId) claude.cancelRun(claudeRunId);
  if (rec.current() && ["launching", "waiting", "preparing", "recording", "finalizing"].includes(rec.current()!.stage)) rec.cancel();
  if (uploadId) uploads.cancel(uploadId);
}

async function execute(): Promise<void> {
  const r = current!;
  const cfg = r.config;
  let p = unity.getProject(cfg.projectId)!;
  const memKey = memoryKey(cfg.channelId);
  let newIds: string[] = [];
  let runningStep: PipelineStepId | null = null;
  try {
    // 1. Claude
    if (cfg.claude) {
      runningStep = "claude";
      begin("claude");
      const before = new Set(p.items.map((i) => i.id));
      const scriptsBefore = newestScript(path.join(p.path, "Assets"));
      const text = await runClaudeStep("claude", `${getInstructions(p.id)}\n\n# Завдання\n${cfg.prompt}`, p, memKey);
      log("claude", text.split("\n").filter(Boolean).slice(-1)[0] || "Готово");
      finish("claude", true);
      check();

      // 2. Unity recompiles (and the bridge rewrites its manifest)
      runningStep = "compile";
      begin("compile");
      const changed = newestScript(path.join(p.path, "Assets")) > scriptsBefore;
      if (!changed) {
        finish("compile", true, "Скрипти не змінювались — компіляція не потрібна");
      } else {
        const logFile = editorLog();
        for (let attempt = 0; ; attempt++) {
          const since = Date.now();
          const logFrom = fileSize(logFile);
          p = unity.getProject(p.id)!;
          if (!p.unityOpen) {
            log("compile", "Відкриваю Unity, щоб скомпілювати зміни…");
            const o = rec.openInUnity(p);
            if (!o.ok) throw new Error(o.error);
          } else {
            log("compile", "Прошу Unity перекомпілювати скрипти…");
            fs.writeFileSync(path.join(unity.bridgeDir(p.path), "refresh"), "1");
          }
          const limit = (p.unityOpen ? 4 : 7) * 60e3;
          let ok = false;
          while (Date.now() - since < limit) {
            check();
            await sleep(2000);
            const s = step("compile");
            s.progress = Math.min(0.95, (Date.now() - since) / (Math.max(30, s.estSec) * 1000));
            publish();
            if (manifestTime(p) > since) { ok = true; break; }
            // errors can be read from the log long before the timeout
            if (Date.now() - since > 25e3 && compileErrors(logFile, logFrom).length) break;
          }
          if (ok) break;
          const errors = compileErrors(logFile, logFrom);
          if (!errors.length) throw new Error("Unity не перекомпілював проєкт вчасно. Відкрий Unity і подивись консоль.");
          if (attempt >= 2) throw new Error(`У коді лишились помилки компіляції:\n${errors.slice(0, 5).join("\n")}`);
          log("compile", `Помилки компіляції (${errors.length}) — Claude виправляє…`);
          await runClaudeStep("compile", `${getInstructions(p.id)}\n\n# Завдання\nUnity не може скомпілювати проєкт. Виправ ці помилки, не ламаючи решту:\n${errors.join("\n")}`, p, memKey);
        }
        p = unity.getProject(p.id)!;
        newIds = p.items.filter((i) => !before.has(i.id)).map((i) => i.id);
        finish("compile", true, newIds.length ? `Нові: ${newIds.join(", ")}` : "Скомпільовано");
      }
      check();
    }

    // 3. Record
    if (cfg.record) {
      runningStep = "record";
      begin("record");
      p = unity.getProject(p.id)!;
      const override: rec.StartOverride = {};
      if (p.mode === "compilation" && cfg.onlyNew && newIds.length) override.order = newIds;
      if (p.mode === "single" && cfg.newSeed) {
        const item = p.items.find((i) => i.id === p.settings.order[0]);
        if (item?.options.some((o) => o.key === "seed")) {
          const seed = String(1 + Math.floor(Math.random() * 999998));
          override.options = { ...p.settings.options, [item.id]: { ...(p.settings.options[item.id] || {}), seed } };
          log("record", `Новий сід: ${seed}`);
        }
      }
      const started = await new Promise<string>((resolve, reject) => {
        const off = rec.listen((j) => {
          if (!j || j.recordingId !== r.recordingId) return;
          const s = step("record");
          s.progress = j.overall;
          if (j.etaSec != null) s.estSec = Math.round((Date.now() - s.startedAt) / 1000 + j.etaSec);
          s.detail = `${j.message}${j.items.find((x) => x.state === "active") ? " · " + j.items.find((x) => x.state === "active")!.id : ""}`;
          publish();
        }, (done) => {
          if (done.id !== r.recordingId) return;
          off();
          if (done.state === "done") resolve(done.id);
          else reject(new Error(done.error || "Запис не вдався"));
        });
        const res = rec.start(p, override);
        if (!res.ok) { off(); reject(new Error(res.error)); return; }
        r.recordingId = res.recordingId!;
      });
      finish("record", true, "Відео записане");
      try {
        const size = fs.statSync(rec.getRecording(r.recordingId)!.video).size;
        step("upload").estSec = uploads.estimateSeconds(size);
      } catch { /* no file */ }
      void started;
      check();
    }

    // 4. Thumbnail
    if (cfg.record && cfg.thumbnail) {
      runningStep = "thumbnail";
      begin("thumbnail");
      const t = await renderThumb(r.recordingId);
      if (!t.ok) throw new Error("Превʼю: " + (t.error || "не вдалося"));
      finish("thumbnail", true, "thumbnail.jpg");
      check();
    }

    // 5. Title / description / tags
    if (cfg.record && cfg.meta) {
      runningStep = "meta";
      begin("meta");
      const recording = rec.getRecording(r.recordingId)!;
      const saved = getSetting(`metaTemplate:${p.id}`) ?? getSetting("metaTemplate");
      let meta: VideoMeta = buildMeta(recording.chapters, saved || defaultTemplate(recording.hints), recording.hints);
      if (cfg.metaWithClaude && claude.detect().found) {
        log("meta", "Claude пише назву й опис з урахуванням памʼяті каналу…");
        try {
          const mem = claude.prepareMemory(memKey, buildContext(cfg.channelId, null));
          const prompt = `Підготуй метадані для нового YouTube-відео цього каналу.
Чернетка (з шаблону):
НАЗВА: ${meta.title}
ОПИС:
${meta.description}
ТЕГИ: ${meta.tags.join(", ")}
Розділи відео (таймкоди обовʼязково лиши в описі без змін):
${chapterLines(recording.chapters)}

Зроби назву клікабельною (до 100 символів), опис — живим, теги — до 450 символів разом.
Врахуй памʼять каналу (memory.md) і що заходило раніше (context.md).
Відповідай ЛИШЕ JSON без пояснень: {"title": "...", "description": "...", "tags": ["...", "..."]}`;
          const h = claude.runClaude({ prompt, cwd: mem, permission: "default", disallowedTools: ["Bash", "Edit", "Write"] }, () => undefined);
          claudeRunId = h.id;
          const res = await h.done;
          claudeRunId = "";
          const m = /\{[\s\S]*\}/.exec(res.text || "");
          if (res.ok && m) {
            const j = JSON.parse(m[0]);
            if (j.title && j.description) {
              meta = { title: String(j.title).slice(0, 100), description: String(j.description), tags: Array.isArray(j.tags) ? j.tags.map(String) : meta.tags };
              if (!/\b0:00\b/.test(meta.description) && recording.chapters.length >= 3) meta.description += `\n\n⏱ TIMESTAMPS\n${chapterLines(recording.chapters)}`;
            }
          } else log("meta", "Claude не дав JSON — лишаю шаблон");
        } catch (e: any) {
          log("meta", "Claude не допоміг: " + String(e?.message || e) + " — лишаю шаблон");
        }
      }
      rec.saveMeta(r.recordingId, meta);
      finish("meta", true, meta.title);
      check();
    }

    // 6. Upload
    if (cfg.record && cfg.upload) {
      runningStep = "upload";
      begin("upload");
      const recording = rec.getRecording(r.recordingId)!;
      let publishAt: number | null = null;
      let slotId: string | null = recording.slotId;
      if (cfg.schedule === "slot") {
        const now = Date.now();
        const patterns = cal.listPatterns();
        const slot = slotId
          ? cal.listSlots(now, now + 120 * 86400e3).find((s) => s.id === slotId)
          : cal.listSlots(now + 15 * 60e3, now + 60 * 86400e3).find((s) => {
            const pat = patterns.find((x) => x.id === s.patternId);
            return ["planned", "in_progress", "ready"].includes(s.status) && (!pat?.channelId || pat.channelId === cfg.uploadChannelId);
          });
        if (slot && slot.ts > now + 15 * 60e3) {
          publishAt = slot.ts;
          slotId = slot.id;
          rec.setSlot(r.recordingId, slot.id);
          log("upload", `Публікація за розкладом: ${new Date(slot.ts).toLocaleString("uk-UA")}`);
        } else log("upload", "Вільного слота в календарі немає — публікую одразу");
      }
      const size = fs.statSync(recording.video).size;
      step("upload").estSec = uploads.estimateSeconds(size);
      const job = uploads.enqueue({
        recordingId: recording.id, channelId: cfg.uploadChannelId, file: recording.video, fileBytes: size,
        title: recording.meta!.title, description: recording.meta!.description, tags: recording.meta!.tags,
        categoryId: cfg.categoryId || "24", privacy: cfg.privacy, publishAt, madeForKids: cfg.madeForKids,
        thumbnail: recording.thumbnail && fs.existsSync(recording.thumbnail) ? recording.thumbnail : "", slotId,
      });
      uploadId = job.id;
      const done = await uploads.waitFor(job.id, (j) => {
        const s = step("upload");
        s.progress = j.progress * 0.97;
        s.detail = j.state === "thumbnail" ? "Ставлю превʼю…" : j.speed ? `${(j.speed / 1e6).toFixed(1)} МБ/с` : "Починаю…";
        publish();
      });
      uploadId = "";
      if (done.state !== "done") throw new Error(done.error || "Завантаження не вдалося");
      r.videoId = done.videoId;
      finish("upload", true, done.warning || `youtu.be/${done.videoId}`);
    }

    r.state = "done";
  } catch (e: any) {
    const stop = e instanceof Stop || cancelled;
    r.state = stop ? "cancelled" : "error";
    r.error = stop ? "Зупинено" : String(e?.message || e);
    if (runningStep) {
      const s = step(runningStep);
      if (s.state === "running") { s.state = "error"; s.endedAt = Date.now(); s.detail = r.error.split("\n")[0]; }
    }
  } finally {
    r.endedAt = Date.now();
    publish(true);
  }
}
