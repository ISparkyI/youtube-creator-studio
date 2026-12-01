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
  };
}

function writeSettings(patch: Partial<Settings>): Settings {
  if (patch.theme) setSetting("theme", patch.theme);
  if (patch.refreshHours != null) setSetting("refreshHours", String(Math.max(1, patch.refreshHours)));
  if (patch.notifications != null) setSetting("notifications", patch.notifications ? "1" : "0");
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
    if (process.env.CS_E2E) void e2e(process.env.CS_E2E, process.env.CS_E2E_PROJECT || "");
    else if (process.env.CS_SHOTS) void captureShots(process.env.CS_SHOTS);
    else { setTimeout(tick, 5000); setInterval(tick, 60e3); }
  });
  app.on("before-quit", () => { quitting = true; flush(); });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
