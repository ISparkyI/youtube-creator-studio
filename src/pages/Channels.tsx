import { useEffect, useState } from "react";
import { api } from "../api";
import Icon from "../components/Icon";
import { compact, signed, ago } from "../format";
import type { Channel, Settings } from "../../shared/types";
import type { Page } from "../App";

export function useChannels(): [Channel[], () => void] {
  const [list, setList] = useState<Channel[]>([]);
  const load = () => api.listChannels().then(setList);
  useEffect(() => {
    load();
    return api.onDataChanged((w) => { if (w === "channels") load(); });
  }, []);
  return [list, load];
}

export default function Channels({ settings, onOpen, onGo }: { settings: Settings; onOpen: (id: string) => void; onGo: (p: Page) => void }) {
  const [channels] = useChannels();
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const add = async () => {
    if (!link.trim()) return;
    setBusy(true); setError("");
    const r = await api.addChannel(link.trim());
    setBusy(false);
    if (r.ok) setLink(""); else setError(r.error || "Помилка");
  };

  const refreshAll = async () => {
    setRefreshing(true); setError("");
    const r = await api.refreshAll();
    setRefreshing(false);
    if (!r.ok && r.error) setError(r.error);
  };

  return (
    <div>
      {!settings.hasApiKey && (
        <div className="card mb row" style={{ justifyContent: "space-between" }}>
          <div className="row"><Icon name="key" /> <span>Щоб підтягувати статистику, додай ключ YouTube API.</span></div>
          <button className="btn primary" onClick={() => onGo("settings")}>Додати ключ</button>
        </div>
      )}

      <div className="card mb">
        <div className="row">
          <input className="input" placeholder="Встав посилання на канал, @нікнейм або будь-яке відео каналу"
                 value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
          <button className="btn primary" onClick={add} disabled={busy || !link.trim()}>
            {busy ? <span className="spin" /> : <Icon name="plus" />} Додати
          </button>
          <button className="btn" onClick={refreshAll} disabled={refreshing || !channels.length} title="Оновити всі">
            {refreshing ? <span className="spin" /> : <Icon name="refresh" />} Оновити всі
          </button>
        </div>
        {error && <div className="error-box mt">{error}</div>}
      </div>

      {!channels.length ? (
        <div className="card empty">
          <div className="big">📺</div>
          <div>Ще немає жодного каналу. Додай свій або канал конкурента: просто встав посилання.</div>
        </div>
      ) : (
        <div className="grid cards">
          {channels.map((c) => (
            <div key={c.id} className="card channel-card" onClick={() => onOpen(c.id)}>
              <button className="btn ghost icon-btn own-star" title={c.own ? "Мій канал" : "Позначити як мій"}
                      style={{ color: c.own ? "var(--amber)" : undefined }}
                      onClick={(e) => { e.stopPropagation(); api.setChannelOwn(c.id, !c.own); }}>
                <Icon name="star" fill={c.own} />
              </button>
              <div className="row" style={{ paddingRight: 36 }}>
                <img className="avatar" src={c.thumbnail} alt="" />
                <div style={{ minWidth: 0 }}>
                  <div className="ch-title">{c.title}</div>
                  <div className="sub">{c.handle || "без @"} · {c.own ? <span className="chip amber" style={{ padding: "1px 7px" }}>мій</span> : "конкурент"}</div>
                </div>
              </div>
              <div className="stats3">
                <div className="stat"><div className="n">{c.hiddenSubscribers ? "прих." : compact(c.subscribers)}</div><div className="l">підписників</div></div>
                <div className="stat"><div className="n">{compact(c.views)}</div><div className="l">переглядів</div></div>
                <div className="stat"><div className="n">{compact(c.videoCount)}</div><div className="l">відео</div></div>
              </div>
              <div className="row mt" style={{ fontSize: 12.5, flexWrap: "wrap", gap: 6 }}>
                <span className={"chip " + ((c.subs24h || 0) >= 0 ? "green" : "accent")}>підп. 24г {signed(c.subs24h)}</span>
                <span className="chip blue">перегл. 24г {signed(c.views24h)}</span>
                <span className="faint" style={{ marginLeft: "auto" }}>оновлено {ago(c.lastSync)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
