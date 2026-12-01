import { useEffect, useState } from "react";
import { api } from "../api";
import Icon from "../components/Icon";
import { duration } from "../format";
import { humanize } from "../../shared/meta";
import type { Channel, GoogleAccount, PipelineConfig, PipelineRun, PipelineStep, UnityProject } from "../../shared/types";

const PRESETS: Record<"compilation" | "single", string[]> = {
  compilation: [
    "Придумай і зроби 3 нові симуляції у стилі каналу — такі, щоб кожна могла бути превʼю.",
    "Зроби 1 нову симуляцію з дуже сильним візуальним фіналом (заповнення всього кола).",
    "Подивись, які симуляції заходили найкраще, і зроби 2 нові в тому ж дусі, але з новою механікою.",
  ],
  single: [
    "Зміни нічого не треба — просто запиши новий фільм.",
    "Додай новий твіст у раунди цього фільму, щоб відео відрізнялось від попередніх.",
  ],
};

const CATEGORIES = [{ id: "24", label: "Розваги" }, { id: "20", label: "Ігри" }, { id: "28", label: "Наука й технології" }, { id: "1", label: "Фільми й анімація" }];

function eta(sec: number | null): string {
  if (sec == null) return "—";
  if (sec < 60) return `${Math.max(1, Math.round(sec))} с`;
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return m >= 60 ? `${Math.floor(m / 60)} год ${m % 60} хв` : `${m} хв ${String(s).padStart(2, "0")} с`;
}

