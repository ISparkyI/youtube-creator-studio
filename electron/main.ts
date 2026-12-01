import path from "node:path";
import fs from "node:fs";
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, nativeImage, shell, Tray, nativeTheme } from "electron";
import { autoUpdater } from "electron-updater";
import { openDb, flush, getSetting, setSetting } from "./db";
import { getApiKey, setApiKey } from "./secrets";
import * as yt from "./youtube";
import * as cal from "./calendar";
import * as unity from "./unity";
import * as rec from "./recorder";
import * as claude from "./claude";
import * as assistant from "./assistant";
import * as google from "./google";
import * as uploads from "./uploads";
import * as pipeline from "./pipeline";
import type { Settings, UpdateState, Theme, RecordSettings, VideoMeta } from "../shared/types";

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let updateState: UpdateState = { status: "idle" };

const isDev = !!process.env.VITE_DEV_SERVER_URL;
// test hooks (used only by automated UI checks)
if (process.env.CS_USERDATA) app.setPath("userData", process.env.CS_USERDATA);

// ------------------------------------------------------------------ settings

function readSettings(): Settings {
  return {
    theme: (getSetting("theme") as Theme) || "dark",
    hasApiKey: !!getApiKey(),
    refreshHours: Number(getSetting("refreshHours") || 6),
    notifications: getSetting("notifications") !== "0",
    launchAtLogin: getSetting("launchAtLogin") === "1",
    minimizeToTray: getSetting("minimizeToTray") !== "0",
    claudeCommands: getSetting("claudeCommands") !== "0",
  };
}

function writeSettings(patch: Partial<Settings>): Settings {
  if (patch.theme) setSetting("theme", patch.theme);
  if (patch.refreshHours != null) setSetting("refreshHours", String(Math.max(1, patch.refreshHours)));
  if (patch.notifications != null) setSetting("notifications", patch.notifications ? "1" : "0");
  if (patch.claudeCommands != null) setSetting("claudeCommands", patch.claudeCommands ? "1" : "0");
  if (patch.minimizeToTray != null) setSetting("minimizeToTray", patch.minimizeToTray ? "1" : "0");
  if (patch.launchAtLogin != null) {
    setSetting("launchAtLogin", patch.launchAtLogin ? "1" : "0");
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: patch.launchAtLogin });
  }
  const s = readSettings();
  nativeTheme.themeSource = s.theme;
  return s;
}

// ------------------------------------------------------------------ window

function iconPath(): string {
  return app.isPackaged ? path.join(process.resourcesPath, "icon.png") : path.join(__dirname, "../build/icon.png");
}

function createWindow(): void {
  const s = readSettings();
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: "Creator Studio",
    backgroundColor: s.theme === "dark" ? "#0d0f14" : "#f5f6f8",
    icon: iconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.once("ready-to-show", () => win?.show());
  win.on("close", (e) => {
    if (!quitting && rec.current() && ["launching", "waiting", "preparing", "recording", "finalizing"].includes(rec.current()!.stage) && !readSettings().minimizeToTray) {
      const c = dialog.showMessageBoxSync(win!, { type: "warning", buttons: ["Залишити", "Закрити все одно"], defaultId: 0, message: "Іде запис відео. Якщо закрити програму, Unity допише відео, але програма його не побачить." });
      if (c === 0) { e.preventDefault(); return; }
    }
    if (!quitting && readSettings().minimizeToTray && tray) {
      e.preventDefault();
      win?.hide();
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
  if (isDev) win.loadURL(process.env.VITE_DEV_SERVER_URL!);
  else win.loadFile(path.join(__dirname, "../dist/index.html"));
}

function createTray(): void {
  try {
    const img = nativeImage.createFromPath(iconPath()).resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.setToolTip("Creator Studio");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Відкрити", click: () => { win?.show(); win?.focus(); } },
      { type: "separator" },
      { label: "Вийти", click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on("click", () => { win?.show(); win?.focus(); });
  } catch { tray = null; }
}

/** Renders the default thumbnail of a recording in a hidden window (same drawing code as the editor). */
const thumbWaiters = new Map<string, (r: { ok: boolean; error?: string }) => void>();
function renderThumbHidden(recordingId: string): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const w = new BrowserWindow({
      show: false, width: 1400, height: 900,
      webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false },
    });
    const done = (r: { ok: boolean; error?: string }) => { clearTimeout(timer); thumbWaiters.delete(recordingId); if (!w.isDestroyed()) w.destroy(); resolve(r); };
    const timer = setTimeout(() => done({ ok: false, error: "минуло 60 секунд" }), 60e3);
    thumbWaiters.set(recordingId, done);
    const hash = `autothumb=${encodeURIComponent(recordingId)}`;
    if (isDev) void w.loadURL(`${process.env.VITE_DEV_SERVER_URL!}#${hash}`);
    else void w.loadFile(path.join(__dirname, "../dist/index.html"), { hash });
  });
}

