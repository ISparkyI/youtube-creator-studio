import { contextBridge, ipcRenderer } from "electron";
import type { Api } from "../shared/types";

const on = (channel: string) => (cb: (v: any) => void) => {
  const h = (_e: unknown, v: any) => cb(v);
  ipcRenderer.on(channel, h);
  return () => { ipcRenderer.removeListener(channel, h); };
};

const api: Api & { onNavigate(cb: (page: string) => void): () => void; getUpdateState(): Promise<any> } = {
  getInfo: () => ipcRenderer.invoke("app:info"),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (p) => ipcRenderer.invoke("settings:set", p),
  setApiKey: (k) => ipcRenderer.invoke("settings:apiKey", k),

  listChannels: () => ipcRenderer.invoke("channels:list"),
  addChannel: (l) => ipcRenderer.invoke("channels:add", l),
  removeChannel: (id) => ipcRenderer.invoke("channels:remove", id),
  setChannelOwn: (id, own) => ipcRenderer.invoke("channels:own", id, own),
  refreshChannel: (id) => ipcRenderer.invoke("channels:refresh", id),
  refreshAll: () => ipcRenderer.invoke("channels:refreshAll"),
  getChannelDetail: (id) => ipcRenderer.invoke("channels:detail", id),

  listPatterns: () => ipcRenderer.invoke("patterns:list"),
  savePattern: (p) => ipcRenderer.invoke("patterns:save", p),
  deletePattern: (id) => ipcRenderer.invoke("patterns:delete", id),
  listSlots: (f, t) => ipcRenderer.invoke("slots:list", f, t),
  updateSlot: (s) => ipcRenderer.invoke("slots:update", s),

  checkForUpdates: () => ipcRenderer.invoke("update:check"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  getUpdateState: () => ipcRenderer.invoke("update:state"),
  onUpdate: on("update"),
  onDataChanged: on("data-changed"),
  onNavigate: on("navigate"),
  openExternal: (u) => ipcRenderer.invoke("open:external", u),
};

contextBridge.exposeInMainWorld("api", api);
