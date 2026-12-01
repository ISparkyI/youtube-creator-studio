// Unity projects: where they are, which editor opens them, whether Unity is running,
// and what the Creator Studio bridge inside the project reports (Library/CreatorStudio/manifest.json).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import { all, get, run } from "./db";
import type { ItemOption, RecordSettings, UnityItem, UnityProject } from "../shared/types";

export function bridgeDir(projectPath: string): string {
  return path.join(projectPath, "Library", "CreatorStudio");
}

function readJson<T>(file: string): T | null {
  try { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as T; }
  catch { return null; }
}

export function unityVersion(projectPath: string): string {
  try {
    const txt = fs.readFileSync(path.join(projectPath, "ProjectSettings", "ProjectVersion.txt"), "utf8");
    return /m_EditorVersion:\s*(\S+)/.exec(txt)?.[1] || "";
  } catch { return ""; }
}

export function isUnityProject(p: string): boolean {
  return fs.existsSync(path.join(p, "Assets")) && fs.existsSync(path.join(p, "ProjectSettings"));
}

/** Unity keeps Temp/UnityLockfile open (locked) while the project is open. */
export function isUnityOpen(projectPath: string): boolean {
  if (process.env.CS_FAKE_UNITY_OPEN) return process.env.CS_FAKE_UNITY_OPEN === "1";
  const lock = path.join(projectPath, "Temp", "UnityLockfile");
  if (!fs.existsSync(lock)) return false;
  if (process.platform !== "win32") return true;
  try {
    const fd = fs.openSync(lock, "r+");
    fs.closeSync(fd);
    return false; // left behind by a crash: nobody holds it
  } catch {
    return true;
  }
}

/** Finds Unity.exe for a version through the usual Unity Hub install locations. */
export function findEditor(version: string): string {
  if (!version) return "";
  const exe = process.platform === "win32" ? path.join("Editor", "Unity.exe") : path.join("Editor", "Unity");
  const roots = new Set<string>();
  const pf = process.env.ProgramFiles || "C:\\Program Files";
  roots.add(path.join(pf, "Unity", "Hub", "Editor"));
  roots.add(path.join(pf, "Unity", "Editor"));
  const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  const secondary = readJson<string>(path.join(appData, "UnityHub", "secondaryInstallPath.json"));
  if (typeof secondary === "string" && secondary) roots.add(secondary);
  for (const r of roots) {
    const p = path.join(r, version, exe);
    if (fs.existsSync(p)) return p;
  }
  // editors-v2.json (Hub 3) lists every installed editor; its exact shape varies, so just look for paths
  try {
    const txt = fs.readFileSync(path.join(appData, "UnityHub", "editors-v2.json"), "utf8");
    for (const m of txt.matchAll(/"([^"]+?Unity(?:\.exe)?)"/g)) {
      const p = m[1].replace(/\\\\/g, "\\");
      if (p.includes(version) && fs.existsSync(p)) return p;
    }
  } catch { /* no hub file */ }
  return "";
}

interface Manifest {
  protocol: number;
  project: string;
  unityVersion: string;
  mode?: string;
  items: { id: string; number: number; title: string; maxDuration: number; expected?: number; options?: ItemOption[] }[];
  defaultOrder: string[];
}

export function readManifest(projectPath: string): Manifest | null {
  const m = readJson<Manifest>(path.join(bridgeDir(projectPath), "manifest.json"));
  return m && Array.isArray(m.items) ? m : null;
}

function defaultSettings(order: string[]): RecordSettings {
  return {
    order,
    width: 1920,
    height: 1080,
    fps: 60,
    bitrateMbps: 40,
    audio: true,
    outputDir: path.join(app.getPath("videos"), "Creator Studio"),
    options: {},
  };
}

function toProject(r: any): UnityProject {
  const manifest = readManifest(r.path);
  const version = unityVersion(r.path);
  let editorPath: string = r.editor_path || "";
  if (!editorPath || !fs.existsSync(editorPath)) editorPath = findEditor(version) || editorPath;
  const durations = new Map(all<any>("SELECT item, seconds FROM item_durations WHERE project_id = ?", [r.id]).map((d) => [d.item, d.seconds as number]));
  const items: UnityItem[] = (manifest?.items || []).map((i) => ({
    id: i.id, number: i.number, title: i.title, maxDuration: i.maxDuration, avgDuration: durations.get(i.id) ?? null,
    expected: i.expected && i.expected > 0 ? i.expected : null, options: Array.isArray(i.options) ? i.options : [],
  }));
  const mode: UnityProject["mode"] = manifest?.mode === "single" ? "single" : "compilation";
  const defaultOrder = manifest?.defaultOrder?.length ? manifest.defaultOrder : items.map((i) => i.id);
  const stored = r.settings ? (JSON.parse(r.settings) as Partial<RecordSettings>) : {};
  const settings: RecordSettings = { ...defaultSettings(defaultOrder), ...stored };
  if (!stored.order || !stored.order.length) settings.order = defaultOrder;
  // drop items the project no longer has
  if (items.length) settings.order = settings.order.filter((id) => items.some((i) => i.id === id));
  if (!settings.options) settings.options = {};
  if (mode === "single") settings.order = settings.order.length ? settings.order.slice(0, 1) : items.slice(0, 1).map((i) => i.id);
  // simulations the app sees for the first time go to the top (checked), so a fresh one leads the next video
  if (mode === "compilation" && items.length) {
    const ids = items.map((i) => i.id);
    const known = settings.known;
    const fresh = known ? ids.filter((id) => !known.includes(id)) : [];
    if (!known || fresh.length || known.length !== ids.length) {
      if (fresh.length) settings.order = [...fresh, ...settings.order.filter((id) => !fresh.includes(id))];
      settings.known = ids;
      run("UPDATE unity_projects SET settings = ? WHERE id = ?", [JSON.stringify(settings), r.id]);
    }
  }
  return {
    id: r.id, path: r.path, name: r.name, unityVersion: version,
    editorPath, editorFound: !!editorPath && fs.existsSync(editorPath),
    bridge: !!manifest, unityOpen: isUnityOpen(r.path),
    mode, items, defaultOrder, settings, addedAt: r.added_at,
  };
}