function send(channel: string, payload: unknown): void {
  win?.webContents.send(channel, payload);
}

// ------------------------------------------------------------------ background jobs

async function refreshAll(): Promise<{ ok: boolean; error?: string }> {
  if (!getApiKey()) return { ok: false, error: "Немає ключа YouTube API." };
  let error: string | undefined;
  for (const c of yt.listChannels()) {
    try { await yt.syncChannel(c.id); }
    catch (e) { error = yt.errorMessage(e); }
  }
  setSetting("lastRefreshAll", String(Date.now()));
  send("data-changed", "channels");
  return { ok: !error, error };
}

function tick(): void {
  // reminders
  if (readSettings().notifications && Notification.isSupported()) {
    for (const { slot, pattern } of cal.dueReminders(Date.now())) {
      const when = new Date(slot.ts).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" });
      const n = new Notification({
        title: pattern.kind === "short" ? "Час викладати шортс" : "Час викладати відео",
        body: `${pattern.name}${slot.title ? " — " + slot.title : ""} · о ${when}`,
        icon: iconPath(),
      });
      n.on("click", () => { win?.show(); win?.focus(); send("navigate", "calendar"); });
      n.show();
      cal.markNotified(slot);
    }
  }
  // periodic channel refresh
  const last = Number(getSetting("lastRefreshAll") || 0);
  if (Date.now() - last > readSettings().refreshHours * 3600e3 && yt.listChannels().length) void refreshAll();
}

// ------------------------------------------------------------------ updates