export default function Pipeline() {
  const [projects, setProjects] = useState<UnityProject[] | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [accounts, setAccounts] = useState<GoogleAccount[]>([]);
  const [cfg, setCfg] = useState<PipelineConfig | null>(null);
  const [runState, setRun] = useState<PipelineRun | null>(null);
  const [history, setHistory] = useState<PipelineRun[]>([]);
  const [error, setError] = useState("");
  const [instrFor, setInstrFor] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [ps, cs, as, saved, st] = await Promise.all([api.listProjects(), api.listChannels(), api.googleAccounts(), api.pipelineConfig(), api.pipelineState()]);
      setProjects(ps); setChannels(cs); setAccounts(as); setRun(st);
      const own = cs.find((c) => c.own) || cs[0];
      const base: PipelineConfig = {
        projectId: ps[0]?.id || "", channelId: own?.id || null, claude: false, prompt: "", onlyNew: true, record: true, newSeed: true,
        thumbnail: true, meta: true, metaWithClaude: false, upload: false, uploadChannelId: as[0]?.channelId || "",
        privacy: "private", schedule: "slot", madeForKids: false, categoryId: "24",
      };
      const c = { ...base, ...(saved || {}) };
      if (!ps.some((p) => p.id === c.projectId)) c.projectId = ps[0]?.id || "";
      if (!as.some((a) => a.channelId === c.uploadChannelId)) c.uploadChannelId = as[0]?.channelId || "";
      setCfg(c);
      setHistory(await api.pipelineHistory());
    })();
    const off = api.onPipeline((r) => {
      setRun(r);
      if (r.state !== "running") api.pipelineHistory().then(setHistory);
    });
    return off;
  }, []);

  if (!projects || !cfg) return null;
  if (!projects.length) {
    return (
      <div className="card empty">
        <div className="big"><Icon name="pipeline" size={44} /></div>
        <h3>Спочатку додай проєкт Unity</h3>
        <p className="muted">Конвеєр бере налаштування запису з розділу «Проєкти Unity».</p>
      </div>
    );
  }

  const project = projects.find((p) => p.id === cfg.projectId) || projects[0];
  const set = (p: Partial<PipelineConfig>) => setCfg({ ...cfg, ...p });
  const running = runState?.state === "running";
  const what = project.mode === "single"
    ? humanize(project.settings.order[0] || "—")
    : `${project.settings.order.length} симуляцій${cfg.claude && cfg.onlyNew ? " (або лише нові від Claude)" : ""}`;

  const start = async () => {
    setError("");
    const r = await api.startPipeline(cfg);
    if (!r.ok) setError(r.error || "Не вдалося почати");
  };

  return (
    <div className="grid pipe-layout">
      <div className="card col pipe-form">
        <h3 style={{ margin: 0 }}>Нове відео</h3>
        <div className="row" style={{ gap: 12 }}>
          <label className="field" style={{ flex: 1 }}>Проєкт
            <select className="input" value={cfg.projectId} disabled={running} onChange={(e) => set({ projectId: e.target.value })}>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="field" style={{ flex: 1 }}>Канал (памʼять і статистика для Claude)
            <select className="input" value={cfg.channelId || ""} disabled={running} onChange={(e) => set({ channelId: e.target.value || null })}>
              <option value="">Без каналу</option>
              {channels.map((c) => <option key={c.id} value={c.id}>{c.own ? "★ " : ""}{c.title}</option>)}
            </select>
          </label>
        </div>

        <StepToggle n={1} title="Claude робить контент" on={cfg.claude} disabled={running} onChange={(v) => set({ claude: v })}
                    hint="Claude Code пише код у проєкті (нові симуляції, зміни у фільмі), Unity компілює, помилки Claude виправляє сам.">
          <textarea className="input" rows={3} value={cfg.prompt} disabled={running} placeholder="Що має зробити Claude?" onChange={(e) => set({ prompt: e.target.value })} />
          <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
            {PRESETS[project.mode].map((p) => <button key={p} className="chip" style={{ cursor: "pointer" }} disabled={running} onClick={() => set({ prompt: p })}>{p.slice(0, 60)}…</button>)}
          </div>
          <div className="row" style={{ justifyContent: "space-between" }}>
            {project.mode === "compilation"
              ? <label className="check"><input type="checkbox" checked={cfg.onlyNew} disabled={running} onChange={(e) => set({ onlyNew: e.target.checked })} /> Записати лише нові симуляції</label>
              : <span />}
            <button className="btn small ghost" onClick={() => setInstrFor(project.id)}><Icon name="text" size={13} /> Правила проєкту для Claude</button>
          </div>
        </StepToggle>

        <StepToggle n={2} title="Запис у Unity" on={cfg.record} disabled={running} onChange={(v) => set({ record: v, ...(v ? {} : { thumbnail: false, meta: false, upload: false }) })}
                    hint={`Що: ${what} · ${project.settings.width}×${project.settings.height} ${project.settings.fps} fps. Налаштовується в «Проєкти Unity».`}>
          {project.mode === "single" && (
            <label className="check"><input type="checkbox" checked={cfg.newSeed} disabled={running} onChange={(e) => set({ newSeed: e.target.checked })} /> Новий випадковий сід (інший перебіг і переможець)</label>
          )}
        </StepToggle>

        <StepToggle n={3} title="Превʼю" on={cfg.thumbnail} disabled={running || !cfg.record} onChange={(v) => set({ thumbnail: v })}
                    hint={project.mode === "single" ? "Кадр переможця з написом проєкту" : "«1 BALL» проти «N BALLS» з першої симуляції"} />

        <StepToggle n={4} title="Назва, опис, теги" on={cfg.meta} disabled={running || !cfg.record} onChange={(v) => set({ meta: v, ...(v ? {} : { upload: false }) })}
                    hint="З шаблону проєкту, з таймкодами з запису">
          <label className="check"><input type="checkbox" checked={cfg.metaWithClaude} disabled={running} onChange={(e) => set({ metaWithClaude: e.target.checked })} /> Покращити з Claude (враховує памʼять каналу)</label>
        </StepToggle>

        <StepToggle n={5} title="Завантаження на YouTube" on={cfg.upload} disabled={running || !cfg.record || !cfg.meta || !accounts.length} onChange={(v) => set({ upload: v })}
                    hint={accounts.length ? "Відео, превʼю, назва й опис — одразу на канал" : "Підключи канал: Налаштування → Google"}>
          <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
            <label className="field" style={{ flex: 1, minWidth: 180 }}>Канал
              <select className="input" value={cfg.uploadChannelId} disabled={running} onChange={(e) => set({ uploadChannelId: e.target.value })}>
                {accounts.map((a) => <option key={a.channelId} value={a.channelId}>{a.title}</option>)}
              </select>
            </label>
            <label className="field" style={{ flex: 1, minWidth: 160 }}>Коли
              <select className="input" value={cfg.schedule} disabled={running} onChange={(e) => set({ schedule: e.target.value as any })}>
                <option value="slot">У найближчий слот календаря</option>
                <option value="now">Одразу</option>
              </select>
            </label>
            <label className="field" style={{ minWidth: 150 }}>Доступ
              <select className="input" value={cfg.privacy} disabled={running || cfg.schedule === "slot"} onChange={(e) => set({ privacy: e.target.value as any })}>
                <option value="private">Приватне</option>
                <option value="unlisted">За посиланням</option>
                <option value="public">Публічне</option>
              </select>
            </label>
            <label className="field" style={{ minWidth: 150 }}>Категорія
              <select className="input" value={cfg.categoryId} disabled={running} onChange={(e) => set({ categoryId: e.target.value })}>
                {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
          </div>
          <label className="check"><input type="checkbox" checked={cfg.madeForKids} disabled={running} onChange={(e) => set({ madeForKids: e.target.checked })} /> Відео для дітей (вимога YouTube/COPPA)</label>
          {cfg.schedule === "slot" && <div className="faint" style={{ fontSize: 12 }}>За розкладом відео лишається приватним і стає публічним у час слота.</div>}
        </StepToggle>

        {error && <div className="error-box">{error}</div>}
        {running
          ? <button className="btn big-btn" onClick={() => api.cancelPipeline()}><Icon name="stop" size={15} /> Зупинити конвеєр</button>
          : <button className="btn primary big-btn" onClick={start} data-test="pipeline-start"><Icon name="play" size={15} fill /> Запустити</button>}
      </div>

      <div className="col" style={{ gap: 18, minWidth: 0 }}>
        {runState ? <RunCard run={runState} /> : (
          <div className="card muted">Тут буде видно кожен крок: що робить Claude, як іде запис, скільки лишилось до готового відео.</div>
        )}
        {history.filter((h) => h.id !== runState?.id).length > 0 && (
          <div className="card">
            <h3>Попередні запуски</h3>
            {history.filter((h) => h.id !== runState?.id).slice(0, 8).map((h) => (
              <div key={h.id} className="row hist-row">
                <span className={"dot " + (h.state === "done" ? "ok" : h.state === "running" ? "" : "bad")} />
                <span className="ellipsis" style={{ flex: 1 }}>{new Date(h.startedAt).toLocaleString("uk-UA")} · {projects.find((p) => p.id === h.config.projectId)?.name || ""}</span>
                <span className="faint">{h.state === "done" ? "готово" : h.state === "cancelled" ? "зупинено" : h.state === "error" ? "помилка" : "…"} · {duration(Math.round(((h.endedAt || Date.now()) - h.startedAt) / 1000))}</span>
                {h.videoId && <button className="btn small ghost" onClick={() => api.openExternal(`https://youtu.be/${h.videoId}`)}><Icon name="external" size={13} /></button>}
              </div>
            ))}
          </div>
        )}
      </div>

      {instrFor && <InstructionsModal projectId={instrFor} onClose={() => setInstrFor(null)} />}
    </div>
  );
}

