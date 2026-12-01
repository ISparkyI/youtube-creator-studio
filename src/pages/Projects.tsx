import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import Icon from "../components/Icon";
import ThumbnailEditor from "../components/ThumbnailEditor";
import MetaEditor from "../components/MetaEditor";
import UploadModal from "../components/UploadModal";
import { dateTime, duration, MONTHS_SHORT, timeOnly } from "../format";
import { humanize } from "../../shared/meta";
import type { JobProgress, Pattern, Recording, RecordSettings, Slot, UnityItem, UnityProject, UploadJob } from "../../shared/types";

const RESOLUTIONS = [
  { label: "1080p", w: 1920, h: 1080, mbps: 40 },
  { label: "1440p", w: 2560, h: 1440, mbps: 60 },
  { label: "4K", w: 3840, h: 2160, mbps: 85 },
  { label: "Shorts 9:16", w: 1080, h: 1920, mbps: 30 },
];

const ACTIVE_STAGES = ["launching", "waiting", "preparing", "recording", "finalizing"];

function optValue(s: RecordSettings, i: UnityItem, key: string): string {
  return s.options?.[i.id]?.[key] ?? i.options.find((o) => o.key === key)?.value ?? "";
}

function estimate(i: UnityItem | undefined, s?: RecordSettings): number {
  if (!i) return 40;
  const games = s ? Math.max(1, Number(optValue(s, i, "games") || 1)) : 1;
  if (i.avgDuration) return i.avgDuration * games;
  if (i.expected) return i.expected * games;
  return Math.min(i.maxDuration || 45, 42) + 4;
}

function eta(sec: number | null): string {
  if (sec == null) return "—";
  if (sec < 60) return `${Math.max(1, Math.round(sec))} с`;
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return m >= 60 ? `${Math.floor(m / 60)} год ${m % 60} хв` : `${m} хв ${String(s).padStart(2, "0")} с`;
}

function bytes(n: number): string {
  if (!n) return "—";
  return n > 1e9 ? (n / 1e9).toFixed(2) + " ГБ" : (n / 1e6).toFixed(0) + " МБ";
}

