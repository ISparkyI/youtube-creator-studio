import { useEffect, useState } from "react";
import { api } from "../api";
import Icon from "../components/Icon";
import { compact, signed, countdown, dateTime, MONTHS_SHORT } from "../format";
import type { Settings, Slot } from "../../shared/types";
import type { Page } from "../App";
import { useChannels } from "./Channels";
import { usePatterns } from "./Calendar";
import { Kpi } from "./ChannelDetail";

export default function Dashboard({ settings, onOpenChannel, onGo }: { settings: Settings; onOpenChannel: (id: string) => void; onGo: (p: Page) => void }) {
  const [channels] = useChannels();
  const patterns = usePatterns();
  const [slots, setSlots] = useState<Slot[]>([]);
  const [, tick] = useState(0);

  useEffect(() => {
    const load = () => api.listSlots(Date.now() - 3600e3, Date.now() + 14 * 86400e3).then(setSlots);
    load();
    const t = setInterval(() => tick((x) => x + 1), 30e3);
    const off = api.onDataChanged((w) => { if (w === "calendar") load(); });
    return () => { clearInterval(t); off(); };
  }, [patterns]);

  const own = channels.filter((c) => c.own);
  const scope = own.length ? own : channels;
  const sum = (f: (c: typeof channels[number]) => number | null) => {
    const vals = scope.map(f);
    return vals.some((v) => v == null) && vals.every((v) => v == null) ? null : vals.reduce<number>((s, v) => s + (v || 0), 0);
  };
  const pmap = new Map(patterns.map((p) => [p.id, p]));
  const upcoming = slots.filter((s) => s.ts >= Date.now() && s.status !== "published" && s.status !== "skipped");
  const next = upcoming[0];

  return (
    <div>
      <div className="grid kpi mb">
        <Kpi icon="users" label={own.length ? "Підписники (мої канали)" : "Підписники (усі канали)"} value={compact(sum((c) => c.subscribers))} delta={sum((c) => c.subs24h)} suffix="за 24 год" />
        <Kpi icon="eye" label="Перегляди за 24 год" value={sum((c) => c.views24h) == null ? "—" : compact(sum((c) => c.views24h))} />
        <Kpi icon="eye" label="Перегляди за 7 днів" value={sum((c) => c.views7d) == null ? "—" : compact(sum((c) => c.views7d))} />
        <div className="card kpi-card">
          <div className="label"><Icon name="clock" size={15} /> Наступне викладання</div>
          <div className="value">{next ? countdown(next.ts) : "—"}</div>
          <div className="delta faint">{next ? `${pmap.get(next.patternId)?.name || ""} · ${dateTime(next.ts)}` : "налаштуй патерн у Календарі"}</div>
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
            <h3 style={{ margin: 0 }}>Канали</h3>
            <button className="btn small" onClick={() => onGo("channels")}>Усі канали</button>
          </div>
          {!channels.length && (
            <div className="empty" style={{ padding: 30 }}>
              Додай перший канал, просто вставивши посилання.
              <div className="mt"><button className="btn primary" onClick={() => onGo("channels")}><Icon name="plus" /> Додати канал</button></div>
              {!settings.hasApiKey && <div className="sub mt">Спершу потрібен ключ YouTube API (Налаштування).</div>}
            </div>
          )}
          {channels.slice(0, 6).map((c) => (
            <div key={c.id} className="upcoming-item" style={{ cursor: "pointer" }} onClick={() => onOpenChannel(c.id)}>
              <img className="avatar" src={c.thumbnail} alt="" style={{ width: 38, height: 38 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{c.title} {c.own && <span className="chip amber" style={{ padding: "1px 7px" }}>мій</span>}</div>
                <div className="sub">{compact(c.subscribers)} підп. · {compact(c.views)} перегл.</div>
              </div>
              <span className={"chip " + ((c.views24h || 0) > 0 ? "green" : "")}>{signed(c.views24h)} за 24г</span>
            </div>
          ))}
        </div>

        <div className="col">
          <div className="card">
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
              <h3 style={{ margin: 0 }}>Найближчі викладання</h3>
              <button className="btn small" onClick={() => onGo("calendar")}>Календар</button>
            </div>
            {!upcoming.length && <div className="sub">Поки нічого не заплановано.</div>}
            {upcoming.slice(0, 5).map((s) => {
              const p = pmap.get(s.patternId);
              const d = new Date(s.ts);
              return (
                <div key={s.id} className="upcoming-item">
                  <div className="date-badge"><div className="d">{d.getDate()}</div><div className="m">{MONTHS_SHORT[d.getMonth()]}</div></div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>{s.title || p?.name}</div>
                    <div className="sub">{d.toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" })} · через {countdown(s.ts)}</div>
                  </div>
                  <span className="dot" style={{ background: p?.color }} />
                </div>
              );
            })}
          </div>
          <div className="card">
            <h3>Claude</h3>
            <div className="sub mb">Ліміти підписки (5 год / тиждень) і виробництво відео з’являться на етапі 3.</div>
            <div className="col" style={{ gap: 12 }}>
              <div><div className="row sub" style={{ justifyContent: "space-between" }}><span>5-годинний ліміт</span><span>—</span></div><div className="progress"><div style={{ width: "0%" }} /></div></div>
              <div><div className="row sub" style={{ justifyContent: "space-between" }}><span>Тижневий ліміт</span><span>—</span></div><div className="progress"><div style={{ width: "0%" }} /></div></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
