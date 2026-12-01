import { useState } from "react";
import { api } from "../api";
import Icon from "../components/Icon";
import { ClaudeSettings, GoogleSettings } from "../components/SettingsExtra";
import type { Settings, UpdateState, AppInfo } from "../../shared/types";

export default function SettingsPage({ settings, onChange, update, info }:
  { settings: Settings; onChange: (s: Settings) => void; update: UpdateState; info: AppInfo | null }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const set = async (patch: Partial<Settings>) => onChange(await api.setSettings(patch));
  const saveKey = async () => {
    setBusy(true); setMsg(null);
    const r = await api.setApiKey(key);
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: key.trim() ? "Ключ працює і збережений у захищеному сховищі Windows." : "Ключ видалено." } : { ok: false, text: r.error || "Помилка" });
    if (r.ok) setKey("");
    onChange(await api.getSettings());
  };

  const updateText: Record<UpdateState["status"], string> = {
    idle: "Ще не перевіряли", checking: "Перевіряю…", available: "Знайдено оновлення", downloading: `Завантажую… ${Math.round(update.progress || 0)}%`,
    ready: `Версія ${update.version} готова до встановлення`, none: "У тебе остання версія", error: `Помилка: ${update.message || ""}`,
    dev: update.message || "Режим розробки",
  };

  return (
    <div className="grid" style={{ maxWidth: 820 }}>
      <div className="card col">
        <h3>Вигляд</h3>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div>Тема</div>
          <div className="tabs">
            <button className={settings.theme === "dark" ? "active" : ""} onClick={() => set({ theme: "dark" })}><Icon name="moon" size={14} /> Темна</button>
            <button className={settings.theme === "light" ? "active" : ""} onClick={() => set({ theme: "light" })}><Icon name="sun" size={14} /> Світла</button>
          </div>
        </div>
      </div>

      <div className="card col">
        <h3>Ключ YouTube Data API</h3>
        <div className="sub">
          Потрібен, щоб підтягувати статистику каналів за посиланням. Ключ шифрується і зберігається лише на цьому ПК.
          {" "}<a href="#" onClick={(e) => { e.preventDefault(); api.openExternal("https://console.cloud.google.com/apis/library/youtube.googleapis.com"); }}>Отримати ключ</a>
        </div>
        <div className="row">
          <span className={"chip " + (settings.hasApiKey ? "green" : "accent")}>{settings.hasApiKey ? "ключ додано" : "ключа немає"}</span>
        </div>
        <div className="row">
          <input className="input" type="password" placeholder={settings.hasApiKey ? "Вставити новий ключ, щоб замінити" : "Встав ключ сюди"}
                 value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveKey()} />
          <button className="btn primary" onClick={saveKey} disabled={busy || !key.trim()}>{busy ? <span className="spin" /> : <Icon name="check" />} Зберегти</button>
        </div>
        {msg && <div className={msg.ok ? "ok-box" : "error-box"}>{msg.text}</div>}
      </div>

      <GoogleSettings />
      <ClaudeSettings />

      <div className="card col">
        <h3>Поведінка</h3>
        <Toggle label="Сповіщення про викладання" sub="Нагадування Windows за налаштованим часом до слота" value={settings.notifications} onChange={(v) => set({ notifications: v })} />
        <Toggle label="Згортати в трей при закритті" sub="Програма лишається працювати у фоні, щоб нагадувати та оновлювати статистику" value={settings.minimizeToTray} onChange={(v) => set({ minimizeToTray: v })} />
        <Toggle label="Запускати разом з Windows" value={settings.launchAtLogin} onChange={(v) => set({ launchAtLogin: v })} />
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div><div>Оновлювати статистику кожні</div><div className="sub">Кожне оновлення витрачає кілька одиниць із 10 000 денної квоти</div></div>
          <select className="input" style={{ width: 140 }} value={settings.refreshHours} onChange={(e) => set({ refreshHours: Number(e.target.value) })}>
            {[1, 3, 6, 12, 24].map((h) => <option key={h} value={h}>{h} год</option>)}
          </select>
        </div>
      </div>

      <div className="card col">
        <h3>Про програму</h3>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div><div>Версія {info?.version}</div><div className="sub">{updateText[update.status]}</div></div>
          {update.status === "ready"
            ? <button className="btn primary" onClick={() => api.installUpdate()}><Icon name="download" /> Встановити й перезапустити</button>
            : <button className="btn" onClick={() => api.checkForUpdates()} disabled={update.status === "checking" || update.status === "dev"}><Icon name="refresh" /> Перевірити оновлення</button>}
        </div>
        <div className="sub">Дані: {info?.dataPath}</div>
      </div>
    </div>
  );
}

function Toggle({ label, sub, value, onChange }: { label: string; sub?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="row" style={{ justifyContent: "space-between" }}>
      <div><div>{label}</div>{sub && <div className="sub">{sub}</div>}</div>
      <button className={"toggle" + (value ? " on" : "")} onClick={() => onChange(!value)} />
    </div>
  );
}
