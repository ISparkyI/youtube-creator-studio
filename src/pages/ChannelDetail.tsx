import { useEffect, useMemo, useState } from "react";
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { api } from "../api";
import Icon from "../components/Icon";
import { compact, num, signed, ago, duration } from "../format";
import type { ChannelDetail, Video } from "../../shared/types";

type SortKey = "date" | "views" | "vph" | "outlier";

export default function ChannelDetailPage({ id }: { id: string }) {
  const [d, setD] = useState<ChannelDetail | null>(null);
  const [kind, setKind] = useState<"all" | "long" | "short">("all");
  const [sort, setSort] = useState<SortKey>("date");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = () => api.getChannelDetail(id).then(setD);
  useEffect(() => {
    load();
    return api.onDataChanged((w) => { if (w === "channels") load(); });
  }, [id]);

  const videos = useMemo(() => {
    if (!d) return [];
    let v = d.videos.filter((x) => kind === "all" || (kind === "short" ? x.isShort : !x.isShort));
    const by: Record<SortKey, (a: Video, b: Video) => number> = {
      date: (a, b) => b.publishedAt - a.publishedAt,
      views: (a, b) => b.views - a.views,
      vph: (a, b) => b.vph - a.vph,
      outlier: (a, b) => b.outlier - a.outlier,
    };
    return [...v].sort(by[sort]);
  }, [d, kind, sort]);

  if (!d) return <div className="empty"><span className="spin" /></div>;
  const c = d.channel;
  const hist = d.history.map((h) => ({ t: h.ts, subs: h.subscribers, views: h.views }));
  const recent = d.videos.filter((v) => Date.now() - v.publishedAt < 30 * 86400e3);
  const avg30 = recent.length ? recent.reduce((s, v) => s + v.views, 0) / recent.length : 0;

  const refresh = async () => {
    setBusy(true); setError("");
    const r = await api.refreshChannel(id);
    setBusy(false);
    if (!r.ok) setError(r.error || "Помилка");
  };

  const dateTick = (t: number) => new Date(t).toLocaleDateString("uk-UA", { day: "numeric", month: "short" });

  return (
    <div>
      <div className="card mb row" style={{ gap: 18 }}>
        <img className="avatar big" src={c.thumbnail} alt="" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 20, fontWeight: 700 }}>{c.title}</div>
          <div className="sub">{c.handle} · оновлено {ago(c.lastSync)}</div>
        </div>
        <button className="btn" onClick={() => api.openExternal(c.url)}><Icon name="external" /> Відкрити на YouTube</button>
        <button className="btn" onClick={refresh} disabled={busy}>{busy ? <span className="spin" /> : <Icon name="refresh" />} Оновити</button>
        <button className="btn ghost icon-btn" title="Видалити канал"
                onClick={() => { if (confirm(`Видалити «${c.title}» з програми?`)) api.removeChannel(id); }}><Icon name="trash" /></button>
      </div>
      {error && <div className="error-box mb">{error}</div>}

      <div className="grid kpi mb">
        <Kpi icon="users" label="Підписники" value={c.hiddenSubscribers ? "приховано" : num(c.subscribers)} delta={c.subs24h} suffix="за 24 год" />
        <Kpi icon="eye" label="Перегляди" value={compact(c.views)} delta={c.views24h} suffix="за 24 год" />
        <Kpi icon="eye" label="Перегляди за 7 днів" value={c.views7d == null ? "—" : compact(c.views7d)} />
        <Kpi icon="video" label="Сер. переглядів (30 днів)" value={compact(avg30)} sub={`${recent.length} відео за місяць`} />
      </div>

      <div className="grid two mb">
        <div className="card">
          <h3>Підписники</h3>
          {hist.length < 2 ? <div className="sub">Графік з'явиться після кількох оновлень (програма знімає статистику автоматично).</div> : (
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={hist}>
                <defs><linearGradient id="g1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e8343c" stopOpacity={0.35} /><stop offset="1" stopColor="#e8343c" stopOpacity={0} /></linearGradient></defs>
                <CartesianGrid stroke="var(--line)" vertical={false} />
                <XAxis dataKey="t" tickFormatter={dateTick} stroke="var(--faint)" fontSize={11} />
                <YAxis tickFormatter={compact} stroke="var(--faint)" fontSize={11} width={48} domain={["auto", "auto"]} />
                <Tooltip labelFormatter={(t) => new Date(t as number).toLocaleString("uk-UA")} formatter={(v) => num(v as number)}
                         contentStyle={{ background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10 }} />
                <Area dataKey="subs" name="Підписники" stroke="#e8343c" strokeWidth={2} fill="url(#g1)" />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
        <div className="card">
          <h3>Перегляди каналу</h3>
          {hist.length < 2 ? <div className="sub">Потрібно хоча б два знімки статистики.</div> : (
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={hist}>
                <defs><linearGradient id="g2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3b82f6" stopOpacity={0.35} /><stop offset="1" stopColor="#3b82f6" stopOpacity={0} /></linearGradient></defs>
                <CartesianGrid stroke="var(--line)" vertical={false} />
                <XAxis dataKey="t" tickFormatter={dateTick} stroke="var(--faint)" fontSize={11} />
                <YAxis tickFormatter={compact} stroke="var(--faint)" fontSize={11} width={48} domain={["auto", "auto"]} />
                <Tooltip labelFormatter={(t) => new Date(t as number).toLocaleString("uk-UA")} formatter={(v) => num(v as number)}
                         contentStyle={{ background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10 }} />
                <Area dataKey="views" name="Перегляди" stroke="#3b82f6" strokeWidth={2} fill="url(#g2)" />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="card">
        <div className="row mb" style={{ justifyContent: "space-between" }}>
          <h3 style={{ margin: 0 }}>Відео ({videos.length})</h3>
          <div className="tabs">
            {(["all", "long", "short"] as const).map((k) => (
              <button key={k} className={kind === k ? "active" : ""} onClick={() => setKind(k)}>
                {k === "all" ? "Усі" : k === "long" ? "Довгі" : "Шортси"}
              </button>
            ))}
          </div>
        </div>
        <table className="video-table">
          <thead>
            <tr>
              <th style={{ width: 130 }}></th>
              <th onClick={() => setSort("date")}>Назва {sort === "date" && "↓"}</th>
              <th onClick={() => setSort("views")}>Перегляди {sort === "views" && "↓"}</th>
              <th onClick={() => setSort("vph")} title="Переглядів за годину (між останніми оновленнями)">VPH {sort === "vph" && "↓"}</th>
              <th onClick={() => setSort("outlier")} title="У скільки разів краще за медіану каналу">Аутлаєр {sort === "outlier" && "↓"}</th>
              <th>Лайки</th>
              <th>Коментарі</th>
            </tr>
          </thead>
          <tbody>
            {videos.map((v) => (
              <tr key={v.id} style={{ cursor: "pointer" }} onClick={() => api.openExternal(`https://www.youtube.com/watch?v=${v.id}`)}>
                <td><img className="thumb" src={v.thumbnail} alt="" loading="lazy" /></td>
                <td>
                  <div className="vtitle">{v.title}</div>
                  <div className="sub">{ago(v.publishedAt)} · {v.isShort ? "шортс" : duration(v.durationSec)}</div>
                </td>
                <td><b>{compact(v.views)}</b></td>
                <td>{compact(v.vph)}</td>
                <td><OutlierBadge x={v.outlier} /></td>
                <td>{compact(v.likes)}</td>
                <td>{compact(v.comments)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function OutlierBadge({ x }: { x: number }) {
  if (!x) return <span className="faint">—</span>;
  const style = x >= 10 ? { background: "#e8343c", color: "#fff" }
    : x >= 3 ? { background: "rgba(232,52,60,.15)", color: "var(--accent)" }
    : x >= 1 ? { background: "rgba(34,197,94,.13)", color: "var(--green)" }
    : { background: "var(--panel-2)", color: "var(--muted)" };
  return <span className="badge-out" style={style}>{x >= 100 ? ">100" : x.toFixed(1)}x</span>;
}

export function Kpi({ icon, label, value, delta, suffix, sub }: { icon: string; label: string; value: string; delta?: number | null; suffix?: string; sub?: string }) {
  return (
    <div className="card kpi-card">
      <div className="label"><Icon name={icon} size={15} /> {label}</div>
      <div className="value">{value}</div>
      {delta !== undefined && (
        <div className={"delta " + (delta == null ? "faint" : delta >= 0 ? "up" : "down")}>
          {delta == null ? "потрібна історія" : `${signed(delta)} ${suffix || ""}`}
        </div>
      )}
      {sub && <div className="delta faint">{sub}</div>}
    </div>
  );
}
