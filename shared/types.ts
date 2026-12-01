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

// ------------------------------------------------------------------ Unity projects & recording

export interface ItemOption {
  key: string;
  label: string;
  type: "int" | "bool" | "text";
  value: string;          // default
  min: number;
  max: number;
}

export interface UnityItem {
  id: string;
  number: number;
  title: string;
  maxDuration: number;
  /** the project's own guess of the length (seconds), used before the first recording */
  expected: number | null;
  options: ItemOption[];
  /** average real length (seconds) measured in earlier recordings, null if never recorded */
  avgDuration: number | null;
}

export interface RecordSettings {
  order: string[];        // item ids in video order
  width: number;
  height: number;
  fps: number;
  bitrateMbps: number;    // 0 = encoder "High" preset
  audio: boolean;
  outputDir: string;
  /** per item: option key -> value */
  options: Record<string, Record<string, string>>;
}

export interface UnityProject {
  id: string;
  path: string;
  name: string;
  unityVersion: string;
  editorPath: string;
  editorFound: boolean;
  /** the Creator Studio bridge script answered (manifest present) */
  bridge: boolean;
  unityOpen: boolean;
  /** compilation: several items in one video (simulations); single: one item (a film) per video */
  mode: "compilation" | "single";
  items: UnityItem[];
  defaultOrder: string[];
  settings: RecordSettings;
  addedAt: number;
}

export interface Crop { cx: number; cy: number; half: number }

export interface Chapter {
  id: string;
  title: string;
  stat: string;
  start: number;
  finish: number;
  end: number;
  maxDuration: number;
  startFrame: string;   // absolute paths ("" if none)
  endFrame: string;
  crop: Crop;
}

export interface VideoMeta { title: string; description: string; tags: string[] }

/** What the project suggests for the thumbnail and the title (written by its bridge). */
export interface RecordingHints {
  layout: "split" | "single";
  left: string;
  right: string;
  titles: string[];
  tags: string[];
}

export type RecordingState = "running" | "done" | "error" | "cancelled";

export interface Recording {
  id: string;
  projectId: string;
  projectName: string;
  createdAt: number;
  state: RecordingState;
  error: string;
  folder: string;
  video: string;
  videoBytes: number;
  durationSec: number;
  chapters: Chapter[];
  thumbnail: string;
  meta: VideoMeta | null;
  slotId: string | null;
  settings: RecordSettings;
  hints: RecordingHints | null;
}

export type JobStage = "launching" | "waiting" | "preparing" | "recording" | "finalizing" | "done" | "error" | "cancelled";

export interface JobProgress {
  recordingId: string;
  projectId: string;
  stage: JobStage;
  message: string;
  index: number;
  total: number;
  items: { id: string; title: string; state: "pending" | "active" | "done"; seconds: number; progress: number }[];
  overall: number;      // 0..1
  etaSec: number | null;
  elapsedSec: number;
  videoSec: number;
  speed: number;        // video seconds per real second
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

  listProjects(): Promise<UnityProject[]>;
  addProject(): Promise<{ ok: boolean; project?: UnityProject; error?: string }>;
  removeProject(id: string): Promise<void>;
  refreshProject(id: string): Promise<UnityProject | null>;
  saveProjectSettings(id: string, s: RecordSettings): Promise<UnityProject | null>;
  chooseEditor(id: string): Promise<UnityProject | null>;
  chooseOutputDir(id: string): Promise<UnityProject | null>;
  openInUnity(id: string): Promise<{ ok: boolean; error?: string }>;

  startRecording(projectId: string): Promise<{ ok: boolean; error?: string }>;
  cancelRecording(): Promise<void>;
  getJob(): Promise<JobProgress | null>;
  onJob(cb: (j: JobProgress | null) => void): () => void;

  listRecordings(projectId?: string): Promise<Recording[]>;
  deleteRecording(id: string, deleteFiles: boolean): Promise<void>;
  openPath(p: string): Promise<void>;
  showInFolder(p: string): Promise<void>;
  readImage(p: string): Promise<string | null>;
  saveThumbnail(recordingId: string, dataUrl: string): Promise<{ ok: boolean; path?: string; error?: string }>;
  saveMeta(recordingId: string, meta: VideoMeta): Promise<void>;
  attachSlot(recordingId: string, slotId: string | null): Promise<void>;
  /** the description template saved for this project (null = not customised) */
  getMetaTemplate(projectId: string): Promise<string | null>;
  setMetaTemplate(projectId: string, t: string): Promise<void>;
}
