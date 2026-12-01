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
  /** 0 = Sunday ... 6 = Saturday (used when everyDays is 0) */
  weekdays: number[];
  /** > 0: every N days counting from startDate (1 = daily, 2 = every other day); 0: by weekdays */
  everyDays: number;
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
  /** Claude may run commands (PowerShell, Python…) in Claude Code's auto mode, where a safety classifier checks each action */
  claudeCommands: boolean;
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
  /** items the app has already seen (new ones go to the top of the order) */
  known?: string[];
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

// ------------------------------------------------------------------ Claude

export interface ClaudeInfo { found: boolean; path: string; version: string; error: string }

export interface LimitWindow { pct: number; resetsAt: number }

export interface ClaudeLimits {
  fiveHour: LimitWindow | null;
  sevenDay: LimitWindow | null;
  updatedAt: number;
  /** "claude" (from a run) or "statusline" (captured from interactive Claude Code) */
  source: string;
}

export type ClaudeRunEvent =
  | { kind: "init"; sessionId: string; model: string }
  | { kind: "text"; text: string }
  | { kind: "tool"; name: string; label: string }
  | { kind: "tool-error"; text: string }
  | { kind: "done"; ok: boolean; error: string; sessionId: string; costUsd: number };

export interface Chat {
  id: string;
  channelId: string | null;
  projectId: string | null;
  title: string;
  updatedAt: number;
  busy: boolean;
}

export interface ChatAttachment { name: string; path: string; kind: "image" | "pdf" | "text" | "video" | "file"; size: number }

export interface ChatMessage {
  id: string;
  chatId: string;
  role: "user" | "assistant";
  text: string;
  attachments: ChatAttachment[];
  tools: string[];
  error: string;
  ts: number;
}

export type ChatMode = "chat" | "project";

export interface ChatEvent { chatId: string; event: ClaudeRunEvent }

// ------------------------------------------------------------------ Google: analytics & uploads

export interface GoogleConfig { clientId: string; hasSecret: boolean }

export interface GoogleAccount {
  channelId: string;
  title: string;
  thumbnail: string;
  scopes: string[];
  addedAt: number;
  error: string;
}

export interface Report { columns: string[]; rows: Record<string, any>[] }

export interface TopVideo {
  video: string;
  views: number;
  estimatedMinutesWatched: number;
  averageViewDuration: number;
  averageViewPercentage: number;
  likes: number;
  subscribersGained: number;
  title?: string;
  thumbnail?: string;
  publishedAt?: number;
  durationSec?: number;
}

export type AnalyticsRange =
  | { kind: "days"; days: number }
  | { kind: "all" }
  | { kind: "custom"; start: string; end: string };   // YYYY-MM-DD

export interface AnalyticsOverview {
  channelId: string;
  days: number;
  /** previous-period comparison exists (not for "all time") */
  hasPrevious: boolean;
  start: string;
  end: string;
  fetchedAt: number;
  totals: Record<string, number> | null;
  previous: Record<string, number> | null;
  daily: Record<string, any>[];
  revenue: Record<string, number> | null;
  revenueDaily: Record<string, any>[];
  revenueError: string;
  top: TopVideo[];
  traffic: Record<string, any>[];
  countries: Record<string, any>[];
  devices: Record<string, any>[];
  contentType: Record<string, any>[];
  errors: string[];
}

export interface VideoAnalytics {
  videoId: string;
  retention: Record<string, number>[];
  daily: Record<string, any>[];
  totals: Record<string, number> | null;
  error: string;
}

export type Privacy = "private" | "unlisted" | "public";

export interface UploadParams {
  recordingId: string;
  channelId: string;
  file: string;
  fileBytes: number;
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  privacy: Privacy;
  /** scheduled publishing (ms); the video stays private until then */
  publishAt: number | null;
  madeForKids: boolean;
  thumbnail: string;
  slotId: string | null;
}

export type UploadState = "queued" | "uploading" | "thumbnail" | "done" | "error" | "cancelled";

export interface UploadJob {
  id: string;
  recordingId: string;
  channelId: string;
  state: UploadState;
  progress: number;
  videoId: string;
  error: string;
  warning: string;
  params: UploadParams;
  createdAt: number;
  finishedAt: number;
  speed: number;
  etaSec: number | null;
}

// ------------------------------------------------------------------ production pipeline

export type PipelineStepId = "claude" | "compile" | "record" | "thumbnail" | "meta" | "upload";
export type StepState = "pending" | "running" | "done" | "error" | "skipped";

