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

  listProjects: () => ipcRenderer.invoke("projects:list"),
  addProject: () => ipcRenderer.invoke("projects:add"),
  removeProject: (id) => ipcRenderer.invoke("projects:remove", id),
  refreshProject: (id) => ipcRenderer.invoke("projects:refresh", id),
  saveProjectSettings: (id, s) => ipcRenderer.invoke("projects:settings", id, s),
  chooseEditor: (id) => ipcRenderer.invoke("projects:editor", id),
  chooseOutputDir: (id) => ipcRenderer.invoke("projects:outputDir", id),
  openInUnity: (id) => ipcRenderer.invoke("projects:open", id),
  startRecording: (id) => ipcRenderer.invoke("record:start", id),
  cancelRecording: () => ipcRenderer.invoke("record:cancel"),
  getJob: () => ipcRenderer.invoke("record:job"),
  onJob: on("job"),
  listRecordings: (pid) => ipcRenderer.invoke("recordings:list", pid),
  deleteRecording: (id, files) => ipcRenderer.invoke("recordings:delete", id, files),
  openPath: (p) => ipcRenderer.invoke("file:open", p),
  showInFolder: (p) => ipcRenderer.invoke("file:show", p),
  readImage: (p) => ipcRenderer.invoke("file:image", p),
  saveThumbnail: (id, d) => ipcRenderer.invoke("recordings:thumbnail", id, d),
  saveMeta: (id, m) => ipcRenderer.invoke("recordings:meta", id, m),
  attachSlot: (id, s) => ipcRenderer.invoke("recordings:slot", id, s),
  getMetaTemplate: (pid) => ipcRenderer.invoke("meta:template:get", pid),
  setMetaTemplate: (pid, t) => ipcRenderer.invoke("meta:template:set", pid, t),
};

contextBridge.exposeInMainWorld("api", api);
