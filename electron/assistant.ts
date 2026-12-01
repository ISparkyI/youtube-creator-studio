// The in-app Claude chat: one conversation = one Claude Code session (resumed turn by turn),
// working in the channel's memory folder, optionally with a Unity project added.
import { all, get, run } from "./db";
import * as claude from "./claude";
import * as yt from "./youtube";
import * as cal from "./calendar";
import * as unity from "./unity";
import * as rec from "./recorder";
import type { Chat, ChatEvent, ChatMessage, ChatMode } from "../shared/types";

let emit: (e: ChatEvent) => void = () => undefined;
export function init(cb: (e: ChatEvent) => void): void { emit = cb; }

const busy = new Map<string, string>(); // chatId -> run id

const fmt = (n: number) => n.toLocaleString("en-US");
const day = (ts: number) => new Date(ts).toISOString().slice(0, 10);

/** Everything Claude should know about the channel right now (rewritten before every turn). */
export function buildContext(channelId: string | null, projectId: string | null): string {
  const out: string[] = [`# Контекст (оновлено ${new Date().toLocaleString("uk-UA")})`, ""];
  const channels = yt.listChannels();
  if (channelId) {
    const d = yt.channelDetail(channelId);
    if (d) {
      const c = d.channel;
      out.push(`## Канал: ${c.title} ${c.handle ? "(" + c.handle + ")" : ""}`,
        `- ${fmt(c.subscribers)} підписників, ${fmt(c.views)} переглядів, ${c.videoCount} відео${c.own ? " — це канал користувача" : " — це канал конкурента/референс"}`,
        c.subs24h != null ? `- За добу: ${c.subs24h >= 0 ? "+" : ""}${fmt(c.subs24h)} підписників, ${fmt(c.views24h || 0)} переглядів` : "", "");
      const vids = [...d.videos].sort((a, b) => b.publishedAt - a.publishedAt);
      if (vids.length) {
        out.push("### Останні відео (дата · перегляди · у скільки разів краще медіани · тривалість)");
        for (const v of vids.slice(0, 15))
          out.push(`- ${day(v.publishedAt)} · ${fmt(v.views)} · x${v.outlier.toFixed(1)} · ${Math.round(v.durationSec / 60)} хв${v.isShort ? " (Shorts)" : ""} — ${v.title}`);
        const top = [...d.videos].sort((a, b) => b.outlier - a.outlier).slice(0, 8);
        out.push("", "### Найкращі відносно медіани");
        for (const v of top) out.push(`- x${v.outlier.toFixed(1)} · ${fmt(v.views)} — ${v.title}`);
        out.push("");
      }
    }
  }
  const others = channels.filter((c) => c.id !== channelId);
  if (others.length) {
    out.push("## Інші канали в програмі");
    for (const c of others) out.push(`- ${c.title}: ${fmt(c.subscribers)} підписників${c.own ? " (свій)" : ""}`);
    out.push("");
  }
  const now = Date.now();
  const patterns = cal.listPatterns();
  const slots = cal.listSlots(now, now + 21 * 86400e3).slice(0, 12);
  if (slots.length) {
    out.push("## Календар (найближчі слоти)");
    for (const s of slots) {
      const p = patterns.find((x) => x.id === s.patternId);
      out.push(`- ${new Date(s.ts).toLocaleString("uk-UA")} · ${p?.name || ""} · ${cal.statusLabel(s.status)}${s.title ? " · " + s.title : ""}`);
    }
    out.push("");
  }
  const projects = unity.listProjects();
  if (projects.length) {
    out.push("## Проєкти Unity");
    for (const p of projects) out.push(`- ${p.name} (${p.mode === "single" ? "один фільм на відео" : "компіляція"}): ${p.items.map((i) => i.id).join(", ")} — ${p.path}`);
    out.push("");
  }
  const recs = rec.listRecordings().slice(0, 6);
  if (recs.length) {
    out.push("## Останні записи");
    for (const r of recs) out.push(`- ${new Date(r.createdAt).toLocaleString("uk-UA")} · ${r.projectName} · ${r.state} · ${Math.round(r.durationSec / 60)} хв${r.meta ? " · " + r.meta.title : ""}`);
  }
  if (projectId) {
    const p = unity.getProject(projectId);
    if (p) out.push("", `Користувач дозволив працювати з файлами проєкту ${p.name}: ${p.path}`);
  }
  return out.filter((l) => l !== undefined).join("\n");
}

function toChat(r: any): Chat {
  return { id: r.id, channelId: r.channel_id || null, projectId: r.project_id || null, title: r.title || "Новий чат", updatedAt: r.updated_at, busy: busy.has(r.id) };
}

export function listChats(): Chat[] { return claude.listChats().map(toChat); }

export function createChat(channelId: string | null, projectId: string | null): Chat {
  const id = claude.createChat(channelId, projectId, "Новий чат");
  return toChat(claude.getChat(id));
}

