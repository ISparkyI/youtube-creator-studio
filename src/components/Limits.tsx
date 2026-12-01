import { useEffect, useState } from "react";
import { api } from "../api";
import Icon from "./Icon";
import type { ClaudeLimits, LimitWindow } from "../../shared/types";

export function useLimits(): ClaudeLimits | null {
  const [l, setL] = useState<ClaudeLimits | null>(null);
  useEffect(() => {
    api.getLimits().then(setL);
    const off = api.onLimits(setL);
    const t = setInterval(() => api.getLimits().then(setL), 60e3); // windows reset on their own
    return () => { off(); clearInterval(t); };
  }, []);
  return l;
}

function resetIn(ts: number): string {
  if (!ts) return "";
  const s = Math.max(0, (ts - Date.now()) / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d} д ${h} год` : h ? `${h} год ${m} хв` : `${m} хв`;
}

function ago(ts: number): string {
  if (!ts) return "ще не було даних";
  const m = Math.round((Date.now() - ts) / 60000);
  return m < 1 ? "щойно" : m < 60 ? `${m} хв тому` : m < 1440 ? `${Math.round(m / 60)} год тому` : `${Math.round(m / 1440)} д тому`;
}

function Bar({ label, w }: { label: string; w: LimitWindow | null }) {
  const pct = w ? Math.min(100, Math.max(0, w.pct)) : 0;
  const color = pct >= 90 ? "var(--accent)" : pct >= 70 ? "var(--amber)" : "var(--green)";
  return (
    <div>
      <div className="row sub" style={{ justifyContent: "space-between" }}>
        <span>{label}</span>
        <span><b style={{ color: "var(--text)" }}>{w ? `${Math.round(pct)}%` : "—"}</b>{w?.resetsAt ? ` · скинеться через ${resetIn(w.resetsAt)}` : ""}</span>
      </div>
      <div className="progress"><div style={{ width: `${pct}%`, background: color }} /></div>
    </div>
  );
}

export function LimitsCard({ compact }: { compact?: boolean }) {
  const l = useLimits();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const refresh = async () => {
    setBusy(true); setErr("");
    const r = await api.refreshLimits();
    setBusy(false);
    if (!r.ok) setErr(r.error || "Не вдалося");
  };
  return (
    <div className={compact ? "col" : "card col"} style={{ gap: 12 }}>
      {!compact && (
        <div className="row">
          <h3 style={{ margin: 0 }}>Ліміти Claude</h3>
          <div style={{ flex: 1 }} />
          <button className="btn small ghost" onClick={refresh} disabled={busy} title="Короткий запит до Claude (найдешевша модель), щоб отримати свіжі цифри">
            {busy ? <span className="spin" /> : <Icon name="refresh" size={14} />} Оновити
          </button>
        </div>
      )}
      <Bar label="5-годинний" w={l?.fiveHour ?? null} />
      <Bar label="Тижневий" w={l?.sevenDay ?? null} />
      <div className="faint" style={{ fontSize: 12 }}>
        Оновлено {ago(l?.updatedAt || 0)}{l?.source === "statusline" ? " (з Claude Code)" : ""}
      </div>
      {err && <div className="error-box">{err}</div>}
    </div>
  );
}

/** Two thin bars for the sidebar footer. */
export function LimitsMini() {
  const l = useLimits();
  if (!l || (!l.fiveHour && !l.sevenDay)) return null;
  const item = (label: string, w: LimitWindow | null) => {
    const pct = w ? Math.min(100, Math.max(0, w.pct)) : 0;
    return (
      <div className="lim-mini" title={w?.resetsAt ? `скинеться через ${resetIn(w.resetsAt)}` : ""}>
        <span>{label}</span>
        <div className="progress mini"><div style={{ width: `${pct}%`, background: pct >= 90 ? "var(--accent)" : pct >= 70 ? "var(--amber)" : "var(--green)" }} /></div>
        <b>{w ? Math.round(pct) + "%" : "—"}</b>
      </div>
    );
  };
  return <div className="lim-minis">{item("5 год", l.fiveHour)}{item("тиждень", l.sevenDay)}</div>;
}
