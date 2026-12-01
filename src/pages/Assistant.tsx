import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import Icon from "../components/Icon";
import Markdown from "../components/Markdown";
import { LimitsCard } from "../components/Limits";
import type { Channel, Chat, ChatAttachment, ChatMessage, ChatMode, ClaudeInfo, UnityProject } from "../../shared/types";

interface Live { text: string; tools: string[]; error: string }

const SUGGESTIONS = [
  "Проаналізуй мої останні відео: що спрацювало, а що ні?",
  "Придумай 10 ідей нових симуляцій, які зайдуть на превʼю",
  "Напиши 5 варіантів назви для наступного відео",
  "Запамʼятай: превʼю завжди «1 BALL vs N BALLS», жовтий текст",
];

export default function Assistant() {
  const [info, setInfo] = useState<ClaudeInfo | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [live, setLive] = useState<Live | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [projects, setProjects] = useState<UnityProject[]>([]);
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<ChatMode>("chat");
  const [error, setError] = useState("");
  const [side, setSide] = useState<"memory" | "limits">("memory");
  const [files, setFiles] = useState<string[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const addFiles = (paths: string[]) => setFiles((f) => [...f, ...paths.filter((p) => p && !f.includes(p))].slice(0, 20));
  const onPaste = async (e: React.ClipboardEvent) => {
    const items = [...e.clipboardData.items].filter((i) => i.kind === "file");
    if (!items.length) return;
    e.preventDefault();
    for (const it of items) {
      const f = it.getAsFile();
      if (!f) continue;
      const path = api.pathForFile(f);
      if (path) { addFiles([path]); continue; }
      // a screenshot from the clipboard has no file on disk yet
      const data = await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(f); });
      addFiles([await api.saveTempFile(f.name || `screenshot-${Date.now()}.png`, data)]);
    }
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    addFiles([...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean));
  };
  const scroller = useRef<HTMLDivElement>(null);
  const activeRef = useRef<string | null>(null);
  activeRef.current = active;

  const chat = chats.find((c) => c.id === active) || null;

  const loadChats = async () => {
    const l = await api.listChats();
    setChats(l);
    return l;
  };

  useEffect(() => {
    api.claudeInfo().then(setInfo);
    api.listChannels().then(setChannels);
    api.listProjects().then(setProjects);
    loadChats().then((l) => { if (l[0]) setActive(l[0].id); });
    const off = api.onChatEvent(({ chatId, event }) => {
      if (chatId !== activeRef.current) { if (event.kind === "done") loadChats(); return; }
      setLive((cur) => {
        const l = cur || { text: "", tools: [], error: "" };
        if (event.kind === "text") return { ...l, text: l.text + event.text };
        if (event.kind === "tool") return { ...l, tools: [...l.tools, event.label] };
        if (event.kind === "done") {
          setTimeout(async () => {
            setMessages(await api.getMessages(chatId));
            setLive(null);
            loadChats();
          }, 150);
          return { ...l, error: event.ok ? "" : event.error };
        }
        return l;
      });
    });
    return off;
  }, []);

  useEffect(() => {
    setLive(null);
    if (active) api.getMessages(active).then(setMessages);
    else setMessages([]);
  }, [active]);

  useEffect(() => { scroller.current?.scrollTo({ top: 1e9 }); }, [messages, live]);

  const newChat = async () => {
    const own = channels.find((c) => c.own) || channels[0];
    const c = await api.createChat(own?.id || null, projects[0]?.id || null);
    await loadChats();
    setActive(c.id);
  };

  const send = async (text?: string) => {
    const t = (text ?? input).trim();
    const att = text ? [] : files;
    if (!t && !att.length) return;
    setError("");
    let id = active;
    if (!id) {
      const own = channels.find((c) => c.own) || channels[0];
      const c = await api.createChat(own?.id || null, projects[0]?.id || null);
      id = c.id;
      setActive(id);
    }
    setInput("");
    setFiles([]);
    setMessages((m) => [...m, { id: "tmp", chatId: id!, role: "user", text: t, tools: [], error: "", ts: Date.now(),
      attachments: att.map((p) => ({ name: p.split(/[\\/]/).pop() || p, path: p, kind: /\.(png|jpe?g|gif|webp|bmp)$/i.test(p) ? "image" : "file", size: 0 })) }]);
    setLive({ text: "", tools: [], error: "" });
    const r = await api.sendChat(id!, t, mode, att);
    if (!r.ok) { setError(r.error || "Помилка"); setLive(null); }
    loadChats();
  };

  if (info && !info.found) return <ClaudeMissing onFound={setInfo} />;

  const busy = !!chat?.busy || !!live;
  const memoryKey = chat?.channelId || "general";

  return (
    <div className="assistant-page">
      <div className="card chat-list">
        <button className="btn primary" onClick={newChat} style={{ justifyContent: "center" }}><Icon name="plus" size={15} /> Новий чат</button>
        <div className="chat-items">
          {chats.map((c) => (
            <div key={c.id} className={"chat-item" + (c.id === active ? " on" : "")} onClick={() => setActive(c.id)}>
              <div className="ellipsis">{c.busy && <span className="dot pulse" style={{ marginRight: 6 }} />}{c.title}</div>
              <div className="faint" style={{ fontSize: 11.5 }}>{channels.find((x) => x.id === c.channelId)?.title || "Загальний"}</div>
              <button className="btn ghost icon-btn mini del" title="Видалити чат"
                      onClick={async (e) => { e.stopPropagation(); if (confirm("Видалити цей чат?")) { await api.deleteChat(c.id); const l = await loadChats(); if (c.id === active) setActive(l[0]?.id || null); } }}>
                <Icon name="trash" size={13} />
              </button>
            </div>
          ))}
          {!chats.length && <div className="faint" style={{ padding: 8 }}>Чатів ще немає</div>}
        </div>
      </div>

      <div className={"card chat-main" + (dragOver ? " drag-over" : "")}
           onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragOver(true); } }}
           onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
           onDrop={onDrop}>
        {dragOver && <div className="drop-hint"><Icon name="upload" size={28} /> Відпусти, щоб додати файли</div>}
        <div className="row chat-head">
          <select className="input small-select" value={chat?.channelId || ""} disabled={!chat || busy}
                  onChange={async (e) => { if (!chat) return; await api.updateChat(chat.id, { channelId: e.target.value || null }); loadChats(); }}
                  title="Канал: Claude бачить його статистику і памʼять">
            <option value="">Загальний (без каналу)</option>
            {channels.map((c) => <option key={c.id} value={c.id}>{c.own ? "★ " : ""}{c.title}</option>)}
          </select>
          {projects.length > 0 && (
            <select className="input small-select" value={chat?.projectId || ""} disabled={!chat || busy}
                    onChange={async (e) => { if (!chat) return; await api.updateChat(chat.id, { projectId: e.target.value || null }); loadChats(); }}>
              <option value="">Без проєкту Unity</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          <div style={{ flex: 1 }} />
          {chat?.projectId && (
            <label className="row" style={{ gap: 8, fontSize: 12.5, cursor: "pointer" }} title="Claude зможе створювати й змінювати файли в цьому проєкті">
              <button className={"toggle" + (mode === "project" ? " on" : "")} onClick={() => setMode(mode === "project" ? "chat" : "project")} />
              Може змінювати проєкт
            </label>
          )}
        </div>

        <div className="chat-scroll" ref={scroller}>
          {!messages.length && !live && (
            <div className="chat-empty">
              <div className="big"><Icon name="assistant" size={40} /></div>
              <h3>Чим допомогти?</h3>
              <div className="faint mb">Claude бачить статистику вибраного каналу, календар, записи й памʼять каналу.</div>
              <div className="suggestions">
                {SUGGESTIONS.map((s) => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}
              </div>
            </div>
          )}
          {messages.map((m) => <Message key={m.id + m.ts} m={m} />)}
          {live && (
            <div className="msg assistant">
              {live.tools.length > 0 && <Tools tools={live.tools} />}
              {live.text ? <Markdown text={live.text} /> : <div className="typing"><span /><span /><span /></div>}
              {live.error && <div className="error-box">{live.error}</div>}
            </div>
          )}
        </div>

        {error && <div className="error-box" style={{ margin: "0 16px 8px" }}>{error}</div>}
        {files.length > 0 && (
          <div className="attach-row">
            {files.map((f) => <AttachChip key={f} path={f} onRemove={() => setFiles(files.filter((x) => x !== f))} />)}
          </div>
        )}
        <div className="chat-input">
          <button className="btn ghost icon-btn" title="Додати файли (картинки, скріни, PDF, текст, код). Можна перетягнути у вікно або вставити Ctrl+V"
                  onClick={async () => addFiles(await api.pickFiles())} disabled={busy} data-test="attach"><Icon name="clip" size={17} /></button>
          <textarea onPaste={onPaste} className="input" rows={2} placeholder={mode === "project" ? "Що змінити або створити в проєкті?" : "Напиши повідомлення… (Enter — надіслати, Shift+Enter — новий рядок)"}
                    value={input} onChange={(e) => setInput(e.target.value)} data-test="chat-input"
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!busy) send(); } }} />
          {busy
            ? <button className="btn" onClick={() => chat && api.cancelChat(chat.id)}><Icon name="stop" size={14} /> Стоп</button>
            : <button className="btn primary" onClick={() => send()} disabled={!input.trim() && !files.length} data-test="chat-send"><Icon name="send" size={15} /></button>}
        </div>
      </div>

      <div className="card chat-side">
        <div className="tabs" style={{ alignSelf: "stretch" }}>
          <button className={side === "memory" ? "active" : ""} onClick={() => setSide("memory")}>Памʼять</button>
          <button className={side === "limits" ? "active" : ""} onClick={() => setSide("limits")}>Ліміти</button>
        </div>
        {side === "memory" ? <MemoryEditor key={memoryKey} memKey={memoryKey} title={channels.find((c) => c.id === chat?.channelId)?.title || "Загальна"} /> : <LimitsCard compact />}
        {side === "limits" && <div className="faint" style={{ fontSize: 12 }}>Цифри приходять із кожної відповіді Claude. Кнопка «Оновити» на Огляді робить короткий запит до найдешевшої моделі.</div>}
        {info && <div className="faint" style={{ fontSize: 11.5, marginTop: "auto" }}>Claude Code {info.version}</div>}
      </div>
    </div>
  );
}