export interface PipelineConfig {
  projectId: string;
  /** whose memory and stats Claude uses */
  channelId: string | null;
  claude: boolean;
  prompt: string;
  /** compilation projects: record only the items Claude just added */
  onlyNew: boolean;
  record: boolean;
  /** single-film projects: a fresh random seed each run */
  newSeed: boolean;
  thumbnail: boolean;
  meta: boolean;
  metaWithClaude: boolean;
  upload: boolean;
  uploadChannelId: string;
  privacy: Privacy;
  schedule: "slot" | "now";
  madeForKids: boolean;
  categoryId: string;
}

export interface PipelineStep {
  id: PipelineStepId;
  title: string;
  state: StepState;
  progress: number;
  detail: string;
  startedAt: number;
  endedAt: number;
  estSec: number;
  log: string[];
}

export interface PipelineRun {
  id: string;
  config: PipelineConfig;
  state: "running" | "done" | "error" | "cancelled";
  steps: PipelineStep[];
  startedAt: number;
  endedAt: number;
  recordingId: string;
  videoId: string;
  overall: number;
  etaSec: number | null;
  error: string;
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
  /** Unity open: recompile and re-read the simulations; closed: re-read what the bridge wrote last. */
  reloadProject(id: string): Promise<{ ok: boolean; errors: string[]; message: string; closed?: boolean }>;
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

  googleConfig(): Promise<GoogleConfig>;
  setGoogleConfig(clientId: string, clientSecret: string | null): Promise<GoogleConfig>;
  googleSignIn(): Promise<{ ok: boolean; account?: GoogleAccount; error?: string }>;
  googleAccounts(): Promise<GoogleAccount[]>;
  googleRemove(channelId: string): Promise<void>;
  analytics(channelId: string, range: AnalyticsRange, force?: boolean): Promise<{ ok: boolean; data?: AnalyticsOverview; error?: string }>;
  videoAnalytics(channelId: string, videoId: string, publishedAt: number): Promise<{ ok: boolean; data?: VideoAnalytics; error?: string }>;
  startUpload(p: Omit<UploadParams, "file" | "fileBytes" | "thumbnail"> & { useThumbnail: boolean }): Promise<{ ok: boolean; job?: UploadJob; error?: string }>;
  cancelUpload(id: string): Promise<void>;
  listUploads(): Promise<UploadJob[]>;
  onUpload(cb: (u: UploadJob) => void): () => void;

  pipelineConfig(): Promise<PipelineConfig | null>;
  startPipeline(c: PipelineConfig): Promise<{ ok: boolean; error?: string }>;
  cancelPipeline(): Promise<void>;
  pipelineState(): Promise<PipelineRun | null>;
  pipelineHistory(): Promise<PipelineRun[]>;
  onPipeline(cb: (r: PipelineRun) => void): () => void;
  projectInstructions(projectId: string): Promise<string>;
  autoThumbDone(recordingId: string, ok: boolean, error: string): void;
  setProjectInstructions(projectId: string, text: string): Promise<void>;

  claudeInfo(force?: boolean): Promise<ClaudeInfo>;
  chooseClaude(): Promise<ClaudeInfo>;
  getLimits(): Promise<ClaudeLimits>;
  onLimits(cb: (l: ClaudeLimits) => void): () => void;
  refreshLimits(): Promise<{ ok: boolean; error?: string }>;
  statusLineState(): Promise<boolean>;
  setStatusLine(on: boolean): Promise<{ ok: boolean; error?: string }>;

  listChats(): Promise<Chat[]>;
  createChat(channelId: string | null, projectId: string | null): Promise<Chat>;
  updateChat(id: string, patch: { title?: string; channelId?: string | null; projectId?: string | null }): Promise<void>;
  deleteChat(id: string): Promise<void>;
  getMessages(chatId: string): Promise<ChatMessage[]>;
  sendChat(chatId: string, text: string, mode: ChatMode, attachments?: string[]): Promise<{ ok: boolean; error?: string }>;
  /** file picker for chat attachments: absolute paths */
  pickFiles(): Promise<string[]>;
  /** pasted/dropped data without a file on disk (screenshots): saved to a temp file, returns its path */
  saveTempFile(name: string, dataUrl: string): Promise<string>;
  /** absolute path of a File dropped from Explorer */
  pathForFile(f: File): string;
  cancelChat(chatId: string): Promise<void>;
  onChatEvent(cb: (e: ChatEvent) => void): () => void;
  getMemory(key: string): Promise<string>;
  setMemory(key: string, text: string): Promise<void>;
  openMemoryFolder(key: string): Promise<void>;
  setMetaTemplate(projectId: string, t: string): Promise<void>;
}
