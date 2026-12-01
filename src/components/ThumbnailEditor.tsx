import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import Icon from "./Icon";
import { drawThumb, ensureFont, loadImage, type Frame, type ThumbOptions } from "../thumb";
import { fmtInt, humanize, statNumber } from "../../shared/meta";
import type { Recording } from "../../shared/types";

const COLORS = ["#FFD61F", "#FFFFFF", "#E8343C", "#3BE0FF", "#7CFF5B"];

export default function ThumbnailEditor({ rec, onClose }: { rec: Recording; onClose: () => void }) {
  const usable = useMemo(() => rec.chapters.map((c, i) => ({ c, i })).filter(({ c }) => c.endFrame), [rec]);
  const [idx, setIdx] = useState(usable[0]?.i ?? 0);
  const ch = rec.chapters[idx];
  const n = ch ? statNumber(ch.stat) : null;
  const unit = ch && /fruit/i.test(ch.stat) && !/ball/i.test(ch.stat) ? "FRUIT" : "BALLS";

  const [o, setO] = useState<ThumbOptions>({
    layout: "split", leftLabel: "1 BALL", rightLabel: n ? `${fmtInt(n)} ${unit}` : "", leftColor: "#FFFFFF",
    rightColor: "#FFD61F", zoom: 1, offsetY: 0,
  });
  const [frames, setFrames] = useState<{ left: Frame | null; right: Frame | null }>({ left: null, right: null });
  const [state, setState] = useState<{ busy?: boolean; saved?: string; error?: string }>({});
  const canvas = useRef<HTMLCanvasElement>(null);

  // new simulation picked: reset the right label to its count
  useEffect(() => {
    if (!ch) return;
    const k = statNumber(ch.stat);
    setO((p) => ({ ...p, rightLabel: k ? `${fmtInt(k)} ${unit}` : humanize(ch.id).toUpperCase() }));
  }, [idx]);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!ch) return;
      await ensureFont();
      const [a, b] = await Promise.all([ch.startFrame ? api.readImage(ch.startFrame) : null, ch.endFrame ? api.readImage(ch.endFrame) : null]);
      const left = a ? { img: await loadImage(a), crop: ch.crop } : null;
      const right = b ? { img: await loadImage(b), crop: ch.crop } : null;
      if (alive) setFrames({ left, right });
    })().catch(() => setState({ error: "Не вдалося прочитати кадри з папки запису." }));
    return () => { alive = false; };
  }, [idx]);

  useEffect(() => {
    if (canvas.current) drawThumb(canvas.current, frames.left, frames.right, o);
  }, [frames, o]);

  const save = async () => {
    if (!canvas.current) return;
    setState({ busy: true });
    // JPEG keeps it well under YouTube's 2 MB limit
    const r = await api.saveThumbnail(rec.id, canvas.current.toDataURL("image/jpeg", 0.94));
    setState(r.ok ? { saved: r.path } : { error: r.error });
  };

  const set = (p: Partial<ThumbOptions>) => setO((x) => ({ ...x, ...p }));

  if (!usable.length) {
    return (
      <div className="modal-back" onClick={onClose}>
        <div className="card modal" onClick={(e) => e.stopPropagation()}>
          <h3>Превʼю</h3>
          <div className="muted">У цьому записі немає кадрів для превʼю (їх знімає міст Unity під час запису).</div>
          <div className="row mt" style={{ justifyContent: "flex-end" }}><button className="btn" onClick={onClose}>Закрити</button></div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="card modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="row mb">
          <h3 style={{ margin: 0 }}>Превʼю для YouTube</h3>
          <div style={{ flex: 1 }} />
          <button className="btn ghost icon-btn" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="thumb-editor">
          <canvas ref={canvas} className="thumb-canvas" />
          <div className="col">
            <label className="field">Симуляція
              <select className="input" value={idx} onChange={(e) => setIdx(Number(e.target.value))}>
                {usable.map(({ c, i }) => <option key={i} value={i}>{i + 1}. {humanize(c.id)} — {c.stat}</option>)}
              </select>
            </label>
            <div className="tabs">
              <button className={o.layout === "split" ? "active" : ""} onClick={() => set({ layout: "split" })}>Було / стало</button>
              <button className={o.layout === "single" ? "active" : ""} onClick={() => set({ layout: "single" })}>Один кадр</button>
            </div>
            {o.layout === "split" && (
              <label className="field">Текст зліва
                <input className="input" value={o.leftLabel} onChange={(e) => set({ leftLabel: e.target.value })} />
              </label>
            )}
            <label className="field">{o.layout === "split" ? "Текст справа" : "Текст"}
              <input className="input" value={o.rightLabel} onChange={(e) => set({ rightLabel: e.target.value })} />
            </label>
            <div className="field">Колір тексту
              <div className="color-swatches">
                {COLORS.map((c) => <button key={c} className={o.rightColor === c ? "on" : ""} style={{ background: c }} onClick={() => set({ rightColor: c })} />)}
              </div>
            </div>
            <label className="field">Масштаб · {Math.round(o.zoom * 100)}%
              <input type="range" min={0.7} max={1.6} step={0.02} value={o.zoom} onChange={(e) => set({ zoom: Number(e.target.value) })} />
            </label>
            <label className="field">Зсув униз · {o.offsetY}px
              <input type="range" min={-150} max={150} step={2} value={o.offsetY} onChange={(e) => set({ offsetY: Number(e.target.value) })} />
            </label>
            {state.error && <div className="error-box">{state.error}</div>}
            {state.saved && <div className="ok-box">Збережено: {state.saved.split(/[\\/]/).pop()}</div>}
            <div className="row" style={{ marginTop: "auto" }}>
              <button className="btn primary" onClick={save} disabled={state.busy} data-test="save-thumb">
                {state.busy ? <span className="spin" /> : <Icon name="download" />} Зберегти JPG
              </button>
              {state.saved && <button className="btn" onClick={() => api.showInFolder(state.saved!)}><Icon name="folder" /> Показати</button>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