export function updateChat(id: string, patch: { title?: string; channelId?: string | null; projectId?: string | null }): void {
  const c = claude.getChat(id);
  if (!c) return;
  // a different channel = a different memory folder = a new Claude session
  const reset = patch.channelId !== undefined && patch.channelId !== c.channel_id;
  run("UPDATE chats SET title = ?, channel_id = ?, project_id = ?, session_id = ? WHERE id = ?", [
    patch.title ?? c.title, patch.channelId !== undefined ? patch.channelId : c.channel_id,
    patch.projectId !== undefined ? patch.projectId : c.project_id, reset ? null : c.session_id, id]);
}

export function deleteChat(id: string): void {
  cancel(id);
  run("DELETE FROM chat_messages WHERE chat_id = ?", [id]);
  run("DELETE FROM chats WHERE id = ?", [id]);
}

export function messages(chatId: string): ChatMessage[] {
  return all<any>("SELECT * FROM chat_messages WHERE chat_id = ? ORDER BY ts", [chatId]).map((m) => ({
    id: m.id, chatId: m.chat_id, role: m.role, text: m.text || "", tools: m.tools ? JSON.parse(m.tools) : [], error: m.error || "", ts: m.ts,
  }));
}

function addMessage(chatId: string, role: "user" | "assistant", text: string, tools: string[] = [], error = ""): void {
  run("INSERT INTO chat_messages (id, chat_id, role, text, tools, error, ts) VALUES (?,?,?,?,?,?,?)",
    ["m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), chatId, role, text, JSON.stringify(tools), error, Date.now()]);
  run("UPDATE chats SET updated_at = ? WHERE id = ?", [Date.now(), chatId]);
}

export function memoryKey(channelId: string | null): string { return channelId || "general"; }

export function send(chatId: string, text: string, mode: ChatMode): { ok: boolean; error?: string } {
  const c = claude.getChat(chatId);
  if (!c) return { ok: false, error: "Чат не знайдено" };
  if (busy.has(chatId)) return { ok: false, error: "Claude ще відповідає" };
  const info = claude.detect();
  if (!info.found) return { ok: false, error: "Claude Code не знайдено. Встанови його або вкажи шлях у Налаштуваннях." };

  const project = c.project_id ? unity.getProject(c.project_id) : null;
  const cwd = claude.prepareMemory(memoryKey(c.channel_id), buildContext(c.channel_id, mode === "project" ? c.project_id : null),
    mode === "project" && project
      ? `- Користувач дозволив змінювати файли Unity-проєкту ${project.name} (${project.path}). Перед змінами коротко скажи план. Не чіпай Library/, Temp/, Logs/. Після змін нагадай, що Unity має перекомпілювати скрипти.`
      : "");
  addMessage(chatId, "user", text);
  if (!c.title || c.title === "Новий чат") run("UPDATE chats SET title = ? WHERE id = ?", [text.replace(/\s+/g, " ").slice(0, 60), chatId]);

  let answer = "";
  const tools: string[] = [];
  try {
    const h = claude.runClaude({
      prompt: text, cwd, sessionId: c.session_id,
      addDirs: mode === "project" && project ? [project.path] : [],
      permission: "acceptEdits",
      allowedTools: ["WebSearch", "WebFetch"],
      disallowedTools: ["Bash"],
    }, (event) => {
      if (event.kind === "text") answer += event.text;
      if (event.kind === "tool") tools.push(event.label);
      if (event.kind === "init" && event.sessionId) run("UPDATE chats SET session_id = ? WHERE id = ?", [event.sessionId, chatId]);
      emit({ chatId, event });
    });
    busy.set(chatId, h.id);
    h.done.then((r) => {
      busy.delete(chatId);
      if (r.sessionId) run("UPDATE chats SET session_id = ? WHERE id = ?", [r.sessionId, chatId]);
      addMessage(chatId, "assistant", answer || r.text, tools, r.ok ? "" : r.error);
    });
    return { ok: true };
  } catch (e: any) {
    busy.delete(chatId);
    addMessage(chatId, "assistant", "", [], String(e?.message || e));
    return { ok: false, error: String(e?.message || e) };
  }
}

export function cancel(chatId: string): void {
  const id = busy.get(chatId);
  if (id) claude.cancelRun(id);
}

/** A tiny turn on the cheapest model, only to read fresh rate-limit numbers. */
export async function refreshLimits(): Promise<{ ok: boolean; error?: string }> {
  try {
    const h = claude.runClaude({ prompt: "Reply with: ok", cwd: claude.memoryDir("limits"), permission: "default", model: "haiku", disallowedTools: ["Bash", "Edit", "Write", "Read"] }, () => undefined);
    const r = await h.done;
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export function chatRow(id: string): any { return get<any>("SELECT * FROM chats WHERE id = ?", [id]); }