function Tools({ tools }: { tools: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="tools">
      <button className="chip" onClick={() => setOpen(!open)}><Icon name="settings" size={12} /> {tools.length} {tools.length === 1 ? "дія" : "дій"} <Icon name={open ? "up" : "down"} size={12} /></button>
      {open && <div className="tool-list">{tools.map((t, i) => <div key={i} className="faint ellipsis">{t}</div>)}</div>}
    </div>
  );
}

function Message({ m }: { m: ChatMessage }) {
  if (m.role === "user") {
    return (
      <div className="msg user">
        <div className="col" style={{ alignItems: "flex-end", gap: 6, maxWidth: "78%" }}>
          {m.attachments?.length > 0 && <div className="attach-row in-msg">{m.attachments.map((a) => <AttachChip key={a.path} path={a.path} name={a.name} />)}</div>}
          {m.text && <div className="bubble">{m.text}</div>}
        </div>
      </div>
    );
  }
  return (
    <div className="msg assistant">
      {m.tools.length > 0 && <Tools tools={m.tools} />}
      {m.text && <Markdown text={m.text} />}
      {m.text && <OutputImages text={m.text} />}
      {m.error && <div className="error-box">{m.error}</div>}
      {m.text && (
        <button className="btn ghost small copy-btn" onClick={() => navigator.clipboard.writeText(m.text)}><Icon name="copy" size={13} /> Копіювати</button>
      )}
    </div>
  );
}

