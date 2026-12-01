// Claude through the user's own Claude Code CLI (their subscription), run headless:
//   claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages
// One process per turn; conversations continue with --resume <session id>.
// Rate-limit percentages arrive in "rate_limit_event" lines and feed the limits widget.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync, ChildProcess } from "node:child_process";
import { app } from "electron";
import { all, get, getSetting, run, setSetting } from "./db";
import type { ClaudeInfo, ClaudeLimits, ClaudeRunEvent } from "../shared/types";

// ------------------------------------------------------------------ locating the CLI

let cached: ClaudeInfo | null = null;

function candidates(): string[] {
  const out: string[] = [];
  const custom = getSetting("claudePath");
  if (custom) out.push(custom);
  const home = os.homedir();
  if (process.platform === "win32") {
    out.push(path.join(home, ".local", "bin", "claude.exe"));
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    out.push(path.join(appData, "npm", "claude.cmd"));
    out.push(path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Programs", "claude", "claude.exe"));
  } else {
    out.push(path.join(home, ".local", "bin", "claude"), "/usr/local/bin/claude", "/opt/homebrew/bin/claude");
  }
  try {
    const r = spawnSync(process.platform === "win32" ? "where" : "which", ["claude"], { encoding: "utf8", timeout: 4000, windowsHide: true });
    for (const line of (r.stdout || "").split(/\r?\n/)) if (line.trim()) out.push(line.trim());
  } catch { /* not on PATH */ }
  return out;
}

interface Cmd { file: string; args: string[]; shell: boolean; env?: NodeJS.ProcessEnv }

function command(exe: string, args: string[]): Cmd {
  const fake = process.env.CS_FAKE_CLAUDE; // automated tests
  if (fake) return { file: process.execPath, args: [fake, ...args], shell: false, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } };
  if (/\.(cmd|bat)$/i.test(exe)) {
    // npm shims need a shell; quote everything (no user text ever goes through argv)
    const q = (s: string) => (/[\s"&|<>^]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);
    return { file: q(exe), args: args.map(q), shell: true };
  }
  return { file: exe, args, shell: false };
}

export function detect(force = false): ClaudeInfo {
  if (cached && !force) return cached;
  if (process.env.CS_FAKE_CLAUDE) return (cached = { found: true, path: "fake", version: "test", error: "" });
  for (const exe of candidates()) {
    if (exe !== "claude" && !fs.existsSync(exe)) continue;
    const c = command(exe, ["--version"]);
    const r = spawnSync(c.file, c.args, { shell: c.shell, encoding: "utf8", timeout: 15000, windowsHide: true });
    const version = (r.stdout || "").trim().split(/\s+/)[0] || "";
    if (r.status === 0 && version) return (cached = { found: true, path: exe, version, error: "" });
  }
  return (cached = { found: false, path: "", version: "", error: "Claude Code не знайдено" });
}

export function setPath(p: string): ClaudeInfo {
  setSetting("claudePath", p);
  return detect(true);
}

// ------------------------------------------------------------------ limits

const LIMITS_KEY = "claudeLimits";

export function getLimits(): ClaudeLimits {
  const raw = getSetting(LIMITS_KEY);
  const l: ClaudeLimits = raw ? JSON.parse(raw) : { fiveHour: null, sevenDay: null, updatedAt: 0, source: "" };
  const now = Date.now();
  // a window whose reset time has passed starts again from zero
  for (const k of ["fiveHour", "sevenDay"] as const) {
    const w = l[k];
    if (w && w.resetsAt && w.resetsAt < now) l[k] = { pct: 0, resetsAt: 0 };
  }
  return l;
}

function toMs(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n > 1e12 ? n : n * 1000;
}

let onLimits: (l: ClaudeLimits) => void = () => undefined;
export function onLimitsChange(cb: (l: ClaudeLimits) => void): void { onLimits = cb; }

function saveLimits(patch: Partial<ClaudeLimits>, source: string): void {
  const l = { ...getLimits(), ...patch, updatedAt: Date.now(), source };
  setSetting(LIMITS_KEY, JSON.stringify(l));
  onLimits(l);
}

/** rate_limit_event → percentages (newer CLIs send unifiedWindows; older ones only a status). */
export function absorbRateLimit(info: any): void {
  if (!info || typeof info !== "object") return;
  const patch: Partial<ClaudeLimits> = {};
  const w = info.unifiedWindows || info.unified_windows;
  const util = (x: any) => {
    const u = Number(x?.utilization ?? x?.used_percentage);
    if (!Number.isFinite(u)) return null;
    return u <= 1.0001 && x?.used_percentage === undefined ? u * 100 : u;
  };
  if (w) {
    const f = util(w.five_hour), s = util(w.seven_day);
    if (f != null) patch.fiveHour = { pct: f, resetsAt: toMs(w.five_hour.resetsAt ?? w.five_hour.resets_at) };
    if (s != null) patch.sevenDay = { pct: s, resetsAt: toMs(w.seven_day.resetsAt ?? w.seven_day.resets_at) };
  } else if (info.utilization != null) {
    const u = util(info);
    const key = info.rateLimitType === "seven_day" ? "sevenDay" : info.rateLimitType === "five_hour" ? "fiveHour" : null;
    if (u != null && key) patch[key] = { pct: u, resetsAt: toMs(info.resetsAt) };
  } else if (info.status === "rejected") {
    const key = info.rateLimitType === "seven_day" ? "sevenDay" : "fiveHour";
    patch[key] = { pct: 100, resetsAt: toMs(info.resetsAt) };
  }
  if (Object.keys(patch).length) saveLimits(patch, "claude");
}

/** Status-line JSON (interactive Claude Code) captured by our optional status-line script. */
export function absorbStatusLine(file: string): void {
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
    const rl = j?.rate_limits;
    if (!rl) return;
    const patch: Partial<ClaudeLimits> = {};
    if (rl.five_hour?.used_percentage != null) patch.fiveHour = { pct: Number(rl.five_hour.used_percentage), resetsAt: toMs(rl.five_hour.resets_at) };
    if (rl.seven_day?.used_percentage != null) patch.sevenDay = { pct: Number(rl.seven_day.used_percentage), resetsAt: toMs(rl.seven_day.resets_at) };
    if (Object.keys(patch).length) saveLimits(patch, "statusline");
  } catch { /* half-written file */ }
}

// ------------------------------------------------------------------ running a turn

export interface RunOptions {
  prompt: string;
  cwd: string;
  sessionId?: string | null;
  addDirs?: string[];
  /** "chat": answers + edits only inside cwd/addDirs; "build": the same plus no turn limit */
  permission: "acceptEdits" | "plan" | "default" | "auto";
  allowedTools?: string[];
  disallowedTools?: string[];
  model?: string;
  jsonSchema?: object;
}

export interface RunHandle {
  id: string;
  proc: ChildProcess;
  cancel(): void;
  done: Promise<RunResult>;
}

export interface RunResult {
  ok: boolean;
  text: string;
  sessionId: string;
  error: string;
  costUsd: number;
  durationMs: number;
  structured?: any;
  tools: number;
}

const running = new Map<string, RunHandle>();

const smart = new Map<string, RunHandle>();
export function cancelRun(id: string): void { (smart.get(id) || running.get(id))?.cancel(); }

/** Short human label for a tool call: "Edit Assets/…/VolcanoSim.cs" */
function toolLabel(name: string, input: any): string {
  const p = input?.file_path || input?.path || input?.notebook_path || input?.pattern || input?.url || input?.query || input?.command || "";
  const short = typeof p === "string" ? p.replace(/\\/g, "/").split("/").slice(-3).join("/") : "";
  return short ? `${name} ${short}` : name;
}

export function runClaude(opts: RunOptions, onEvent: (e: ClaudeRunEvent) => void): RunHandle {
  const info = detect();
  if (!info.found) throw new Error("Claude Code не встановлений або не знайдений. Вкажи шлях у Налаштуваннях.");
  const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
    "--permission-mode", opts.permission];
  if (opts.sessionId) args.push("--resume", opts.sessionId);
  for (const d of opts.addDirs || []) args.push("--add-dir", d);
  if (opts.allowedTools?.length) args.push("--allowedTools", opts.allowedTools.join(","));
  if (opts.disallowedTools?.length) args.push("--disallowedTools", opts.disallowedTools.join(","));
  if (opts.model) args.push("--model", opts.model);
  if (opts.jsonSchema) args.push("--json-schema", JSON.stringify(opts.jsonSchema));

  const c = command(info.path, args);
  const proc = spawn(c.file, c.args, { cwd: opts.cwd, shell: c.shell, env: c.env || process.env, windowsHide: true });
  const id = "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  let cancelled = false;

  const done = new Promise<RunResult>((resolve) => {
    const res: RunResult = { ok: false, text: "", sessionId: opts.sessionId || "", error: "", costUsd: 0, durationMs: 0, tools: 0 };
    let buf = "";
    let stderr = "";
    let streamed = "";
    const started = Date.now();

    const handle = (line: string) => {
      let m: any;
      try { m = JSON.parse(line); } catch { return; }
      switch (m.type) {
        case "system":
          if (m.session_id) res.sessionId = m.session_id;
          if (m.subtype === "init") onEvent({ kind: "init", sessionId: m.session_id, model: m.model || "" });
          break;
        case "stream_event": {
          const ev = m.event;
          if (ev?.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) {
            streamed += ev.delta.text;
            onEvent({ kind: "text", text: ev.delta.text });
          }
          break;
        }
        case "assistant":
          for (const block of m.message?.content || []) {
            if (block.type === "tool_use") {
              res.tools++;
              onEvent({ kind: "tool", name: block.name, label: toolLabel(block.name, block.input) });
            } else if (block.type === "text" && !streamed) {
              // CLI without partial messages: deliver whole blocks
              onEvent({ kind: "text", text: block.text });
            }
          }
          streamed = "";
          break;
        case "user":
          for (const block of m.message?.content || []) {
            if (block.type === "tool_result" && block.is_error) onEvent({ kind: "tool-error", text: String(typeof block.content === "string" ? block.content : "").slice(0, 300) });
          }
          break;
        case "rate_limit_event":
          absorbRateLimit(m.rate_limit_info);
          break;
        case "result":
          res.ok = m.subtype === "success" && !m.is_error;
          res.text = m.result || "";
          res.sessionId = m.session_id || res.sessionId;
          res.costUsd = Number(m.total_cost_usd || 0);
          res.durationMs = Number(m.duration_ms || Date.now() - started);
          if (m.structured_output !== undefined) res.structured = m.structured_output;
          if (!res.ok) res.error = m.result || m.subtype || "Claude завершив з помилкою";
          break;
      }
    };

    proc.stdout!.setEncoding("utf8");
    proc.stdout!.on("data", (d: string) => {
      buf += d;
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) handle(line);
      }
    });
    proc.stderr!.setEncoding("utf8");
    proc.stderr!.on("data", (d: string) => { stderr = (stderr + d).slice(-4000); });
    proc.on("error", (e) => { res.error = String(e.message || e); });
    proc.on("close", (code) => {
      if (buf.trim()) handle(buf.trim());
      running.delete(id);
      if (cancelled) { res.ok = false; res.error = "Зупинено"; }
      else if (!res.ok && !res.error) {
        const s = stderr.trim();
        res.error = /login|auth|logged/i.test(s) ? "Claude Code не залогінений: відкрий термінал і виконай claude, щоб увійти." : s || `Claude Code завершився з кодом ${code}`;
      }
      if (!res.durationMs) res.durationMs = Date.now() - started;
      onEvent({ kind: "done", ok: res.ok, error: res.error, sessionId: res.sessionId, costUsd: res.costUsd });
      resolve(res);
    });
  });

  // the prompt goes in through stdin as one stream-json user message (no quoting problems)
  proc.stdin!.write(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: opts.prompt }] } }) + "\n");
  proc.stdin!.end();

  const handle: RunHandle = {
    id, proc, done,
    cancel() {
      cancelled = true;
      try {
        if (process.platform === "win32" && proc.pid) spawnSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { windowsHide: true });
        else proc.kill();
      } catch { /* gone */ }
    },
  };
  running.set(id, handle);
  return handle;
}