function StepToggle({ n, title, hint, on, disabled, onChange, children }:
  { n: number; title: string; hint: string; on: boolean; disabled?: boolean; onChange: (v: boolean) => void; children?: React.ReactNode }) {
  return (
    <div className={"pipe-step" + (on ? " on" : "")}>
      <div className="row">
        <div className="pipe-n">{n}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 650 }}>{title}</div>
          <div className="faint" style={{ fontSize: 12 }}>{hint}</div>
        </div>
        <button className={"toggle" + (on ? " on" : "")} disabled={disabled} onClick={() => onChange(!on)} />
      </div>
      {on && children && <div className="col pipe-sub">{children}</div>}
    </div>
  );
}

const STATE_ICON: Record<PipelineStep["state"], string> = { pending: "", running: "", done: "check", error: "x", skipped: "" };

function RunCard({ run }: { run: PipelineRun }) {
  const [open, setOpen] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const running = run.state === "running";
  const elapsed = Math.round(((run.endedAt || now) - run.startedAt) / 1000);
  return (
    <div className="card col job-card">
      <div className="row">
        <h3 style={{ margin: 0 }}>{running ? "Конвеєр працює" : run.state === "done" ? "Відео готове" : run.state === "cancelled" ? "Зупинено" : "Помилка"}</h3>
        {running && <span className="spin" style={{ color: "var(--accent)" }} />}
      </div>
      <div className="job-big">
        <div className="pct">{Math.round(run.overall * 100)}%</div>
        <div className="col" style={{ gap: 2 }}>
          {running && <div><span className="muted">Залишилось </span><b>~{eta(run.etaSec)}</b></div>}
          <div className="faint">Минуло {duration(elapsed)}</div>
        </div>
      </div>
      <div className="progress"><div style={{ width: `${run.overall * 100}%` }} /></div>
      {run.error && run.state !== "cancelled" && <div className="error-box" style={{ whiteSpace: "pre-wrap" }}>{run.error}</div>}
      <div className="pipe-steps">
        {run.steps.filter((s) => s.state !== "skipped").map((s) => {
          const secs = s.state === "running" ? (now - s.startedAt) / 1000 : s.endedAt ? (s.endedAt - s.startedAt) / 1000 : s.estSec;
          return (
            <div key={s.id} className={"pipe-row " + s.state}>
              <div className="row" style={{ gap: 10 }} onClick={() => setOpen(open === s.id ? null : s.id)}>
                <span className="state">{s.state === "running" ? <span className="dot pulse" /> : STATE_ICON[s.state] ? <Icon name={STATE_ICON[s.state]} size={14} /> : "·"}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="name">{s.title}</div>
                  {s.detail && <div className="faint ellipsis" style={{ fontSize: 12 }}>{s.detail}</div>}
                </div>
                {s.state === "running" && <div className="progress mini" style={{ width: 110 }}><div style={{ width: `${s.progress * 100}%` }} /></div>}
                <span className="faint" style={{ minWidth: 52, textAlign: "right" }}>{s.state === "pending" ? "~" : ""}{duration(Math.round(secs))}</span>
              </div>
              {open === s.id && s.log.length > 0 && <div className="pipe-log mono">{s.log.slice(-40).map((l, i) => <div key={i}>{l}</div>)}</div>}
            </div>
          );
        })}
      </div>
      {!running && run.recordingId && (
        <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          <button className="btn small" onClick={async () => { const r = (await api.listRecordings()).find((x) => x.id === run.recordingId); if (r) api.showInFolder(r.video); }}><Icon name="folder" size={14} /> Папка з відео</button>
          {run.videoId && <button className="btn small primary" onClick={() => api.openExternal(`https://studio.youtube.com/video/${run.videoId}/edit`)}><Icon name="external" size={14} /> Відкрити в YouTube Studio</button>}
        </div>
      )}
    </div>
  );
}

function InstructionsModal({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => { api.projectInstructions(projectId).then(setText); }, [projectId]);
  if (text == null) return null;
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="card modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="row mb">
          <h3 style={{ margin: 0 }}>Правила проєкту для Claude</h3>
          <div style={{ flex: 1 }} />
          <button className="btn ghost icon-btn" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="sub muted mb">Claude читає це перед кожним завданням у цьому проєкті: як влаштований код, стиль, чого не чіпати.</div>
        <textarea className="input mono" rows={18} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row mt" style={{ justifyContent: "flex-end" }}>
          <button className="btn primary" onClick={async () => { await api.setProjectInstructions(projectId, text); onClose(); }}><Icon name="check" /> Зберегти</button>
        </div>
      </div>
    </div>
  );
}