function setupUpdater(): void {
  const push = (s: UpdateState) => { updateState = s; send("update", s); };
  if (!app.isPackaged) { push({ status: "dev", message: "Оновлення працюють лише у встановленій версії." }); return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("checking-for-update", () => push({ status: "checking" }));
  autoUpdater.on("update-available", (i) => push({ status: "downloading", version: i.version, progress: 0 }));
  autoUpdater.on("download-progress", (p) => push({ ...updateState, status: "downloading", progress: p.percent }));
  autoUpdater.on("update-not-available", () => push({ status: "none" }));
  autoUpdater.on("update-downloaded", (i) => push({ status: "ready", version: i.version }));
  autoUpdater.on("error", (e) => push({ status: "error", message: String(e?.message || e) }));
  autoUpdater.checkForUpdates().catch(() => undefined);
  setInterval(() => autoUpdater.checkForUpdates().catch(() => undefined), 4 * 3600e3);
}

// ------------------------------------------------------------------ IPC

function registerIpc(): void {
  ipcMain.handle("app:info", () => ({ version: app.getVersion(), dataPath: app.getPath("userData") }));
  ipcMain.handle("settings:get", () => readSettings());
  ipcMain.handle("settings:set", (_e, patch: Partial<Settings>) => writeSettings(patch));
  ipcMain.handle("settings:apiKey", async (_e, key: string) => {
    setApiKey(key);
    if (!key.trim()) return { ok: true };
    try {
      // cheap validity check (1 quota unit)
      const r = await fetch(`https://www.googleapis.com/youtube/v3/channels?part=id&forHandle=@YouTube&key=${encodeURIComponent(key.trim())}`);
      if (!r.ok) {
        const b: any = await r.json().catch(() => ({}));
        return { ok: false, error: b?.error?.message || `Помилка ${r.status}` };
      }
      return { ok: true };
    } catch (e) { return { ok: false, error: yt.errorMessage(e) }; }
  });

  ipcMain.handle("channels:list", () => yt.listChannels());
  ipcMain.handle("channels:add", async (_e, link: string) => {
    try { const channel = await yt.addChannel(link); send("data-changed", "channels"); return { ok: true, channel }; }
    catch (e) { return { ok: false, error: yt.errorMessage(e) }; }
  });
  ipcMain.handle("channels:remove", (_e, id: string) => { yt.removeChannel(id); send("data-changed", "channels"); });
  ipcMain.handle("channels:own", (_e, id: string, own: boolean) => { yt.setOwn(id, own); send("data-changed", "channels"); });
  ipcMain.handle("channels:refresh", async (_e, id: string) => {
    try { await yt.syncChannel(id); send("data-changed", "channels"); return { ok: true }; }
    catch (e) { return { ok: false, error: yt.errorMessage(e) }; }
  });
  ipcMain.handle("channels:refreshAll", () => refreshAll());
  ipcMain.handle("channels:detail", (_e, id: string) => yt.channelDetail(id));

  ipcMain.handle("patterns:list", () => cal.listPatterns());
  ipcMain.handle("patterns:save", (_e, p) => { cal.savePattern(p); send("data-changed", "calendar"); return cal.listPatterns(); });
  ipcMain.handle("patterns:delete", (_e, id: string) => { cal.deletePattern(id); send("data-changed", "calendar"); return cal.listPatterns(); });
  ipcMain.handle("slots:list", (_e, from: number, to: number) => cal.listSlots(from, to));
  ipcMain.handle("slots:update", (_e, s) => { cal.updateSlot(s); send("data-changed", "calendar"); });

  // ---- Unity projects & recording
  ipcMain.handle("projects:list", () => unity.listProjects());
  ipcMain.handle("projects:add", async () => {
    const r = await dialog.showOpenDialog(win!, { title: "Папка проєкту Unity", properties: ["openDirectory"] });
    if (r.canceled || !r.filePaths[0]) return { ok: false };
    try { const project = unity.addProject(r.filePaths[0]); send("data-changed", "projects"); return { ok: true, project }; }
    catch (e: any) { return { ok: false, error: String(e?.message || e) }; }
  });
  ipcMain.handle("projects:remove", (_e, id: string) => { unity.removeProject(id); send("data-changed", "projects"); });
  ipcMain.handle("projects:refresh", (_e, id: string) => unity.getProject(id));
  ipcMain.handle("projects:reload", async (_e, id: string) => {
    const p = unity.getProject(id);
    if (!p) return { ok: false, errors: [], message: "Проєкт не знайдено" };
    if (!p.unityOpen) return { ok: true, errors: [], message: "Unity закритий: список оновлено з останнього запуску. Нові скрипти підтягнуться, щойно Unity відкриє проєкт.", closed: true };
    const r = await unity.refreshInUnity(p);
    send("data-changed", "projects");
    return r;
  });
  ipcMain.handle("projects:settings", (_e, id: string, s: RecordSettings) => { unity.saveSettings(id, s); return unity.getProject(id); });
  ipcMain.handle("projects:editor", async (_e, id: string) => {
    const r = await dialog.showOpenDialog(win!, {
      title: "Unity.exe потрібної версії", properties: ["openFile"],
      filters: process.platform === "win32" ? [{ name: "Unity", extensions: ["exe"] }] : [],
    });
    if (!r.canceled && r.filePaths[0]) unity.setEditorPath(id, r.filePaths[0]);
    return unity.getProject(id);
  });
  ipcMain.handle("projects:outputDir", async (_e, id: string) => {
    const p = unity.getProject(id);
    if (!p) return null;
    const r = await dialog.showOpenDialog(win!, { title: "Куди зберігати відео", defaultPath: p.settings.outputDir, properties: ["openDirectory", "createDirectory"] });
    if (!r.canceled && r.filePaths[0]) unity.saveSettings(id, { ...p.settings, outputDir: r.filePaths[0] });
    return unity.getProject(id);
  });
  ipcMain.handle("projects:open", (_e, id: string) => {
    const p = unity.getProject(id);
    return p ? rec.openInUnity(p) : { ok: false, error: "Проєкт не знайдено" };
  });
  ipcMain.handle("record:start", (_e, id: string) => {
    const p = unity.getProject(id);
    return p ? rec.start(p) : { ok: false, error: "Проєкт не знайдено" };
  });
  ipcMain.handle("record:cancel", () => rec.cancel());
  ipcMain.handle("record:job", () => rec.current());
  ipcMain.handle("recordings:list", (_e, projectId?: string) => rec.listRecordings(projectId));
  ipcMain.handle("recordings:delete", (_e, id: string, files: boolean) => { rec.deleteRecording(id, files); send("data-changed", "recordings"); });
  ipcMain.handle("recordings:thumbnail", (_e, id: string, dataUrl: string) => {
    try { const p = rec.saveThumbnail(id, dataUrl); send("data-changed", "recordings"); return { ok: true, path: p }; }
    catch (e: any) { return { ok: false, error: String(e?.message || e) }; }
  });
  ipcMain.handle("recordings:meta", (_e, id: string, meta: VideoMeta) => { rec.saveMeta(id, meta); send("data-changed", "recordings"); });
  ipcMain.handle("recordings:slot", (_e, id: string, slotId: string | null) => {
    const r = rec.getRecording(id);
    if (!r) return;
    rec.setSlot(id, slotId);
    if (slotId) {
      const ts = Number(slotId.split("|")[1]);
      const slot = cal.listSlots(ts - 1, ts + 1).find((s) => s.id === slotId);
      if (slot) cal.updateSlot({ ...slot, status: slot.status === "published" ? slot.status : "ready", title: slot.title || r.meta?.title || `Відео ${r.projectName}` });
    }
    send("data-changed", "recordings");
    send("data-changed", "calendar");
  });
  ipcMain.handle("meta:template:get", (_e, projectId: string) => getSetting(`metaTemplate:${projectId}`) ?? (getSetting("metaTemplate") || null));
  ipcMain.handle("meta:template:set", (_e, projectId: string, t: string) => setSetting(`metaTemplate:${projectId}`, t));
  ipcMain.handle("file:open", (_e, p: string) => { if (p && fs.existsSync(p)) void shell.openPath(p); });
  ipcMain.handle("file:show", (_e, p: string) => { if (p && fs.existsSync(p)) shell.showItemInFolder(p); });
  ipcMain.handle("file:image", (_e, p: string) => {
    try {
      if (!/\.(png|jpe?g)$/i.test(p)) return null;
      const b = fs.readFileSync(p);
      return `data:image/${/\.png$/i.test(p) ? "png" : "jpeg"};base64,${b.toString("base64")}`;
    } catch { return null; }
  });

  // ---- Google: sign-in, analytics, uploads
  const analyticsCache = new Map<string, { at: number; data: any }>();
  const wrap = async <T>(f: () => Promise<T>) => { try { return { ok: true, data: await f() }; } catch (e: any) { return { ok: false, error: String(e?.message || e) }; } };
  ipcMain.handle("google:config", () => google.getConfig());
  ipcMain.handle("google:config:set", (_e, id: string, secret: string | null) => google.setConfig(id, secret));
  ipcMain.handle("google:signin", async () => {
    try {
      const account = await google.signIn();
      // the channel shows up in Channels as "own"
      if (!yt.listChannels().some((c) => c.id === account.channelId)) {
        try { await yt.addChannel(account.channelId); } catch { /* no API key yet */ }
      }
      if (yt.listChannels().some((c) => c.id === account.channelId)) yt.setOwn(account.channelId, true);
      send("data-changed", "channels");
      win?.show(); win?.focus();
      return { ok: true, account };
    } catch (e: any) { return { ok: false, error: String(e?.message || e) }; }
  });
  ipcMain.handle("google:accounts", () => google.listAccounts());
  ipcMain.handle("google:remove", (_e, id: string) => google.removeAccount(id));
  ipcMain.handle("analytics:overview", (_e, channelId: string, range: any, force?: boolean) => wrap(async () => {
    const k = `${channelId}:${JSON.stringify(range)}`;
    const c = analyticsCache.get(k);
    if (c && !force && Date.now() - c.at < 30 * 60e3) return c.data;
    const data = await google.overview(channelId, range);
    analyticsCache.set(k, { at: Date.now(), data });
    return data;
  }));
  ipcMain.handle("analytics:video", (_e, channelId: string, videoId: string, publishedAt: number) => wrap(() => google.videoReport(channelId, videoId, publishedAt)));
  ipcMain.handle("uploads:start", (_e, p: any) => {
    try {
      const r = rec.getRecording(p.recordingId);
      if (!r || r.state !== "done" || !fs.existsSync(r.video)) return { ok: false, error: "Відеофайл не знайдено" };
      const job = uploads.enqueue({ ...p, file: r.video, fileBytes: fs.statSync(r.video).size, thumbnail: p.useThumbnail && r.thumbnail && fs.existsSync(r.thumbnail) ? r.thumbnail : "" });
      return { ok: true, job };
    } catch (e: any) { return { ok: false, error: String(e?.message || e) }; }
  });
  ipcMain.handle("uploads:cancel", (_e, id: string) => uploads.cancel(id));
  ipcMain.handle("uploads:list", () => uploads.list());

  // ---- production pipeline
  ipcMain.handle("pipeline:config", () => pipeline.getConfig());
  ipcMain.handle("pipeline:start", (_e, c: any) => pipeline.start(c));
  ipcMain.handle("pipeline:cancel", () => pipeline.cancel());
  ipcMain.handle("pipeline:state", () => pipeline.state());
  ipcMain.handle("pipeline:history", () => pipeline.history());
  ipcMain.handle("pipeline:instructions", (_e, id: string) => pipeline.getInstructions(id));
  ipcMain.handle("pipeline:instructions:set", (_e, id: string, t: string) => pipeline.setInstructions(id, t));
  ipcMain.on("autothumb:done", (_e, id: string, ok: boolean, error: string) => {
    const w = thumbWaiters.get(id);
    if (w) { thumbWaiters.delete(id); w({ ok, error }); }
  });

  // ---- Claude
  ipcMain.handle("claude:info", (_e, force?: boolean) => claude.detect(!!force));
  ipcMain.handle("claude:choose", async () => {
    const r = await dialog.showOpenDialog(win!, { title: "Де лежить claude (claude.exe / claude.cmd)", properties: ["openFile"] });
    return !r.canceled && r.filePaths[0] ? claude.setPath(r.filePaths[0]) : claude.detect();
  });
  ipcMain.handle("claude:limits", () => claude.getLimits());
  ipcMain.handle("claude:limits:refresh", () => assistant.refreshLimits());
  ipcMain.handle("claude:statusline", () => claude.statusLineInstalled());
  ipcMain.handle("claude:statusline:set", (_e, on: boolean) => (on ? claude.installStatusLine() : claude.uninstallStatusLine()));
  ipcMain.handle("chats:list", () => assistant.listChats());
  ipcMain.handle("chats:create", (_e, channelId: string | null, projectId: string | null) => assistant.createChat(channelId, projectId));
  ipcMain.handle("chats:update", (_e, id: string, patch: any) => assistant.updateChat(id, patch));
  ipcMain.handle("chats:delete", (_e, id: string) => assistant.deleteChat(id));
  ipcMain.handle("chats:messages", (_e, id: string) => assistant.messages(id));
  ipcMain.handle("chats:send", (_e, id: string, text: string, mode: "chat" | "project", files?: string[]) => assistant.send(id, text, mode, files || []));
  ipcMain.handle("files:pick", async () => {
    const r = await dialog.showOpenDialog(win!, { title: "Файли для Claude", properties: ["openFile", "multiSelections"] });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle("files:temp", (_e, name: string, dataUrl: string) => {
    const m = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
    if (!m) return "";
    const dir = path.join(app.getPath("temp"), "creator-studio-paste");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${Date.now().toString(36)}-${name.replace(/[^\w.\-]+/g, "_") || "paste.png"}`);
    fs.writeFileSync(file, Buffer.from(m[2], "base64"));
    return file;
  });
  ipcMain.handle("chats:cancel", (_e, id: string) => assistant.cancel(id));
  ipcMain.handle("memory:get", (_e, key: string) => claude.readMemory(key));
  ipcMain.handle("memory:set", (_e, key: string, text: string) => claude.writeMemory(key, text));
  ipcMain.handle("memory:open", (_e, key: string) => { claude.readMemory(key); void shell.openPath(claude.memoryDir(key)); });

  ipcMain.handle("update:check", () => { if (app.isPackaged) autoUpdater.checkForUpdates().catch(() => undefined); });
  ipcMain.handle("update:install", () => { quitting = true; autoUpdater.quitAndInstall(); });
  ipcMain.handle("update:state", () => updateState);
  ipcMain.handle("open:external", (_e, url: string) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
  });
}

// ------------------------------------------------------------------ automated screenshots (dev only)

async function captureShots(dir: string): Promise<void> {
  const fs = await import("node:fs");
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await wait(3000);
  for (const theme of ["dark", "light"] as const) {
    writeSettings({ theme });
    win?.reload();
    await wait(2500);
    for (const page of ["dashboard", "channels", "calendar", "settings", "projects"]) {
      send("navigate", page);
      await wait(1200);
      const img = await win!.webContents.capturePage();
      fs.writeFileSync(path.join(dir, `${theme}-${page}.png`), img.toPNG());
    }
  }
  // channel detail page
  await win!.webContents.executeJavaScript(`document.querySelector('.nav-item:nth-of-type(2)')?.click()`);
  await wait(800);
  await win!.webContents.executeJavaScript(`document.querySelector('.channel-card')?.click()`);
  await wait(1500);
  fs.writeFileSync(path.join(dir, `light-channel.png`), (await win!.webContents.capturePage()).toPNG());
  quitting = true;
  app.quit();
}

/** End-to-end check with a fake Unity (CS_FAKE_UNITY): connect project, record, open the editors, screenshot. */
async function e2e(dir: string, projectPath: string): Promise<void> {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name: string) => fs.writeFileSync(path.join(dir, name + ".png"), (await win!.webContents.capturePage()).toPNG());
  const js = (code: string) => win!.webContents.executeJavaScript(code);
  await wait(2500);
  const p = unity.addProject(projectPath);
  rec.openInUnity(p);                       // fake bridge writes its manifest
  if (process.env.CS_E2E_OPTS) {
    await wait(2500);
    const cur = unity.getProject(p.id)!;
    unity.saveSettings(p.id, { ...cur.settings, options: JSON.parse(process.env.CS_E2E_OPTS) });
  }
  for (const theme of ["dark", "light"] as const) {
    writeSettings({ theme });
    win?.reload();
    await wait(3000);
    send("navigate", "projects");
    await wait(2500);
    await shot(`${theme}-projects`);
    if (theme === "light") break;
    await js(`document.querySelector('[data-test=record]').click()`);
    await wait(9000);
    await shot(`${theme}-recording`);
    for (let i = 0; i < 120 && rec.current()?.stage !== "done"; i++) await wait(1000);
    await wait(1500);
    await shot(`${theme}-done`);
    await js(`document.querySelector('[data-test=open-thumb]').click()`);
    await wait(2500);
    await shot(`${theme}-thumbnail`);
    await js(`document.querySelector('[data-test=save-thumb]').click()`);
    await wait(1500);
    await js(`document.querySelector('.modal-back').click()`);
    await wait(500);
    await js(`document.querySelector('[data-test=open-meta]').click()`);
    await wait(1500);
    await shot(`${theme}-meta`);
    await js(`document.querySelector('.modal-back').click()`);
    await wait(500);
  }
  fs.writeFileSync(path.join(dir, "recordings.json"), JSON.stringify(rec.listRecordings(), null, 2));
  quitting = true;
  flush();
  app.quit();
}

/** Stage 3–5 end-to-end check with fake Claude, fake Google and a fake Unity bridge already running. */
async function e2eFull(dir: string, projectPath: string): Promise<void> {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name: string) => fs.writeFileSync(path.join(dir, name + ".png"), (await win!.webContents.capturePage()).toPNG());
  const js = (code: string) => win!.webContents.executeJavaScript(code);
  const go = async (page: string, ms = 2500) => { send("navigate", page); await wait(ms); };
  const out: Record<string, unknown> = {};
  await wait(2500);
  const p = unity.addProject(projectPath);
  google.setConfig("test-client.apps.googleusercontent.com", "test-secret");
  out.signIn = await google.signIn().then((a) => a.title).catch((e) => "ERR " + e.message);
  writeSettings({ theme: "dark" });
  win?.reload();
  await wait(3000);
  await go("settings");
  await shot("full-settings");
  await go("assistant");
  await js(`(() => { const t = document.querySelector('[data-test=chat-input]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, 'Проаналізуй мої останні відео'); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await wait(300);
  await js(`document.querySelector('[data-test=chat-send]').click()`);
  await wait(6000);
  await shot("full-assistant");
  await go("analytics", 4000);
  await shot("full-analytics");
  await js(`document.querySelector('[data-test=range-all]').click()`);
  await wait(3500);
  await shot("full-analytics-all");
  if (process.env.CS_E2E_QUICK) {
    {
      const c = assistant.createChat(null, null);
      assistant.send(c.id, "Що на скріні?", "chat", ["/home/claude/test/frame_end.png", "/tmp/fakeproj/ProjectSettings/ProjectVersion.txt"]);
      await go("assistant", 500);
      await wait(4000);
      await shot("full-attach");
      out.attachChat = assistant.messages(c.id);
      const c2 = assistant.createChat(null, null);
      assistant.send(c2.id, "зроби превʼю з 3 BALLS", "chat");
      await wait(500);
      send("navigate", "dashboard"); await wait(500); send("navigate", "assistant");
      await wait(4000);
      await shot("full-thumb-chat");
      out.thumbChat = assistant.messages(c2.id);
    }
    await go("projects", 3000);
    await js(`document.querySelector('[data-test=reload-project]').click()`);
    await wait(1500);
    await shot("full-reload-busy");
    await wait(6000);
    await shot("full-reload-done");
    // drag the 5th row above the 2nd
    await js(`(() => {
      const rows = document.querySelectorAll('.item-list .item-row');
      const src = rows[4], dst = rows[1];
      const dt = new DataTransfer();
      const r = dst.getBoundingClientRect();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      return new Promise((ok) => setTimeout(() => {
        dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientY: r.top + 2 }));
        setTimeout(() => { dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientY: r.top + 2 })); ok(1); }, 100);
      }, 100));
    })()`);
    await wait(1500);
    await shot("full-drag-done");
    out.order = unity.getProject(p.id)?.settings.order;
    cal.savePattern({ id: "pt-every", name: "Через день", channelId: null, kind: "long", weekdays: [], everyDays: 2, times: ["12:00", "18:00"],
      startDate: new Date().toISOString().slice(0, 10), color: "#22c55e", remindMinutes: 60, active: true });
    out.everySlots = cal.listSlots(Date.now() - 86400e3, Date.now() + 8 * 86400e3).filter((x) => x.patternId === "pt-every").map((x) => new Date(x.ts).toString().slice(0, 21));
    await go("calendar", 2500);
    await shot("full-calendar-every");
    await js(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Новий'))?.click()`);
    await wait(600);
    await js(`document.querySelector('[data-test=every-mode]')?.click()`);
    await wait(1000);
    await shot("full-pattern-every");
    fs.writeFileSync(path.join(dir, "full.json"), JSON.stringify(out, null, 2));
    quitting = true; flush(); app.quit(); return;
  }
  await js(`document.querySelector('tr.clickable')?.click()`);
  await wait(2500);
  await shot("full-retention");
  await js(`document.querySelector('.modal-back')?.click()`);
  await go("dashboard");
  await shot("full-dashboard");
  const acc = google.listAccounts()[0];
  out.pipelineStart = pipeline.start({
    projectId: p.id, channelId: null, claude: true, prompt: "Зроби 1 нову симуляцію", onlyNew: true, record: true, newSeed: true,
    thumbnail: true, meta: true, metaWithClaude: true, upload: true, uploadChannelId: acc?.channelId || "", privacy: "private",
    schedule: "now", madeForKids: false, categoryId: "24",
  });
  await go("pipeline");
  await wait(9000);
  await shot("full-pipeline-running");
  for (let i = 0; i < 180 && pipeline.state()?.state === "running"; i++) await wait(1000);
  await wait(1500);
  await shot("full-pipeline-done");
  out.pipeline = pipeline.state();
  out.uploads = uploads.list();
  out.recordings = rec.listRecordings();
  out.limits = claude.getLimits();
  out.chats = assistant.listChats().map((c) => ({ ...c, messages: assistant.messages(c.id) }));
  fs.writeFileSync(path.join(dir, "full.json"), JSON.stringify(out, null, 2));
  quitting = true;
  flush();
  app.quit();
}

// ------------------------------------------------------------------ lifecycle

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => { win?.show(); win?.focus(); });
  app.setAppUserModelId("com.creatorstudio.app"); // needed for Windows notifications
  app.whenReady().then(async () => {
    await openDb();
    nativeTheme.themeSource = readSettings().theme;
    registerIpc();
    assistant.init((e) => send("chat-event", e));
    pipeline.init((r) => send("pipeline", r), renderThumbHidden);
    uploads.init((u) => send("upload", u), (u) => {
      send("data-changed", "calendar");
      if (!Notification.isSupported()) return;
      new Notification({
        title: u.state === "done" ? "Відео на YouTube" : u.state === "cancelled" ? "Завантаження скасовано" : "Завантаження не вдалось",
        body: u.state === "done" ? `${u.params.title}${u.params.publishAt ? " · заплановано" : ""}${u.warning ? " · " + u.warning : ""}` : u.error,
        icon: iconPath(),
      }).show();
    });
    claude.onLimitsChange((l) => send("limits", l));
    claude.watchStatusLine();
    rec.init((j) => send("job", j), (r) => {
      send("data-changed", "recordings");
      if (!Notification.isSupported()) return;
      const n = new Notification({
        title: r.state === "done" ? "Відео записане" : r.state === "cancelled" ? "Запис зупинено" : "Запис не вдався",
        body: r.state === "done" ? `${r.projectName}: ${r.chapters.length} симуляцій, ${Math.round(r.durationSec / 60)} хв` : r.error,
        icon: iconPath(),
      });
      n.on("click", () => { win?.show(); win?.focus(); send("navigate", "projects"); });
      n.show();
    });
    createWindow();
    createTray();
    setupUpdater();
    if (process.env.CS_E2E_FULL) void e2eFull(process.env.CS_E2E_FULL, process.env.CS_E2E_PROJECT || "");
    else if (process.env.CS_E2E) void e2e(process.env.CS_E2E, process.env.CS_E2E_PROJECT || "");
    else if (process.env.CS_SHOTS) void captureShots(process.env.CS_SHOTS);
    else { setTimeout(tick, 5000); setInterval(tick, 60e3); }
  });
  app.on("before-quit", () => { quitting = true; flush(); });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