/** Claude may run commands: auto mode (classifier-checked). Otherwise edits only, no shell. */
export function commandsAllowed(): boolean { return getSetting("claudeCommands") !== "0"; }

/** Tool/permission flags for a run that should be able to work freely but safely. */
export function workMode(): Pick<RunOptions, "permission" | "disallowedTools"> {
  return commandsAllowed() ? { permission: "auto", disallowedTools: [] } : { permission: "acceptEdits", disallowedTools: ["Bash"] };
}

const AUTO_UNAVAILABLE = /auto mode|auto-mode|permission.mode.*auto|invalid.*permission/i;

/** Like runClaude, but if auto mode is unavailable for this account, runs again without commands. */
export function runClaudeSmart(opts: RunOptions, onEvent: (e: ClaudeRunEvent) => void): RunHandle {
  let gotOutput = false;
  const wrapped = (e: ClaudeRunEvent) => {
    if (e.kind === "text" || e.kind === "tool") gotOutput = true;
    // swallow the first "done" when we are going to retry
    if (e.kind === "done" && !e.ok && opts.permission === "auto" && !gotOutput && AUTO_UNAVAILABLE.test(e.error)) return;
    onEvent(e);
  };
  const first = runClaude(opts, wrapped);
  let current: RunHandle = first;
  const done = first.done.then(async (r) => {
    if (r.ok || opts.permission !== "auto" || gotOutput || !AUTO_UNAVAILABLE.test(r.error)) return r;
    setSetting("claudeCommands", "0"); // remember: this account has no auto mode
    current = runClaude({ ...opts, permission: "acceptEdits", disallowedTools: [...(opts.disallowedTools || []), "Bash"] }, onEvent);
    return current.done;
  });
  const h: RunHandle = { id: first.id, proc: first.proc, done, cancel: () => current.cancel() };
  smart.set(h.id, h);
  void done.finally(() => smart.delete(h.id));
  return h;
}

