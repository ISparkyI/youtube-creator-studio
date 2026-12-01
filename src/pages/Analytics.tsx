import { useEffect, useMemo, useState } from "react";
import { ResponsiveContainer, AreaChart, Area, BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine } from "recharts";
import { api } from "../api";
import Icon from "../components/Icon";
import { compact, duration, num } from "../format";
import type { AnalyticsOverview, AnalyticsRange, GoogleAccount, TopVideo, VideoAnalytics } from "../../shared/types";

const PERIODS = [{ d: 7, l: "7 днів" }, { d: 28, l: "28 днів" }, { d: 90, l: "90 днів" }, { d: 365, l: "Рік" }];
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Long ranges: one point per month instead of thousands of days. */
function byMonth(rows: Record<string, any>[]): Record<string, any>[] {
  if (rows.length <= 400) return rows;
  const m = new Map<string, Record<string, any>>();
  for (const r of rows) {
    const k = String(r.day).slice(0, 7);
    const cur = m.get(k) || { day: k };
    for (const [key, v] of Object.entries(r)) if (key !== "day" && typeof v === "number") cur[key] = (cur[key] || 0) + v;
    m.set(k, cur);
  }
  const out = [...m.values()];
  // the current month with only a few days in it would look like a crash
  const lastKey = String(rows[rows.length - 1].day).slice(0, 7);
  if (rows.filter((r) => String(r.day).startsWith(lastKey)).length < 7) out.pop();
  return out;
}

const TRAFFIC: Record<string, string> = {
  YT_SEARCH: "Пошук YouTube", SUGGESTED: "Рекомендовані відео", RELATED_VIDEO: "Повʼязані відео", BROWSE: "Головна і підписки",
  SHORTS: "Стрічка Shorts", EXT_URL: "Зовнішні сайти", PLAYLIST: "Плейлисти", YT_CHANNEL: "Сторінки каналів", CHANNEL: "Сторінки каналів",
  NOTIFICATION: "Сповіщення", NO_LINK_OTHER: "Прямі або невідомі", NO_LINK_EMBEDDED: "Вбудовані без посилання", END_SCREEN: "Кінцеві заставки",
  ANNOTATION: "Підказки", HASHTAGS: "Хештеги", SUBSCRIBER: "Стрічка підписок", YT_OTHER_PAGE: "Інші сторінки YouTube", SOUND_PAGE: "Сторінки звуків",
  ADVERTISING: "Реклама", CAMPAIGN_CARD: "Картки кампаній", VIDEO_REMIXES: "Ремікси", LIVE_REDIRECT: "Перенаправлення трансляцій",
  PRODUCT_PAGE: "Сторінки товарів", PROMOTED: "Просування", IMMERSIVE_LIVE: "Трансляції", SHORTS_CONTENT_LINKS: "Посилання в Shorts",
};
const DEVICES: Record<string, string> = { MOBILE: "Телефон", DESKTOP: "Компʼютер", TABLET: "Планшет", TV: "Телевізор", GAME_CONSOLE: "Консоль", UNKNOWN_PLATFORM: "Інше" };
const CONTENT: Record<string, string> = { VIDEO_ON_DEMAND: "Довгі відео", SHORTS: "Shorts", LIVE_STREAM: "Трансляції", STORY: "Історії", UNSPECIFIED: "Інше" };

let regionNames: Intl.DisplayNames | null = null;
try { regionNames = new Intl.DisplayNames(["uk"], { type: "region" }); } catch { /* old runtime */ }
const country = (c: string) => { try { return regionNames?.of(c) || c; } catch { return c; } };

const tooltipStyle = { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10 };
const dayTick = (d: string) => { const [y, m, dd] = String(d).split("-"); return dd ? `${+dd}.${m}` : `${m}.${y.slice(2)}`; };

function delta(cur?: number, prev?: number): { text: string; cls: string } | null {
  if (cur == null || prev == null || !prev) return null;
  const p = ((cur - prev) / prev) * 100;
  return { text: `${p >= 0 ? "+" : ""}${p.toFixed(0)}%`, cls: p >= 0 ? "up" : "down" };
}

