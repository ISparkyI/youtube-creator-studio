import { useEffect, useState } from "react";
import { api } from "./api";
import Icon from "./components/Icon";
import type { Settings, UpdateState, AppInfo } from "../shared/types";
import Dashboard from "./pages/Dashboard";
import Channels from "./pages/Channels";
import ChannelDetailPage from "./pages/ChannelDetail";
import CalendarPage from "./pages/Calendar";
import SettingsPage from "./pages/Settings";
import Projects from "./pages/Projects";
import Pipeline from "./pages/Pipeline";
import Assistant from "./pages/Assistant";
import Analytics from "./pages/Analytics";
import { LimitsMini } from "./components/Limits";

export type Page = "dashboard" | "channels" | "calendar" | "projects" | "pipeline" | "analytics" | "assistant" | "settings";

const NAV: { id: Page; label: string; icon: string; soon?: string }[] = [
  { id: "dashboard", label: "Огляд", icon: "home" },
  { id: "channels", label: "Канали", icon: "channels" },
  { id: "calendar", label: "Календар", icon: "calendar" },
  { id: "projects", label: "Проєкти Unity", icon: "projects" },
  { id: "pipeline", label: "Виробництво", icon: "pipeline" },
  { id: "analytics", label: "Аналітика", icon: "chart" },
  { id: "assistant", label: "Асистент", icon: "assistant" },
  { id: "settings", label: "Налаштування", icon: "settings" },
];

export default function App() {
  const [page, setPage] = useState<Page>("dashboard");
  const [channelId, setChannelId] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [update, setUpdate] = useState<UpdateState>({ status: "idle" });
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    api.getSettings().then(setSettings);
    api.getInfo().then(setInfo);
    api.getUpdateState().then(setUpdate);
    const off1 = api.onUpdate(setUpdate);
    const off2 = api.onNavigate((p) => setPage(p as Page));
    return () => { off1(); off2(); };
  }, []);

  useEffect(() => {
    if (settings) document.documentElement.dataset.theme = settings.theme;
  }, [settings?.theme]);

  if (!settings) return null;

  const toggleTheme = async () => setSettings(await api.setSettings({ theme: settings.theme === "dark" ? "light" : "dark" }));
  const go = (p: Page) => { setPage(p); setChannelId(null); };
  const title = channelId ? "Канал" : NAV.find((n) => n.id === page)?.label;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo"><Icon name="video" size={18} /></div>
          Creator Studio
        </div>
        {NAV.map((n) => (
          <button key={n.id} className={"nav-item" + (page === n.id ? " active" : "")} onClick={() => go(n.id)}>
            <Icon name={n.icon} />
            {n.label}
            {n.soon && <span className="soon">{n.soon}</span>}
          </button>
        ))}
        <LimitsMini />
        <div className="sidebar-foot">v{info?.version}</div>
      </aside>

      <main className="main">
        <header className="topbar">
          {channelId && (
            <button className="btn ghost icon-btn" onClick={() => setChannelId(null)} title="Назад"><Icon name="back" /></button>
          )}
          <h1>{title}</h1>
          <div className="spacer" />
          {update.status === "downloading" && (
            <div className="update-banner"><span className="spin" /> Завантажую оновлення {update.version} · {Math.round(update.progress || 0)}%</div>
          )}
          {update.status === "ready" && (
            <div className="update-banner">
              <Icon name="download" /> Оновлення {update.version} готове
              <button className="btn small primary" onClick={() => api.installUpdate()}>Перезапустити</button>
            </div>
          )}
          <button className="btn ghost icon-btn" onClick={toggleTheme} title="Тема">
            <Icon name={settings.theme === "dark" ? "sun" : "moon"} />
          </button>
        </header>

        <div className="content">
          {channelId ? (
            <ChannelDetailPage id={channelId} />
          ) : page === "dashboard" ? (
            <Dashboard settings={settings} onOpenChannel={(id) => { setPage("channels"); setChannelId(id); }} onGo={go} />
          ) : page === "channels" ? (
            <Channels settings={settings} onOpen={setChannelId} onGo={go} />
          ) : page === "calendar" ? (
            <CalendarPage />
          ) : page === "projects" ? (
            <Projects />
          ) : page === "pipeline" ? (
            <Pipeline />
          ) : page === "analytics" ? (
            <Analytics />
          ) : page === "assistant" ? (
            <Assistant />
          ) : (
            <SettingsPage settings={settings} onChange={setSettings} update={update} info={info} />
          )}
        </div>
      </main>
    </div>
  );
}