export default function Projects() {
  const [projects, setProjects] = useState<UnityProject[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [job, setJob] = useState<JobProgress | null>(null);
  const [error, setError] = useState("");

  const load = async () => {
    const list = await api.listProjects();
    setProjects(list);
    setSelected((s) => (s && list.some((p) => p.id === s) ? s : list[0]?.id ?? null));
  };
  const loadRecordings = async () => setRecordings(await api.listRecordings());

  useEffect(() => {
    load();
    loadRecordings();
    api.getJob().then(setJob);
    const off1 = api.onJob(setJob);
    const off2 = api.onDataChanged((w) => {
      if (w === "projects") load();
      if (w === "recordings") loadRecordings();
    });
    // Unity open/closed and the bridge manifest can change at any time
    const t = setInterval(load, 4000);
    return () => { off1(); off2(); clearInterval(t); };
  }, []);

  const project = projects?.find((p) => p.id === selected) || null;

  const add = async () => {
    setError("");
    const r = await api.addProject();
    if (r.ok && r.project) { await load(); setSelected(r.project.id); }
    else if (r.error) setError(r.error);
  };

  if (!projects) return null;

  if (!projects.length) {
    return (
      <div className="card empty">
        <div className="big"><Icon name="unity" size={44} /></div>
        <h3>Додай свій проєкт Unity</h3>
        <p className="muted" style={{ maxWidth: 520, margin: "0 auto 18px" }}>
          Вибери папку проєкту (наприклад <code>D:\UnityProjects\YouTube\YouTubeProjectSimulations</code>). Програма знайде потрібну версію Unity,
          покаже список симуляцій і записуватиме відео однією кнопкою.
        </p>
        <button className="btn primary" onClick={add}><Icon name="plus" /> Вибрати папку проєкту</button>
        {error && <div className="error-box mt">{error}</div>}
      </div>
    );
  }

  const running = !!job && ACTIVE_STAGES.includes(job.stage);

  return (
    <div className="grid">
      <div className="row" style={{ flexWrap: "wrap" }}>
        {projects.map((p) => (
          <button key={p.id} className={"chip project-chip" + (p.id === selected ? " accent" : "")} onClick={() => setSelected(p.id)}>
            <Icon name="unity" size={14} /> {p.name}
          </button>
        ))}
        <button className="btn small ghost" onClick={add}><Icon name="plus" size={14} /> Додати проєкт</button>
      </div>
      {error && <div className="error-box">{error}</div>}

      {project && (
        <>
          <ProjectCard project={project} onChanged={load} />
          <div className="grid rec-layout">
            <ItemsCard project={project} disabled={running} onSaved={(p) => setProjects((l) => l!.map((x) => (x.id === p.id ? p : x)))} />
            <RecordCard project={project} job={job && job.projectId === project.id ? job : null} busyElsewhere={running && job!.projectId !== project.id}
                        onSaved={(p) => setProjects((l) => l!.map((x) => (x.id === p.id ? p : x)))} />
          </div>
          <RecordingsList recordings={recordings.filter((r) => r.projectId === project.id)} />
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ project header

function ProjectCard({ project: p, onChanged }: { project: UnityProject; onChanged: () => void }) {
  const [msg, setMsg] = useState("");
  const [reloading, setReloading] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const reload = async () => {
    setReloading(true); setErrors([]);
    setMsg(p.unityOpen ? "Unity перекомпілює скрипти…" : "");
    const before = p.items.map((i) => i.id);
    const r = await api.reloadProject(p.id);
    setReloading(false);
    onChanged();
    const now = await api.refreshProject(p.id);
    const added = (now?.items || []).filter((i) => !before.includes(i.id)).map((i) => i.id);
    const removed = before.filter((id) => !(now?.items || []).some((i) => i.id === id));
    setErrors(r.errors);
    setMsg(r.ok
      ? [r.closed ? r.message : "Оновлено", added.length ? `нові: ${added.join(", ")}` : "", removed.length ? `зникли: ${removed.join(", ")}` : "", !r.closed && !added.length && !removed.length ? "список без змін" : ""].filter(Boolean).join(" · ")
      : r.message);
  };
  const open = async () => {
    const r = await api.openInUnity(p.id);
    setMsg(r.ok ? (p.unityOpen ? "Unity вже відкритий." : "Запускаю Unity…") : r.error || "");
  };
  return (
    <div className="card">
      <div className="row" style={{ alignItems: "flex-start" }}>
        <div className="project-icon"><Icon name="unity" size={26} /></div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="ch-title">{p.name}</div>
          <div className="faint ellipsis" title={p.path}>{p.path}</div>
          <div className="row mt" style={{ flexWrap: "wrap", gap: 6 }}>
            <span className="chip">Unity {p.unityVersion || "?"}</span>
            {p.editorFound
              ? <span className="chip green" title={p.editorPath}><Icon name="check" size={12} /> редактор знайдено</span>
              : <span className="chip accent">Unity.exe не знайдено</span>}
            {p.unityOpen ? <span className="chip blue"><span className="dot" style={{ background: "var(--blue)" }} /> Unity відкритий</span> : <span className="chip">Unity закритий</span>}
            {p.bridge
              ? <span className="chip green"><Icon name="link" size={12} /> міст підключено · {p.items.length} {p.mode === "single" ? "фільмів" : "симуляцій"}</span>
              : <span className="chip amber">міст ще не відповів</span>}
          </div>
        </div>
        <div className="row">
          <button className="btn small" onClick={reload} disabled={reloading} title="Підтягнути зміни з проєкту (нові симуляції, виправлення)" data-test="reload-project">
            {reloading ? <span className="spin" /> : <Icon name="refresh" size={14} />} Оновити
          </button>
          <button className="btn small" onClick={open}><Icon name="external" size={14} /> Відкрити в Unity</button>
          <button className="btn small ghost" onClick={async () => { await api.chooseEditor(p.id); onChanged(); }}>Вказати Unity.exe</button>
          <button className="btn small ghost icon-btn" title="Прибрати зі списку (файли не видаляються)"
                  onClick={async () => { if (confirm(`Прибрати ${p.name} зі списку? Файли проєкту й записи на диску залишаться.`)) { await api.removeProject(p.id); onChanged(); } }}>
            <Icon name="trash" size={15} />
          </button>
        </div>
      </div>
      {!p.bridge && (
        <div className="hint mt">
          Програма спілкується з Unity через скрипт <code>CreatorStudioBridge.cs</code> у папці Editor проєкту.
          Він підключиться сам, щойно Unity відкриє проєкт і скомпілює скрипти. {p.unityOpen ? "Unity відкритий — зачекай кілька секунд." : "Натисни «Відкрити в Unity»."}
        </div>
      )}
      {msg && <div className={errors.length ? "error-box mt" : "muted mt"}>{msg}</div>}
      {errors.length > 0 && <pre className="md-code mt" style={{ maxHeight: 200, whiteSpace: "pre-wrap" }}>{errors.join("\n")}</pre>}
    </div>
  );
}

// ------------------------------------------------------------------ simulations in the video

function ItemsCard({ project: p, disabled, onSaved }: { project: UnityProject; disabled: boolean; onSaved: (p: UnityProject) => void }) {
  const byId = useMemo(() => new Map(p.items.map((i) => [i.id, i])), [p.items]);
  const order = p.settings.order.filter((id) => byId.has(id));
  const rest = p.items.filter((i) => !order.includes(i.id)).sort((a, b) => a.number - b.number);
  const total = order.reduce((s, id) => s + estimate(byId.get(id), p.settings), 0);

  const [local, setLocal] = useState<string[] | null>(null); // optimistic order while saving
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);      // insert position (0..order.length)
  const shown = local ?? order;

  const save = async (o: string[]) => {
    setLocal(o);
    const r = await api.saveProjectSettings(p.id, { ...p.settings, order: o });
    if (r) onSaved(r);
    setLocal(null);
  };
  const move = (i: number, d: number) => {
    const o = [...shown];
    const j = i + d;
    if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    save(o);
  };
  const toTop = (id: string) => save([id, ...shown.filter((x) => x !== id)]);
  const dropAt = (pos: number) => {
    if (!drag) return;
    const o = shown.filter((x) => x !== drag);
    const from = shown.indexOf(drag);
    const at = from >= 0 && from < pos ? pos - 1 : pos; // removing the dragged row shifts the target
    o.splice(Math.max(0, Math.min(o.length, at)), 0, drag);
    setDrag(null); setOver(null);
    save(o);
  };
  const rowDrag = (id: string) => ({
    draggable: !disabled,
    onDragStart: (e: React.DragEvent) => { setDrag(id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", id); },
    onDragEnd: () => { setDrag(null); setOver(null); },
  });
  const rowDrop = (i: number) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!drag) return;
      e.preventDefault();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setOver(e.clientY < r.top + r.height / 2 ? i : i + 1);
    },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (over != null) dropAt(over); },
  });

  if (!p.bridge) {
    return <div className="card"><h3>Що записувати</h3><div className="muted">Зʼявиться, коли міст Unity підключиться.</div></div>;
  }
  if (p.mode === "single") return <FilmPicker project={p} disabled={disabled} onSaved={onSaved} />;

  return (
    <div className="card">
      <div className="row mb">
        <h3 style={{ margin: 0 }}>Симуляції у відео</h3>
        <span className="chip">{shown.length} · ~{duration(Math.round(total))}</span>
        <div style={{ flex: 1 }} />
        <button className="btn small ghost" disabled={disabled} onClick={() => save(p.items.map((i) => i.id).sort((a, b) => byId.get(a)!.number - byId.get(b)!.number))}>Усі</button>
        <button className="btn small ghost" disabled={disabled} onClick={() => save(p.defaultOrder)}>Стандартний порядок</button>
      </div>
      <div className={"item-list" + (disabled ? " disabled" : "")}>
        {shown.map((id, i) => {
          const it = byId.get(id);
          if (!it) return null;
          return (
            <div key={id} className={"item-row" + (drag === id ? " dragging" : "") + (over === i ? " drop-before" : "") + (over === i + 1 && i === shown.length - 1 ? " drop-after" : "")}
                 {...rowDrag(id)} {...rowDrop(i)}>
              <span className="grip" title="Перетягни, щоб змінити порядок"><Icon name="grip" size={14} /></span>
              <input type="checkbox" checked onChange={() => save(shown.filter((x) => x !== id))} disabled={disabled} />
              <span className="item-n">{i + 1}</span>
              <div className="item-title">
                <b>{humanize(it.id)}</b>{i === 0 && <span className="chip accent tiny">превʼю</span>}
                <div className="faint ellipsis">{it.title}</div>
              </div>
              <span className="faint" title={it.avgDuration ? "середня тривалість у минулих записах" : "оцінка"}>{it.avgDuration ? "" : "~"}{duration(Math.round(estimate(it, p.settings)))}</span>
              <button className="btn ghost icon-btn mini" title="На самий верх (у превʼю)" disabled={disabled || i === 0} onClick={() => toTop(id)}><Icon name="top" size={15} /></button>
              <button className="btn ghost icon-btn mini" disabled={disabled || i === 0} onClick={() => move(i, -1)}><Icon name="up" size={15} /></button>
              <button className="btn ghost icon-btn mini" disabled={disabled || i === shown.length - 1} onClick={() => move(i, 1)}><Icon name="down" size={15} /></button>
            </div>
          );
        })}
        {rest.filter((it) => !shown.includes(it.id)).map((it) => (
          <div key={it.id} className={"item-row off" + (drag === it.id ? " dragging" : "")} {...rowDrag(it.id)}>
            <span className="grip" title="Перетягни вгору, щоб додати у відео"><Icon name="grip" size={14} /></span>
            <input type="checkbox" checked={false} onChange={() => save([...shown, it.id])} disabled={disabled} />
            <span className="item-n">·</span>
            <div className="item-title"><b>{humanize(it.id)}</b><div className="faint ellipsis">{it.title}</div></div>
            <span className="faint">~{duration(Math.round(estimate(it, p.settings)))}</span>
            <button className="btn ghost icon-btn mini" title="Додати на самий верх" disabled={disabled} onClick={() => toTop(it.id)}><Icon name="top" size={15} /></button>
            <span style={{ width: 64 }} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Projects that make one film per video: pick the film and set its options. */
function FilmPicker({ project: p, disabled, onSaved }: { project: UnityProject; disabled: boolean; onSaved: (p: UnityProject) => void }) {
  const selected = p.items.find((i) => i.id === p.settings.order[0]) || p.items[0];
  const save = async (patch: Partial<RecordSettings>) => {
    const r = await api.saveProjectSettings(p.id, { ...p.settings, ...patch });
    if (r) onSaved(r);
  };
  const setOpt = (key: string, value: string) => {
    const cur = p.settings.options?.[selected.id] || {};
    save({ options: { ...(p.settings.options || {}), [selected.id]: { ...cur, [key]: value } } });
  };
  return (
    <div className="card">
      <div className="row mb">
        <h3 style={{ margin: 0 }}>Що записувати</h3>
        {selected && <span className="chip">~{duration(Math.round(estimate(selected, p.settings)))}</span>}
      </div>
      <div className={"item-list" + (disabled ? " disabled" : "")}>
        {p.items.map((it) => (
          <label key={it.id} className={"item-row film" + (it.id === selected?.id ? " on" : "")}>
            <input type="radio" name={"film-" + p.id} checked={it.id === selected?.id} onChange={() => save({ order: [it.id] })} disabled={disabled} />
            <div className="item-title">
              <b>{humanize(it.id)}</b>
              <div className="faint ellipsis">{it.title}</div>
            </div>
            <span className="faint">{it.avgDuration ? "" : "~"}{duration(Math.round(estimate(it, p.settings)))}</span>
          </label>
        ))}
      </div>
      {selected && selected.options.length > 0 && (
        <div className={"film-options" + (disabled ? " disabled" : "")}>
          <div className="muted" style={{ fontSize: 12.5, marginBottom: 6 }}>Налаштування «{humanize(selected.id)}»</div>
          {selected.options.map((o) => {
            const v = optValue(p.settings, selected, o.key);
            return (
              <div key={o.key} className="row opt-row">
                <span className="opt-label">{o.label}</span>
                {o.type === "bool" ? (
                  <button className={"toggle" + (v === "true" ? " on" : "")} onClick={() => setOpt(o.key, v === "true" ? "false" : "true")} disabled={disabled} />
                ) : o.type === "int" ? (
                  <input className="input opt-input" type="number" min={o.min} max={o.max || undefined} value={v}
                         onChange={(e) => setOpt(o.key, String(Math.max(o.min, o.max ? Math.min(o.max, Number(e.target.value) || 0) : Number(e.target.value) || 0)))} disabled={disabled} />
                ) : (
                  <input className="input opt-input" value={v} onChange={(e) => setOpt(o.key, e.target.value)} disabled={disabled} />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ recording settings + progress

function RecordCard({ project: p, job, busyElsewhere, onSaved }:
  { project: UnityProject; job: JobProgress | null; busyElsewhere: boolean; onSaved: (p: UnityProject) => void }) {
  const [error, setError] = useState("");
  const [dismissed, setDismissed] = useState("");
  const s = p.settings;
  const res = RESOLUTIONS.find((r) => r.w === s.width && r.h === s.height) || RESOLUTIONS[0];
  const save = async (patch: Partial<RecordSettings>) => {
    const r = await api.saveProjectSettings(p.id, { ...s, ...patch });
    if (r) onSaved(r);
  };
  const running = !!job && ACTIVE_STAGES.includes(job.stage);

  const start = async () => {
    setError("");
    const r = await api.startRecording(p.id);
    if (!r.ok) setError(r.error || "Не вдалося почати запис");
  };

  if (job && (running || dismissed !== job.recordingId)) {
    return <JobCard job={job} onStartAgain={running ? undefined : start} onDismiss={running ? undefined : () => setDismissed(job.recordingId)} />;
  }

  return (
    <div className="card col">
      <h3>Запис</h3>
      <div className="field">Якість
        <div className="tabs">
          {RESOLUTIONS.map((r) => (
            <button key={r.label} className={r === res ? "active" : ""} onClick={() => save({ width: r.w, height: r.h, bitrateMbps: s.bitrateMbps ? r.mbps : 0 })}>{r.label}</button>
          ))}
        </div>
      </div>
      <div className="row" style={{ gap: 16 }}>
        <div className="field">Кадрів/с
          <div className="tabs">
            {[30, 60].map((f) => <button key={f} className={s.fps === f ? "active" : ""} onClick={() => save({ fps: f })}>{f}</button>)}
          </div>
        </div>
        <div className="field" style={{ flex: 1 }}>Бітрейт · {s.bitrateMbps ? `${s.bitrateMbps} Мбіт/с` : "авто (High)"}
          <input type="range" min={0} max={100} step={5} value={s.bitrateMbps} onChange={(e) => save({ bitrateMbps: Number(e.target.value) })} />
        </div>
      </div>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>Звук у відео</div>
        <button className={"toggle" + (s.audio ? " on" : "")} onClick={() => save({ audio: !s.audio })} />
      </div>
      <div className="field">Папка для відео
        <div className="row">
          <div className="input ellipsis" title={s.outputDir}>{s.outputDir}</div>
          <button className="btn small" onClick={async () => { const r = await api.chooseOutputDir(p.id); if (r) onSaved(r); }}><Icon name="folder" size={14} /></button>
        </div>
      </div>
      <div className="sub muted">
        {p.unityOpen
          ? "Unity відкритий — запис піде в ньому, а після кінця повернеться твоя сцена."
          : "Unity запуститься сам, запише відео і закриється."}
      </div>
      {error && <div className="error-box">{error}</div>}
      <button className="btn primary big-btn" onClick={start} disabled={busyElsewhere || !p.bridge || !s.order.length} data-test="record">
        <Icon name="record" fill /> Записати відео
      </button>
      {busyElsewhere && <div className="faint">Зараз записується інший проєкт.</div>}
    </div>
  );
}

const STAGE_TEXT: Record<JobProgress["stage"], string> = {
  launching: "Запускаю Unity", waiting: "Чекаю на Unity", preparing: "Готую сцену", recording: "Записую",
  finalizing: "Зберігаю відео", done: "Відео готове", error: "Помилка", cancelled: "Зупинено",
};

function JobCard({ job, onStartAgain, onDismiss }: { job: JobProgress; onStartAgain?: () => void; onDismiss?: () => void }) {
  const running = ACTIVE_STAGES.includes(job.stage);
  return (
    <div className="card col job-card">
      <div className="row">
        <h3 style={{ margin: 0 }}>{STAGE_TEXT[job.stage]}</h3>
        {running && <span className="spin" style={{ color: "var(--accent)" }} />}
        <div style={{ flex: 1 }} />
        {running
          ? <button className="btn small" onClick={() => api.cancelRecording()}><Icon name="stop" size={14} /> Зупинити</button>
          : <>
              {onStartAgain && <button className="btn small" onClick={onStartAgain}><Icon name="record" size={14} /> Записати ще раз</button>}
              {onDismiss && <button className="btn small ghost" onClick={onDismiss}><Icon name="settings" size={14} /> Налаштування</button>}
            </>}
      </div>
      <div className="job-big">
        <div className="pct">{Math.round(job.overall * 100)}%</div>
        <div className="col" style={{ gap: 2 }}>
          {running && <div><span className="muted">Залишилось </span><b>~{eta(job.etaSec)}</b></div>}
          <div className="faint">Минуло {duration(job.elapsedSec)} · у відео {duration(Math.round(job.videoSec))}{job.stage === "recording" && job.speed < 0.97 ? ` · швидкість ${Math.round(job.speed * 100)}%` : ""}</div>
        </div>
      </div>
      <div className="progress"><div style={{ width: `${job.overall * 100}%` }} /></div>
      {job.message && !running && job.stage !== "done" && <div className="error-box">{job.message}</div>}
      {running && job.message && job.stage !== "recording" && <div className="muted">{job.message}</div>}
      <div className="job-items">
        {job.items.map((it, i) => (
          <div key={it.id + i} className={"job-item " + it.state}>
            <span className="state">{it.state === "done" ? <Icon name="check" size={14} /> : it.state === "active" ? <span className="dot pulse" /> : i + 1}</span>
            <span className="name">{humanize(it.id)}</span>
            {it.state === "active" && <div className="progress mini"><div style={{ width: `${it.progress * 100}%` }} /></div>}
            <span className="faint">{it.state === "pending" ? "~" : ""}{duration(Math.round(it.seconds))}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ finished recordings

function RecordingsList({ recordings }: { recordings: Recording[] }) {
  const [thumbFor, setThumbFor] = useState<Recording | null>(null);
  const [metaFor, setMetaFor] = useState<Recording | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [patterns, setPatterns] = useState<Pattern[]>([]);
  const [uploadFor, setUploadFor] = useState<Recording | null>(null);
  const [ups, setUps] = useState<UploadJob[]>([]);

  useEffect(() => {
    api.listUploads().then(setUps);
    return api.onUpload((u) => setUps((l) => [u, ...l.filter((x) => x.id !== u.id)]));
  }, []);

  useEffect(() => {
    const now = Date.now();
    api.listSlots(now - 86400e3, now + 45 * 86400e3).then((l) => setSlots(l.filter((s) => s.status !== "published" && s.status !== "skipped")));
    api.listPatterns().then(setPatterns);
  }, [recordings]);

  if (!recordings.length) {
    return <div className="card muted">Записів ще немає. Натисни «Записати відео» — готові файли зʼявляться тут.</div>;
  }
  return (
    <div className="card">
      <h3>Записи</h3>
      <div className="rec-list">
        {recordings.map((r) => (
          <RecordingRow key={r.id} r={r} slots={slots} patterns={patterns} upload={ups.find((u) => u.recordingId === r.id && u.state !== "cancelled") || null}
                        onThumb={() => setThumbFor(r)} onMeta={() => setMetaFor(r)} onUpload={() => setUploadFor(r)} />
        ))}
      </div>
      {thumbFor && <ThumbnailEditor rec={thumbFor} onClose={() => setThumbFor(null)} />}
      {metaFor && <MetaEditor rec={metaFor} onClose={() => setMetaFor(null)} />}
      {uploadFor && <UploadModal rec={uploadFor} onClose={() => setUploadFor(null)} onMeta={() => setMetaFor(uploadFor)} />}
    </div>
  );
}

function RecordingRow({ r, slots, patterns, upload, onThumb, onMeta, onUpload }:
  { r: Recording; slots: Slot[]; patterns: Pattern[]; upload: UploadJob | null; onThumb: () => void; onMeta: () => void; onUpload: () => void }) {
  const [img, setImg] = useState<string | null>(null);
  const src = r.thumbnail || r.chapters.find((c) => c.endFrame)?.endFrame || "";
  useEffect(() => { if (src) api.readImage(src).then(setImg); else setImg(null); }, [src, r.thumbnail]);
  const pname = (id: string) => patterns.find((p) => p.id === id)?.name || "";
  const slotLabel = (s: Slot) => {
    const d = new Date(s.ts);
    return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${timeOnly(s.ts)} · ${pname(s.patternId)}`;
  };
  const linked = r.slotId ? slots.find((s) => s.id === r.slotId) : null;

  return (
    <div className="rec-row">
      <div className="rec-thumb">{img ? <img src={img} alt="" /> : <Icon name="video" size={26} />}</div>
      <div className="col" style={{ gap: 4, minWidth: 0, flex: 1 }}>
        <div className="row" style={{ gap: 8 }}>
          <b>{r.meta?.title || (r.hints ? humanize(r.settings.order?.[0] || "Відео") : `Компіляція · ${r.chapters.length || r.settings.order?.length || 0} симуляцій`)}</b>
          {r.state === "done" && <span className="chip green tiny">готово</span>}
          {r.state === "running" && <span className="chip blue tiny">записується</span>}
          {r.state === "error" && <span className="chip accent tiny">помилка</span>}
          {r.state === "cancelled" && <span className="chip tiny">зупинено</span>}
          {r.thumbnail && <span className="chip tiny"><Icon name="image" size={11} /> превʼю</span>}
          {r.meta && <span className="chip tiny"><Icon name="text" size={11} /> опис</span>}
        </div>
        <div className="faint">
          {dateTime(r.createdAt)} · {duration(Math.round(r.durationSec))} · {r.settings.width}×{r.settings.height} {r.settings.fps}fps · {bytes(r.videoBytes)}
        </div>
        {r.error && <div className="down" style={{ fontSize: 12.5 }}>{r.error}</div>}
        {upload && <UploadLine u={upload} />}
        {r.state === "done" && (
          <div className="row" style={{ flexWrap: "wrap", gap: 6, marginTop: 4 }}>
            <button className="btn small primary" onClick={() => api.openPath(r.video)}><Icon name="play" size={13} fill /> Дивитись</button>
            <button className="btn small" onClick={() => api.showInFolder(r.video)}><Icon name="folder" size={14} /> Папка</button>
            <button className="btn small" onClick={onThumb} data-test="open-thumb"><Icon name="image" size={14} /> Превʼю</button>
            <button className="btn small" onClick={onMeta} data-test="open-meta"><Icon name="text" size={14} /> Назва й опис</button>
            {!upload || upload.state === "error"
              ? <button className="btn small" onClick={onUpload} data-test="open-upload"><Icon name="upload" size={14} /> На YouTube</button>
              : null}
            <select className="input small-select" value={r.slotId || ""} onChange={(e) => api.attachSlot(r.id, e.target.value || null)}>
              <option value="">{linked || !r.slotId ? "Прикріпити до слота…" : "Слот (минув)"}</option>
              {slots.map((s) => <option key={s.id} value={s.id}>{slotLabel(s)}</option>)}
            </select>
          </div>
        )}
      </div>
      <button className="btn ghost icon-btn" title="Видалити запис"
              onClick={async () => {
                if (r.state === "running") return;
                if (!confirm("Видалити цей запис разом із папкою (відео, кадри, превʼю) з диска?")) return;
                await api.deleteRecording(r.id, true);
              }}>
        <Icon name="trash" size={15} />
      </button>
    </div>
  );
}

function UploadLine({ u }: { u: UploadJob }) {
  if (u.state === "uploading" || u.state === "queued" || u.state === "thumbnail") {
    return (
      <div className="row" style={{ gap: 10, fontSize: 12.5 }}>
        <Icon name="upload" size={13} />
        <span>{u.state === "queued" ? "У черзі на YouTube" : u.state === "thumbnail" ? "Ставлю превʼю…" : `Завантажую ${Math.round(u.progress * 100)}%`}</span>
        <div className="progress mini" style={{ width: 140 }}><div style={{ width: `${u.progress * 100}%` }} /></div>
        {u.speed > 0 && <span className="faint">{(u.speed / 1e6).toFixed(1)} МБ/с · ~{u.etaSec != null ? duration(u.etaSec) : "—"}</span>}
        <button className="btn ghost small" onClick={() => api.cancelUpload(u.id)}>Скасувати</button>
      </div>
    );
  }
  if (u.state === "done") {
    return (
      <div className="row" style={{ gap: 8, fontSize: 12.5 }}>
        <span className="up"><Icon name="check" size={13} /> На YouTube{u.params.publishAt ? ` · вийде ${new Date(u.params.publishAt).toLocaleString("uk-UA")}` : ""}</span>
        <a href="#" onClick={(e) => { e.preventDefault(); api.openExternal(`https://studio.youtube.com/video/${u.videoId}/edit`); }}>Studio</a>
        {u.warning && <span className="faint">· {u.warning}</span>}
      </div>
    );
  }
  if (u.state === "error") return <div className="down" style={{ fontSize: 12.5 }}>Завантаження: {u.error}</div>;
  return null;
}