// ------------------------------------------------------------------ status-line capture (optional)

const CLAUDE_SETTINGS = () => path.join(os.homedir(), ".claude", "settings.json");
const STATUS_FILE = () => path.join(app.getPath("userData"), "claude-status.json");
const MARK = "creator-studio-statusline";

export function statusLineInstalled(): boolean {
  try { return fs.readFileSync(CLAUDE_SETTINGS(), "utf8").includes(MARK); } catch { return false; }
}

/** Adds a status-line command to ~/.claude/settings.json that copies Claude Code's status JSON for the app
 *  (keeps a backup, and still runs the user's previous status line if there was one). */
export function installStatusLine(): { ok: boolean; error?: string } {
  try {
    const file = CLAUDE_SETTINGS();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const raw = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "{}";
    const settings = JSON.parse(raw || "{}");
    if (raw.includes(MARK)) return { ok: true };
    fs.writeFileSync(file + ".creator-studio-backup", raw);
    const prev = settings.statusLine?.type === "command" ? String(settings.statusLine.command || "") : "";
    setSetting("statusLinePrev", JSON.stringify(settings.statusLine ?? null));

    const dir = app.getPath("userData");
    let command: string;
    if (process.platform === "win32") {
      const script = path.join(dir, `${MARK}.ps1`);
      const ps = `# ${MARK}: copies Claude Code status JSON for Creator Studio
$ErrorActionPreference = 'SilentlyContinue'
$in = [Console]::In.ReadToEnd()
[IO.File]::WriteAllText('${STATUS_FILE().replace(/'/g, "''")}', $in)
$prev = '${prev.replace(/'/g, "''")}'
if ($prev) { $in | cmd /c $prev; exit }
$j = $in | ConvertFrom-Json
$p = @()
if ($j.model.display_name) { $p += $j.model.display_name }
if ($j.rate_limits.five_hour) { $p += ('5h ' + [math]::Round($j.rate_limits.five_hour.used_percentage) + '%') }
if ($j.rate_limits.seven_day) { $p += ('7d ' + [math]::Round($j.rate_limits.seven_day.used_percentage) + '%') }
Write-Output ($p -join ' | ')
`;
      fs.writeFileSync(script, ps, "utf8");
      command = `powershell -NoProfile -ExecutionPolicy Bypass -File "${script}"`;
    } else {
      const script = path.join(dir, `${MARK}.sh`);
      fs.writeFileSync(script, `#!/bin/sh\n# ${MARK}\nin=$(cat)\nprintf '%s' "$in" > '${STATUS_FILE()}'\n${prev ? `printf '%s' "$in" | ${prev}` : `echo "Claude"`}\n`, { mode: 0o755 });
      command = script;
    }
    settings.statusLine = { type: "command", command, [MARK]: true };
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export function uninstallStatusLine(): { ok: boolean; error?: string } {
  try {
    const file = CLAUDE_SETTINGS();
    const settings = JSON.parse(fs.readFileSync(file, "utf8") || "{}");
    const prev = JSON.parse(getSetting("statusLinePrev") || "null");
    if (prev) settings.statusLine = prev; else delete settings.statusLine;
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export function watchStatusLine(): void {
  const f = STATUS_FILE();
  fs.watchFile(f, { interval: 5000 }, (cur, prev) => { if (cur.mtimeMs !== prev.mtimeMs) absorbStatusLine(f); });
}

// ------------------------------------------------------------------ memory folders (one per channel)

export function memoryDir(key: string): string {
  const safe = key.replace(/[^A-Za-z0-9_-]/g, "_") || "general";
  const dir = path.join(app.getPath("userData"), "memory", safe);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export const MEMORY_TEMPLATE = `# Памʼять каналу

Тут Claude і ти записуєте все, що треба памʼятати про цей канал. Claude читає це перед кожною відповіддю.

## Про канал
- Ніша:
- Аудиторія:
- Мова відео: англійська

## Стиль
- Превʼю:
- Назви:
- Опис:

## Що зайшло (і чому)
-

## Що не зайшло
-

## Правила
-
`;

/** Writes CLAUDE.md (instructions + imports), keeps memory.md (user/Claude notes), refreshes context.md (stats). */
export function prepareMemory(key: string, context: string, extraInstructions = ""): string {
  const dir = memoryDir(key);
  const mem = path.join(dir, "memory.md");
  if (!fs.existsSync(mem)) fs.writeFileSync(mem, MEMORY_TEMPLATE, "utf8");
  fs.writeFileSync(path.join(dir, "context.md"), context, "utf8");
  fs.writeFileSync(path.join(dir, "CLAUDE.md"), `# Creator Studio

Ти — асистент YouTube-автора всередині програми Creator Studio. Відповідай українською, коротко і по суті,
якщо користувач не просить інакше.

- Памʼять каналу — у файлі memory.md. Коли користувач просить щось запамʼятати, або ви домовились
  про правило/стиль, онови memory.md (стисло, без води). Не видаляй чуже без прохання.
- Актуальна статистика каналу, календар і останні записи — у context.md (програма оновлює його сама,
  не редагуй).
- Назви, описи й теги для YouTube пиши англійською, якщо памʼять каналу не каже інакше.
- Якщо треба зробити картинку (превʼю, колаж), зроби готовий файл PNG/JPG 1280×720 (наприклад через PowerShell
  System.Drawing або Python, якщо він є) у папці outputs/ і напиши ПОВНИЙ шлях до файлу (з диском, напр.
  C:\\Users\\…\\outputs\\thumb.png) — програма покаже картинку прямо в чаті.
  Кадри з записів лежать у папках записів (див. context.md).
${extraInstructions ? "\n" + extraInstructions + "\n" : ""}
@memory.md
@context.md
`, "utf8");
  return dir;
}

export function readMemory(key: string): string {
  const dir = memoryDir(key);
  const f = path.join(dir, "memory.md");
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : MEMORY_TEMPLATE;
}

export function writeMemory(key: string, text: string): void {
  fs.writeFileSync(path.join(memoryDir(key), "memory.md"), text, "utf8");
}

// ------------------------------------------------------------------ chats

export function listChats(): any[] {
  return all<any>("SELECT * FROM chats ORDER BY updated_at DESC");
}

export function getMessages(chatId: string): any[] {
  return all<any>("SELECT * FROM chat_messages WHERE chat_id = ? ORDER BY ts", [chatId]);
}

export function createChat(channelId: string | null, projectId: string | null, title: string): string {
  const id = "ch" + Date.now().toString(36);
  run("INSERT INTO chats (id, channel_id, project_id, title, session_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
    [id, channelId, projectId, title, null, Date.now(), Date.now()]);
  return id;
}

export function getChat(id: string): any {
  return get<any>("SELECT * FROM chats WHERE id = ?", [id]);
}