function MemoryEditor({ memKey, title }: { memKey: string; title: string }) {
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState(true);
  useEffect(() => { api.getMemory(memKey).then((t) => { setText(t); setSaved(true); }); }, [memKey]);
  // Claude may have just updated the memory: reload when not editing
  useEffect(() => {
    const off = api.onChatEvent(({ event }) => { if (event.kind === "done" && saved) api.getMemory(memKey).then(setText); });
    return off;
  }, [memKey, saved]);
  const save = useMemo(() => async (t: string) => { await api.setMemory(memKey, t); setSaved(true); }, [memKey]);
  if (text == null) return null;
  return (
    <div className="col" style={{ gap: 8, flex: 1, minHeight: 0 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <span className="muted" style={{ fontSize: 12.5 }}>{title}</span>
        <button className="btn ghost small" onClick={() => api.openMemoryFolder(memKey)}><Icon name="folder" size={13} /></button>
      </div>
      <textarea className="input mono memory-text" value={text} onChange={(e) => { setText(e.target.value); setSaved(false); }} />
      <button className="btn small" disabled={saved} onClick={() => save(text)}><Icon name="check" size={13} /> {saved ? "Збережено" : "Зберегти"}</button>
    </div>
  );
}

function ClaudeMissing({ onFound }: { onFound: (i: ClaudeInfo) => void }) {
  const [checking, setChecking] = useState(false);
  return (
    <div className="card" style={{ maxWidth: 760 }}>
      <h3>Потрібен Claude Code</h3>
      <p className="muted">
        Асистент працює через Claude Code — офіційну програму Anthropic. Вона використовує твою підписку Claude
        (окремо платити за API не треба) і вміє працювати з файлами Unity-проєктів.
      </p>
      <div className="placeholder-steps">
        <div className="step"><div className="n">1</div><div>Відкрий PowerShell і виконай:<br /><code>irm https://claude.ai/install.ps1 | iex</code></div></div>
        <div className="step"><div className="n">2</div><div>Запусти <code>claude</code> у терміналі один раз і увійди своїм акаунтом Claude.</div></div>
        <div className="step"><div className="n">3</div><div>Натисни «Перевірити ще раз». Якщо Claude Code стоїть в іншому місці — вкажи файл вручну.</div></div>
      </div>
      <div className="row mt">
        <button className="btn primary" disabled={checking} onClick={async () => { setChecking(true); onFound(await api.claudeInfo(true)); setChecking(false); }}>
          {checking ? <span className="spin" /> : <Icon name="refresh" size={14} />} Перевірити ще раз
        </button>
        <button className="btn" onClick={async () => onFound(await api.chooseClaude())}>Вказати файл claude…</button>
        <button className="btn ghost" onClick={() => api.openExternal("https://docs.claude.com/en/docs/claude-code/setup")}>Інструкція</button>
      </div>
    </div>
  );
}

const IMG = /\.(png|jpe?g|gif|webp|bmp)$/i;

function AttachChip({ path, name, onRemove }: { path: string; name?: string; onRemove?: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const label = name || path.split(/[\\/]/).pop() || path;
  useEffect(() => { if (IMG.test(path)) api.readImage(path).then(setSrc); }, [path]);
  return (
    <div className={"attach-chip" + (src ? " img" : "")} title={path} onClick={() => !onRemove && api.showInFolder(path)}>
      {src ? <img src={src} alt="" /> : <Icon name={/\.(mp4|mov|mkv|webm)$/i.test(path) ? "video" : "text"} size={14} />}
      {!src && <span className="ellipsis">{label.replace(/^[a-z0-9]+-/, "")}</span>}
      {onRemove && <button className="x" onClick={(e) => { e.stopPropagation(); onRemove(); }}><Icon name="x" size={12} /></button>}
    </div>
  );
}

/** Images Claude made (absolute paths in its answer) shown right in the chat. */
function OutputImages({ text }: { text: string }) {
  const paths = useMemo(() => {
    const rx = /(?:[A-Za-z]:[\\/]|\/)[^\s`"'<>|*?]+?\.(?:png|jpe?g)/gi;
    return [...new Set(text.match(rx) || [])].slice(0, 6);
  }, [text]);
  const [imgs, setImgs] = useState<{ path: string; src: string }[]>([]);
  useEffect(() => {
    Promise.all(paths.map(async (p) => ({ path: p, src: (await api.readImage(p)) || "" }))).then((l) => setImgs(l.filter((x) => x.src)));
  }, [paths.join("|")]);
  if (!imgs.length) return null;
  return (
    <div className="out-images">
      {imgs.map((i) => (
        <div key={i.path} className="out-image">
          <img src={i.src} alt="" onClick={() => api.openPath(i.path)} title="Відкрити" />
          <div className="row" style={{ gap: 6 }}>
            <button className="btn small ghost" onClick={() => api.showInFolder(i.path)}><Icon name="folder" size={13} /> Папка</button>
            <button className="btn small ghost" onClick={() => api.openPath(i.path)}><Icon name="external" size={13} /> Відкрити</button>
          </div>
        </div>
      ))}
    </div>
  );
}
