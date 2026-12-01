import path from "node:path";
import { app, BrowserWindow, ipcMain, Menu, Notification, nativeImage, shell, Tray, nativeTheme } from "electron";
import { autoUpdater } from "electron-updater";
import { openDb, flush, getSetting, setSetting } from "./db";
import { getApiKey, setApiKey } from "./secrets";
import * as yt from "./youtube";
import * as cal from "./calendar";
import type { Settings, UpdateState, Theme } from "../shared/types";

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
    for (const page of ["dashboard", "channels", "calendar", "settings", "pipeline"]) {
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
    createWindow();
    createTray();
    setupUpdater();
    if (process.env.CS_SHOTS) void captureShots(process.env.CS_SHOTS);
    else { setTimeout(tick, 5000); setInterval(tick, 60e3); }
  });
  app.on("before-quit", () => { quitting = true; flush(); });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
