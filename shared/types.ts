// Types shared by the main process and the UI.

export type Theme = "dark" | "light";

export interface Channel {
  id: string;
  title: string;
  handle: string;
  thumbnail: string;
  url: string;
  subscribers: number;
  views: number;
  videoCount: number;
  hiddenSubscribers: boolean;
  addedAt: number;
  lastSync: number;
  own: boolean;
  /** subscribers gained over the last ~24h / ~7d (null until enough history) */
  subs24h: number | null;
  views24h: number | null;
  views7d: number | null;
}

export interface Video {
  id: string;
  channelId: string;
  title: string;
  publishedAt: number;
  durationSec: number;
  thumbnail: string;
  views: number;
  likes: number;
  comments: number;
  isShort: boolean;
  /** views per hour, measured between the two latest snapshots (or since publishing) */
  vph: number;
  /** how many times better than the channel median */
  outlier: number;
}

export interface ChannelSnapshot {
  ts: number;
  subscribers: number;
  views: number;
  videoCount: number;
}

export interface ChannelDetail {
  channel: Channel;
  videos: Video[];
  history: ChannelSnapshot[];
}

export type SlotStatus = "planned" | "in_progress" | "ready" | "published" | "skipped";
export type ContentKind = "long" | "short";

export interface Pattern {
  id: string;
  name: string;
  channelId: string | null;
  kind: ContentKind;
  /** 0 = Sunday ... 6 = Saturday */
  weekdays: number[];
  /** "HH:MM" local time */
  times: string[];
  startDate: string; // YYYY-MM-DD
  color: string;
  remindMinutes: number;
  active: boolean;
}

export interface Slot {
  id: string;          // patternId|timestamp
  patternId: string;
  ts: number;          // local time as epoch ms
  status: SlotStatus;
  title: string;
  note: string;
}

export interface Settings {
  theme: Theme;
  hasApiKey: boolean;
  refreshHours: number;
  notifications: boolean;
  launchAtLogin: boolean;
  minimizeToTray: boolean;
}

export interface UpdateState {
  status: "idle" | "checking" | "available" | "downloading" | "ready" | "none" | "error" | "dev";
  version?: string;
  progress?: number;
  message?: string;
}

export interface AppInfo {
  version: string;
  dataPath: string;
}

export interface Api {
  getInfo(): Promise<AppInfo>;
  getSettings(): Promise<Settings>;
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  setApiKey(key: string): Promise<{ ok: boolean; error?: string }>;

  listChannels(): Promise<Channel[]>;
  addChannel(link: string): Promise<{ ok: boolean; channel?: Channel; error?: string }>;
  removeChannel(id: string): Promise<void>;
  setChannelOwn(id: string, own: boolean): Promise<void>;
  refreshChannel(id: string): Promise<{ ok: boolean; error?: string }>;
  refreshAll(): Promise<{ ok: boolean; error?: string }>;
  getChannelDetail(id: string): Promise<ChannelDetail | null>;

  listPatterns(): Promise<Pattern[]>;
  savePattern(p: Pattern): Promise<Pattern[]>;
  deletePattern(id: string): Promise<Pattern[]>;
  listSlots(fromTs: number, toTs: number): Promise<Slot[]>;
  updateSlot(slot: Slot): Promise<void>;

  checkForUpdates(): Promise<void>;
  installUpdate(): Promise<void>;
  onUpdate(cb: (s: UpdateState) => void): () => void;
  onDataChanged(cb: (what: string) => void): () => void;
  openExternal(url: string): Promise<void>;
}
