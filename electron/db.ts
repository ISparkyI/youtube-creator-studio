// Local database: SQLite compiled to WebAssembly (sql.js), so no native modules are needed.
// The whole DB lives in memory and is flushed to <userData>/data.db shortly after each change.
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import initSqlJs, { Database, SqlValue } from "sql.js";

let db: Database;
let dbFile = "";
let saveTimer: NodeJS.Timeout | null = null;

function wasmPath(): string {
  const p = require.resolve("sql.js/dist/sql-wasm.wasm");
  return p.includes("app.asar") && !p.includes("app.asar.unpacked") ? p.replace("app.asar", "app.asar.unpacked") : p;
}

export async function openDb(): Promise<void> {
  const SQL = await initSqlJs({ locateFile: () => wasmPath() });
  dbFile = path.join(app.getPath("userData"), "data.db");
  db = fs.existsSync(dbFile) ? new SQL.Database(fs.readFileSync(dbFile)) : new SQL.Database();
  migrate();
}

function migrate(): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY, title TEXT, handle TEXT, thumbnail TEXT, url TEXT,
      subscribers INTEGER, views INTEGER, video_count INTEGER, hidden_subs INTEGER DEFAULT 0,
      uploads_playlist TEXT, added_at INTEGER, last_sync INTEGER, own INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS channel_snapshots (
      channel_id TEXT, ts INTEGER, subscribers INTEGER, views INTEGER, video_count INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_cs ON channel_snapshots(channel_id, ts);
    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY, channel_id TEXT, title TEXT, published_at INTEGER, duration_sec INTEGER,
      thumbnail TEXT, views INTEGER, likes INTEGER, comments INTEGER, last_sync INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_v ON videos(channel_id);
    CREATE TABLE IF NOT EXISTS video_snapshots (video_id TEXT, ts INTEGER, views INTEGER, likes INTEGER, comments INTEGER);
    CREATE INDEX IF NOT EXISTS idx_vs ON video_snapshots(video_id, ts);
    CREATE TABLE IF NOT EXISTS patterns (
      id TEXT PRIMARY KEY, name TEXT, channel_id TEXT, kind TEXT, weekdays TEXT, times TEXT,
      start_date TEXT, color TEXT, remind_minutes INTEGER, active INTEGER
    );
    CREATE TABLE IF NOT EXISTS slots (
      id TEXT PRIMARY KEY, pattern_id TEXT, ts INTEGER, status TEXT, title TEXT, note TEXT, notified INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS unity_projects (
      id TEXT PRIMARY KEY, path TEXT, name TEXT, editor_path TEXT, settings TEXT, added_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS recordings (
      id TEXT PRIMARY KEY, project_id TEXT, created_at INTEGER, state TEXT, error TEXT, folder TEXT, video TEXT,
      video_bytes INTEGER, duration REAL, chapters TEXT, thumbnail TEXT, meta TEXT, slot_id TEXT, settings TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rec ON recordings(project_id, created_at);
    CREATE TABLE IF NOT EXISTS google_accounts (
      channel_id TEXT PRIMARY KEY, title TEXT, thumbnail TEXT, token TEXT, scopes TEXT, added_at INTEGER, error TEXT
    );
    CREATE TABLE IF NOT EXISTS uploads (
      id TEXT PRIMARY KEY, recording_id TEXT, channel_id TEXT, state TEXT, progress REAL, video_id TEXT, error TEXT,
      warning TEXT, params TEXT, created_at INTEGER, finished_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS pipeline_runs (
      id TEXT PRIMARY KEY, data TEXT, started_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY, channel_id TEXT, project_id TEXT, title TEXT, session_id TEXT, created_at INTEGER, updated_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY, chat_id TEXT, role TEXT, text TEXT, tools TEXT, error TEXT, ts INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_msg ON chat_messages(chat_id, ts);
    CREATE TABLE IF NOT EXISTS item_durations (
      project_id TEXT, item TEXT, seconds REAL, samples INTEGER, PRIMARY KEY (project_id, item)
    );
  `);
  // columns added in later versions
  for (const sql of ["ALTER TABLE recordings ADD COLUMN hints TEXT", "ALTER TABLE patterns ADD COLUMN every_days INTEGER DEFAULT 0", "ALTER TABLE chat_messages ADD COLUMN attachments TEXT"]) {
    try { db.run(sql); } catch { /* already there */ }
  }
  save();
}

/** Persist soon (debounced). */
export function save(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 600);
}

export function flush(): void {
  if (!db || !dbFile) return;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  const tmp = dbFile + ".tmp";
  fs.writeFileSync(tmp, Buffer.from(db.export()));
  fs.renameSync(tmp, dbFile); // atomic replace: never leaves a half-written database
}

export function run(sql: string, params: SqlValue[] = []): void {
  db.run(sql, params);
  save();
}

export function all<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): T[] {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows: T[] = [];
  while (stmt.step()) rows.push(stmt.getAsObject() as T);
  stmt.free();
  return rows;
}

export function get<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): T | undefined {
  return all<T>(sql, params)[0];
}

export function getSetting(key: string): string | undefined {
  return get<{ value: string }>("SELECT value FROM settings WHERE key = ?", [key])?.value;
}

export function setSetting(key: string, value: string): void {
  run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value]);
}

export function transaction(fn: () => void): void {
  db.run("BEGIN");
  try { fn(); db.run("COMMIT"); }
  catch (e) { db.run("ROLLBACK"); throw e; }
  save();
}
