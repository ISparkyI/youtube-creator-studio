import { useEffect, useState } from "react";
import { api } from "../api";
import Icon from "./Icon";
import { buildMeta, defaultTemplate, titleOptions } from "../../shared/meta";
import type { Recording, VideoMeta } from "../../shared/types";

function CopyBtn({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button className="btn small" onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1200); }}>
      <Icon name={done ? "check" : "copy"} size={14} /> {done ? "Скопійовано" : "Копіювати"}
    </button>
  );
}

export default function MetaEditor({ rec, onClose }: { rec: Recording; onClose: () => void }) {
  const [template, setTemplate] = useState("");
  const [meta, setMeta] = useState<VideoMeta | null>(rec.meta);
  const [showTpl, setShowTpl] = useState(false);
  const [saved, setSaved] = useState(false);
  const titles = titleOptions(rec.chapters, rec.hints);
  const build = (t: string) => buildMeta(rec.chapters, t, rec.hints);

  useEffect(() => {
    api.getMetaTemplate(rec.projectId).then((saved) => {
      const t = saved ?? defaultTemplate(rec.hints);
      setTemplate(t);
      if (!rec.meta) setMeta(build(t));
    });
  }, []);

  if (!meta) return null;
  const set = (p: Partial<VideoMeta>) => { setMeta({ ...meta, ...p }); setSaved(false); };
  const tagsText = meta.tags.join(", ");

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="card modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="row mb">
          <h3 style={{ margin: 0 }}>Назва, опис і теги</h3>
          <div style={{ flex: 1 }} />
          <button className="btn ghost icon-btn" onClick={onClose}><Icon name="x" /></button>
        </div>

        <div className="col">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="muted">Назва · {meta.title.length}/100</span>
            <CopyBtn text={meta.title} />
          </div>
          <input className="input" value={meta.title} maxLength={100} onChange={(e) => set({ title: e.target.value })} />
          <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
            {titles.map((t) => (
              <button key={t} className={"chip" + (t === meta.title ? " accent" : "")} style={{ cursor: "pointer" }} onClick={() => set({ title: t })}>{t}</button>
            ))}
          </div>

          <div className="row mt" style={{ justifyContent: "space-between" }}>
            <span className="muted">Опис (таймкоди вже з запису)</span>
            <div className="row">
              <button className="btn small ghost" onClick={() => set({ description: build(template).description })}><Icon name="refresh" size={14} /> З шаблону</button>
              <CopyBtn text={meta.description} />
            </div>
          </div>
          <textarea className="input mono" rows={12} value={meta.description} onChange={(e) => set({ description: e.target.value })} />

          <div className="row mt" style={{ justifyContent: "space-between" }}>
            <span className="muted">Теги · {tagsText.length}/500</span>
            <CopyBtn text={tagsText} />
          </div>
          <textarea className="input" rows={3} value={tagsText}
                    onChange={(e) => set({ tags: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })} />

          <button className="btn ghost small" style={{ alignSelf: "flex-start" }} onClick={() => setShowTpl(!showTpl)}>
            <Icon name={showTpl ? "up" : "down"} size={14} /> Шаблон опису для цього проєкту
          </button>
          {showTpl && (
            <div className="col tpl-box">
              <div className="sub muted">Підстановки: <code>{"{title}"}</code> назва, <code>{"{chapters}"}</code> таймкоди, <code>{"{count}"}</code> кількість частин, <code>{"{hero}"}</code> перша частина, <code>{"{heroCount}"}</code> її число. Шаблон свій для кожного проєкту.</div>
              <textarea className="input mono" rows={9} value={template} onChange={(e) => setTemplate(e.target.value)} />
              <div className="row">
                <button className="btn small" onClick={async () => { await api.setMetaTemplate(rec.projectId, template); set({ description: build(template).description }); }}>
                  <Icon name="check" size={14} /> Зберегти шаблон
                </button>
                <button className="btn small ghost" onClick={() => setTemplate(defaultTemplate(rec.hints))}>Стандартний</button>
              </div>
            </div>
          )}

          <div className="row mt" style={{ justifyContent: "flex-end" }}>
            {saved && <span className="up">Збережено в metadata.txt поруч із відео</span>}
            <button className="btn primary" onClick={async () => { await api.saveMeta(rec.id, meta); setSaved(true); }}><Icon name="check" /> Зберегти</button>
          </div>
        </div>
      </div>
    </div>
  );
}