export function listProjects(): UnityProject[] {
  return all<any>("SELECT * FROM unity_projects ORDER BY added_at").map(toProject);
}

export function getProject(id: string): UnityProject | null {
  const r = get<any>("SELECT * FROM unity_projects WHERE id = ?", [id]);
  return r ? toProject(r) : null;
}

export function addProject(projectPath: string): UnityProject {
  const p = path.resolve(projectPath);
  if (!isUnityProject(p)) throw new Error("Це не схоже на проєкт Unity: у папці мають бути Assets і ProjectSettings.");
  const existing = get<any>("SELECT id FROM unity_projects WHERE lower(path) = lower(?)", [p]);
  if (existing) return getProject(existing.id)!;
  const id = "p" + Date.now().toString(36);
  run("INSERT INTO unity_projects (id, path, name, editor_path, settings, added_at) VALUES (?,?,?,?,?,?)",
    [id, p, path.basename(p), findEditor(unityVersion(p)), "", Date.now()]);
  return getProject(id)!;
}

export function removeProject(id: string): void {
  run("DELETE FROM unity_projects WHERE id = ?", [id]);
}

export function saveSettings(id: string, s: RecordSettings): void {
  run("UPDATE unity_projects SET settings = ? WHERE id = ?", [JSON.stringify(s), id]);
}

export function setEditorPath(id: string, editorPath: string): void {
  run("UPDATE unity_projects SET editor_path = ? WHERE id = ?", [editorPath, id]);
}

/** Remembers how long each simulation really took (running average) for better ETAs. */
export function recordDuration(projectId: string, item: string, seconds: number): void {
  if (!(seconds > 1)) return;
  const row = get<any>("SELECT seconds, samples FROM item_durations WHERE project_id = ? AND item = ?", [projectId, item]);
  if (!row) run("INSERT INTO item_durations (project_id, item, seconds, samples) VALUES (?,?,?,1)", [projectId, item, seconds]);
  else {
    const n = Math.min(row.samples, 4); // recent runs weigh more
    run("UPDATE item_durations SET seconds = ?, samples = ? WHERE project_id = ? AND item = ?",
      [(row.seconds * n + seconds) / (n + 1), row.samples + 1, projectId, item]);
  }
}

/** Value of an item option: what the user set, else the project's default. */
export function optionValue(settings: RecordSettings, item: UnityItem, key: string): string | undefined {
  const o = item.options.find((x) => x.key === key);
  return settings.options?.[item.id]?.[key] ?? o?.value;
}

/** Expected length of one item in the video (fades and holds included); "games" repeats it. */
export function estimateSeconds(item: UnityItem | undefined, settings?: RecordSettings): number {
  if (!item) return 40;
  const games = settings ? Math.max(1, Number(optionValue(settings, item, "games") || 1)) : 1;
  if (item.avgDuration) return item.avgDuration * games;
  if (item.expected) return item.expected * games;
  return Math.min(item.maxDuration || 45, 42) + 4;
}

// ------------------------------------------------------------------ Unity editor log (compile errors)

export function editorLog(): string {
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Unity", "Editor", "Editor.log");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Logs", "Unity", "Editor.log");
  return path.join(os.homedir(), ".config", "unity3d", "Editor.log");
}

export function fileSize(f: string): number { try { return fs.statSync(f).size; } catch { return 0; } }

export function compileErrors(logFile: string, from: number): string[] {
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


/** Asks the open editor to reimport/recompile (bridge "refresh"), waits until it reports back. */
export async function refreshInUnity(project: UnityProject, timeoutMs = 150e3): Promise<{ ok: boolean; errors: string[]; message: string }> {
  const dir = bridgeDir(project.path);
  const done = path.join(dir, "refresh.done");
  const before = (() => { try { return fs.statSync(done).mtimeMs; } catch { return 0; } })();
  const log = editorLog();
  const logFrom = fileSize(log);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "refresh"), "1");
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, 1000));
    let t = 0;
    try { t = fs.statSync(done).mtimeMs; } catch { /* not yet */ }
    if (t > before) {
      const errors = compileErrors(log, logFrom);
      return errors.length
        ? { ok: false, errors, message: `Unity знайшов помилки компіляції (${errors.length})` }
        : { ok: true, errors: [], message: "Оновлено" };
    }
    // errors show up in the log even while the old scripts keep running
    if (Date.now() - started > 20e3) {
      const errors = compileErrors(log, logFrom);
      if (errors.length) return { ok: false, errors, message: `Unity знайшов помилки компіляції (${errors.length})` };
    }
  }
  return { ok: false, errors: [], message: "Unity не відповів. Можливо, він у Play mode або чекає на якесь вікно — глянь у Unity." };
}