export default function Analytics() {
  const [accounts, setAccounts] = useState<GoogleAccount[] | null>(null);
  const [channel, setChannel] = useState("");
  const [range, setRange] = useState<AnalyticsRange>({ kind: "days", days: 28 });
  const [custom, setCustom] = useState({ start: isoDay(new Date(Date.now() - 60 * 86400e3)), end: isoDay(new Date()) });
  const [showCustom, setShowCustom] = useState(false);
  const [data, setData] = useState<AnalyticsOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [video, setVideo] = useState<TopVideo | null>(null);

  useEffect(() => {
    api.googleAccounts().then((a) => { setAccounts(a); if (a[0]) setChannel(a[0].channelId); });
  }, []);

  const load = async (force = false) => {
    if (!channel) return;
    setBusy(true); setError("");
    const r = await api.analytics(channel, range, force);
    setBusy(false);
    if (r.ok) setData(r.data!); else { setError(r.error || "Помилка"); setData(null); }
  };
  useEffect(() => { load(); }, [channel, JSON.stringify(range)]);

  if (!accounts) return null;
  if (!accounts.length) {
    return (
      <div className="card empty">
        <div className="big"><Icon name="chart" size={44} /></div>
        <h3>Підключи свій канал через Google</h3>
        <p className="muted" style={{ maxWidth: 560, margin: "0 auto 18px" }}>
          Аналітика як у YouTube Studio (перегляди, час перегляду, утримання, джерела трафіку, дохід) доступна лише власнику каналу,
          тому треба один раз увійти через Google. Це робиться в Налаштуваннях → Google.
        </p>
      </div>
    );
  }

  const t = data?.totals || {};
  const pr = (data?.hasPrevious ? data?.previous : null) || {};
  const daily = byMonth(data?.daily || []).map((d) => ({ ...d, hours: (d.estimatedMinutesWatched || 0) / 60, net: (d.subscribersGained || 0) - (d.subscribersLost || 0) }));
  const revenueDaily = byMonth(data?.revenueDaily || []);
  const monthly = (data?.daily || []).length > 400;
  const trafficTotal = (data?.traffic || []).reduce((s, r) => s + (r.views || 0), 0) || 1;
  const devTotal = (data?.devices || []).reduce((s, r) => s + (r.views || 0), 0) || 1;
  const kpis = [
    { l: "Перегляди", v: compact(t.views), d: delta(t.views, pr.views) },
    { l: "Час перегляду, год", v: compact((t.estimatedMinutesWatched || 0) / 60), d: delta(t.estimatedMinutesWatched, pr.estimatedMinutesWatched) },
    { l: "Сер. тривалість перегляду", v: t.averageViewDuration != null ? duration(Math.round(t.averageViewDuration)) : "—", d: delta(t.averageViewDuration, pr.averageViewDuration) },
    { l: "Сер. % перегляду", v: t.averageViewPercentage != null ? `${t.averageViewPercentage.toFixed(1)}%` : "—", d: null },
    { l: "Підписники", v: t.subscribersGained != null ? `${(t.subscribersGained - (t.subscribersLost || 0)) >= 0 ? "+" : ""}${num(t.subscribersGained - (t.subscribersLost || 0))}` : "—", d: delta((t.subscribersGained || 0) - (t.subscribersLost || 0), (pr.subscribersGained || 0) - (pr.subscribersLost || 0)) },
    { l: "Дохід (оцінка)", v: data?.revenue?.estimatedRevenue != null ? `$${data.revenue.estimatedRevenue.toFixed(2)}` : "—", d: null, hint: data?.revenueError ? "Дохід доступний лише для монетизованих каналів" : data?.revenue?.playbackBasedCpm ? `CPM $${data.revenue.playbackBasedCpm.toFixed(2)}` : "" },
  ];

  return (
    <div className="grid">
      <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
        <select className="input small-select" value={channel} onChange={(e) => setChannel(e.target.value)}>
          {accounts.map((a) => <option key={a.channelId} value={a.channelId}>{a.title}</option>)}
        </select>
        <div className="tabs">
          {PERIODS.map((p) => (
            <button key={p.d} className={range.kind === "days" && range.days === p.d && !showCustom ? "active" : ""} onClick={() => { setShowCustom(false); setRange({ kind: "days", days: p.d }); }}>{p.l}</button>
          ))}
          <button className={range.kind === "all" && !showCustom ? "active" : ""} onClick={() => { setShowCustom(false); setRange({ kind: "all" }); }} data-test="range-all">Весь час</button>
          <button className={showCustom || range.kind === "custom" ? "active" : ""} onClick={() => setShowCustom(true)}>Період…</button>
        </div>
        {showCustom && (
          <div className="row range-pick">
            <input type="date" className="input" value={custom.start} max={custom.end} onChange={(e) => setCustom({ ...custom, start: e.target.value })} />
            <span className="faint">—</span>
            <input type="date" className="input" value={custom.end} min={custom.start} max={isoDay(new Date())} onChange={(e) => setCustom({ ...custom, end: e.target.value })} />
            <button className="btn small primary" disabled={!custom.start || !custom.end} onClick={() => { setRange({ kind: "custom", ...custom }); setShowCustom(false); }}>Показати</button>
          </div>
        )}
        <div style={{ flex: 1 }} />
        {data && <span className="faint" style={{ fontSize: 12 }}>{data.start} — {data.end}{monthly ? " · по місяцях" : ""} · дані YouTube відстають на 1–3 дні</span>}
        <button className="btn small" onClick={() => load(true)} disabled={busy}>{busy ? <span className="spin" /> : <Icon name="refresh" size={14} />} Оновити</button>
      </div>
      {accounts.find((a) => a.channelId === channel)?.error && <div className="error-box">{accounts.find((a) => a.channelId === channel)!.error}</div>}
      {error && <div className="error-box">{error}</div>}
      {busy && !data && <div className="card muted"><span className="spin" /> Завантажую аналітику…</div>}

      {data && (
        <>
          <div className="grid kpi">
            {kpis.map((k) => (
              <div key={k.l} className="card kpi-card" title={(k as any).hint || ""}>
                <div className="label">{k.l}</div>
                <div className="value">{k.v}</div>
                <div className="delta">{k.d ? <span className={k.d.cls}>{k.d.text} до попереднього періоду</span> : (k as any).hint || " "}</div>
              </div>
            ))}
          </div>

          <div className="grid halves">
            <div className="card">
              <h3>Перегляди</h3>
              <ResponsiveContainer width="100%" height={220}>
                <AreaChart data={daily}>
                  <defs><linearGradient id="av" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e8343c" stopOpacity={0.35} /><stop offset="1" stopColor="#e8343c" stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis dataKey="day" tickFormatter={dayTick} stroke="var(--faint)" fontSize={11} minTickGap={20} />
                  <YAxis tickFormatter={compact} stroke="var(--faint)" fontSize={11} width={44} />
                  <Tooltip formatter={(v) => num(v as number)} contentStyle={tooltipStyle} />
                  <Area dataKey="views" name="Перегляди" stroke="#e8343c" strokeWidth={2} fill="url(#av)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <div className="card">
              <h3>Час перегляду (години)</h3>
              <ResponsiveContainer width="100%" height={220}>
                <AreaChart data={daily}>
                  <defs><linearGradient id="aw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#4c8dff" stopOpacity={0.35} /><stop offset="1" stopColor="#4c8dff" stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis dataKey="day" tickFormatter={dayTick} stroke="var(--faint)" fontSize={11} minTickGap={20} />
                  <YAxis tickFormatter={compact} stroke="var(--faint)" fontSize={11} width={44} />
                  <Tooltip formatter={(v) => (v as number).toFixed(1)} contentStyle={tooltipStyle} />
                  <Area dataKey="hours" name="Години" stroke="#4c8dff" strokeWidth={2} fill="url(#aw)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <div className="card">
              <h3>Підписники {monthly ? "за місяць" : "за день"}</h3>
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={daily}>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis dataKey="day" tickFormatter={dayTick} stroke="var(--faint)" fontSize={11} minTickGap={20} />
                  <YAxis stroke="var(--faint)" fontSize={11} width={40} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <ReferenceLine y={0} stroke="var(--faint)" />
                  <Bar dataKey="subscribersGained" name="Нові" fill="#2fbf71" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="subscribersLost" name="Відписались" fill="#e8343c" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="card">
              <h3>Дохід {monthly ? "за місяць" : "за день"}</h3>
              {revenueDaily.length && !data.revenueError ? (
                <ResponsiveContainer width="100%" height={200}>
                  <LineChart data={revenueDaily}>
                    <CartesianGrid stroke="var(--line)" vertical={false} />
                    <XAxis dataKey="day" tickFormatter={dayTick} stroke="var(--faint)" fontSize={11} minTickGap={20} />
                    <YAxis stroke="var(--faint)" fontSize={11} width={44} tickFormatter={(v) => `$${v}`} />
                    <Tooltip formatter={(v) => `$${(v as number).toFixed(2)}`} contentStyle={tooltipStyle} />
                    <Line dataKey="estimatedRevenue" name="Дохід" stroke="#f4b740" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              ) : <div className="sub">Дохід показується лише для каналів у Партнерській програмі YouTube.</div>}
            </div>
          </div>

          <div className="card">
            <h3>Найкращі відео за період</h3>
            <div className="table-wrap">
              <table className="video-table">
                <thead><tr><th>Відео</th><th>Перегляди</th><th>Години</th><th>Сер. перегляд</th><th>% перегляду</th><th>Підписки</th><th /></tr></thead>
                <tbody>
                  {data.top.map((v) => (
                    <tr key={v.video} className="clickable" onClick={() => setVideo(v)}>
                      <td><div className="row" style={{ gap: 10 }}>{v.thumbnail && <img src={v.thumbnail} className="vthumb" alt="" />}<span className="ellipsis" style={{ maxWidth: 420 }}>{v.title || v.video}</span></div></td>
                      <td>{num(v.views)}</td>
                      <td>{compact(v.estimatedMinutesWatched / 60)}</td>
                      <td>{duration(Math.round(v.averageViewDuration || 0))}</td>
                      <td>{v.averageViewPercentage != null ? `${v.averageViewPercentage.toFixed(0)}%` : "—"}</td>
                      <td>{v.subscribersGained ? `+${num(v.subscribersGained)}` : "—"}</td>
                      <td><Icon name="chart" size={14} /></td>
                    </tr>
                  ))}
                  {!data.top.length && <tr><td colSpan={7} className="sub">За цей період переглядів немає.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid three">
            <div className="card">
              <h3>Джерела трафіку</h3>
              {(data.traffic || []).slice(0, 10).map((r) => (
                <BarRow key={r.insightTrafficSourceType} label={TRAFFIC[r.insightTrafficSourceType] || r.insightTrafficSourceType} value={r.views} share={r.views / trafficTotal} />
              ))}
              {!data.traffic.length && <div className="sub">Немає даних</div>}
            </div>
            <div className="card">
              <h3>Країни</h3>
              {(data.countries || []).map((r) => <BarRow key={r.country} label={country(r.country)} value={r.views} share={r.views / ((data.countries[0]?.views as number) || 1)} />)}
              {!data.countries.length && <div className="sub">Немає даних</div>}
            </div>
            <div className="card">
              <h3>Пристрої</h3>
              {(data.devices || []).map((r) => <BarRow key={r.deviceType} label={DEVICES[r.deviceType] || r.deviceType} value={r.views} share={r.views / devTotal} pct />)}
              {data.contentType.length > 0 && (
                <>
                  <h3 style={{ marginTop: 16 }}>Тип контенту</h3>
                  {data.contentType.map((r) => <BarRow key={r.creatorContentType} label={CONTENT[r.creatorContentType] || r.creatorContentType} value={r.views} share={r.views / (data.contentType.reduce((s, x) => s + (x.views || 0), 0) || 1)} pct />)}
                </>
              )}
            </div>
          </div>
        </>
      )}

      {video && <VideoModal channelId={channel} video={video} onClose={() => setVideo(null)} />}
    </div>
  );
}

function BarRow({ label, value, share, pct }: { label: string; value: number; share: number; pct?: boolean }) {
  return (
    <div className="bar-row">
      <div className="row" style={{ justifyContent: "space-between", fontSize: 13 }}>
        <span className="ellipsis">{label}</span>
        <span className="faint">{pct ? `${(share * 100).toFixed(0)}%` : compact(value)}</span>
      </div>
      <div className="progress mini"><div style={{ width: `${Math.max(2, share * 100)}%` }} /></div>
    </div>
  );
}

function VideoModal({ channelId, video, onClose }: { channelId: string; video: TopVideo; onClose: () => void }) {
  const [d, setD] = useState<VideoAnalytics | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.videoAnalytics(channelId, video.video, video.publishedAt || 0).then((r) => (r.ok ? setD(r.data!) : setError(r.error || "Помилка")));
  }, [video.video]);
  const retention = useMemo(() => (d?.retention || []).map((r) => ({
    t: Math.round((r.elapsedVideoTimeRatio || 0) * (video.durationSec || 0)),
    pct: (r.audienceWatchRatio || 0) * 100,
    rel: r.relativeRetentionPerformance,
  })), [d]);
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="card modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="row mb">
          <h3 style={{ margin: 0 }} className="ellipsis">{video.title || video.video}</h3>
          <div style={{ flex: 1 }} />
          <button className="btn small ghost" onClick={() => api.openExternal(`https://studio.youtube.com/video/${video.video}/analytics`)}><Icon name="external" size={13} /> Studio</button>
          <button className="btn ghost icon-btn" onClick={onClose}><Icon name="x" /></button>
        </div>
        {error && <div className="error-box">{error}</div>}
        {!d && !error && <div className="muted"><span className="spin" /> Завантажую…</div>}
        {d && (
          <div className="col">
            <div className="row" style={{ gap: 24, flexWrap: "wrap" }}>
              <div><div className="faint">Перегляди</div><b style={{ fontSize: 20 }}>{num(d.totals?.views)}</b></div>
              <div><div className="faint">Сер. перегляд</div><b style={{ fontSize: 20 }}>{duration(Math.round(d.totals?.averageViewDuration || 0))}</b></div>
              <div><div className="faint">% перегляду</div><b style={{ fontSize: 20 }}>{d.totals?.averageViewPercentage != null ? d.totals.averageViewPercentage.toFixed(0) + "%" : "—"}</b></div>
              <div><div className="faint">Лайки</div><b style={{ fontSize: 20 }}>{num(d.totals?.likes)}</b></div>
              <div><div className="faint">Підписки</div><b style={{ fontSize: 20 }}>{d.totals?.subscribersGained ? "+" + num(d.totals.subscribersGained) : "—"}</b></div>
            </div>
            <h3 style={{ marginTop: 8 }}>Утримання аудиторії</h3>
            {retention.length ? (
              <ResponsiveContainer width="100%" height={240}>
                <AreaChart data={retention}>
                  <defs><linearGradient id="ar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e8343c" stopOpacity={0.3} /><stop offset="1" stopColor="#e8343c" stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis dataKey="t" tickFormatter={(s) => duration(s)} stroke="var(--faint)" fontSize={11} minTickGap={30} />
                  <YAxis stroke="var(--faint)" fontSize={11} width={40} tickFormatter={(v) => `${Math.round(v)}%`} />
                  <Tooltip labelFormatter={(s) => duration(s as number)} formatter={(v) => `${(v as number).toFixed(1)}%`} contentStyle={tooltipStyle} />
                  <Area dataKey="pct" name="Дивляться" stroke="#e8343c" strokeWidth={2} fill="url(#ar)" />
                </AreaChart>
              </ResponsiveContainer>
            ) : <div className="sub">YouTube ще не порахував утримання для цього відео (треба більше переглядів).</div>}
            <div className="faint" style={{ fontSize: 12 }}>100% = усі, хто почав дивитись. Підйоми — місця, які передивляються.</div>
          </div>
        )}
      </div>
    </div>
  );
}
