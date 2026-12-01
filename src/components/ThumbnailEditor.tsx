import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import Icon from "./Icon";
import { countLabel, defaultThumb, drawThumb, ensureFont, framesOf, loadImage, type Frame, type FrameRef, type ThumbOptions } from "../thumb";
import type { Recording } from "../../shared/types";

const COLORS = ["#FFD61F", "#FFFFFF", "#E8343C", "#3BE0FF", "#7CFF5B"];

export default function ThumbnailEditor({ rec, onClose }: { rec: Recording; onClose: () => void }) {
  const hints = rec.hints;
  const frames = useMemo<FrameRef[]>(() => framesOf(rec), [rec]);
  const initial = useMemo(() => defaultThumb(rec), [rec]);

  const [leftKey, setLeftKey] = useState(initial.left?.key || "");
  const [rightKey, setRightKey] = useState(initial.right?.key || "");
  const left = frames.find((f) => f.key === leftKey) || null;
  const right = frames.find((f) => f.key === rightKey) || null;

  const [o, setO] = useState<ThumbOptions>(initial.options);
  const [images, setImages] = useState<{ left: Frame | null; right: Frame | null }>({ left: null, right: null });
  const [state, setState] = useState<{ busy?: boolean; saved?: string; error?: string }>({});
  const canvas = useRef<HTMLCanvasElement>(null);

  const load = async (f: FrameRef | null): Promise<Frame | null> => {
    if (!f) return null;
    const url = await api.readImage(f.path);
    return url ? { img: await loadImage(url), crop: f.chapter.crop } : null;
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      await ensureFont();
      const [l, r] = await Promise.all([load(left), load(right)]);
      if (alive) setImages({ left: l, right: r });
    })().catch(() => setState({ error: "Не вдалося прочитати кадри з папки запису." }));
    return () => { alive = false; };
  }, [leftKey, rightKey]);

  useEffect(() => {
    if (canvas.current) drawThumb(canvas.current, images.left, images.right, o);
  }, [images, o]);

  const set = (p: Partial<ThumbOptions>) => setO((x) => ({ ...x, ...p }));

  const pickRight = (key: string) => {
    setRightKey(key);
    const f = frames.find((x) => x.key === key);
    // simulations: the right label follows the picked simulation's counter
    if (f && !hints) set({ rightLabel: countLabel(f.chapter) });
    if (f && !hints && o.layout === "split") {
      const start = frames.find((x) => x.chapter === f.chapter && x.kind === "start");
      if (start) setLeftKey(start.key);
    }
  };

  const save = async () => {
    if (!canvas.current) return;
    setState({ busy: true });
    const r = await api.saveThumbnail(rec.id, canvas.current.toDataURL("image/jpeg", 0.94));
    setState(r.ok ? { saved: r.path } : { error: r.error });
  };

  if (!frames.length) {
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

  const frameSelect = (value: string, onChange: (k: string) => void) => (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      {frames.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
    </select>
  );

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
            <div className="tabs">
              <button className={o.layout === "split" ? "active" : ""} onClick={() => set({ layout: "split" })}>Було / стало</button>
              <button className={o.layout === "single" ? "active" : ""} onClick={() => set({ layout: "single" })}>Один кадр</button>
            </div>
            {o.layout === "split" && (
              <>
                <label className="field">Кадр зліва{frameSelect(leftKey, setLeftKey)}</label>
                <label className="field">Текст зліва
                  <input className="input" value={o.leftLabel} onChange={(e) => set({ leftLabel: e.target.value })} />
                </label>
              </>
            )}
            <label className="field">{o.layout === "split" ? "Кадр справа" : "Кадр"}{frameSelect(rightKey, pickRight)}</label>
            <label className="field">{o.layout === "split" ? "Текст справа" : "Текст"}
              <input className="input" value={o.rightLabel} onChange={(e) => set({ rightLabel: e.target.value })} />
            </label>
            <div className="field">Колір тексту
              <div className="color-swatches">
                {COLORS.map((c) => <button key={c} className={o.rightColor === c ? "on" : ""} style={{ background: c }} onClick={() => set({ rightColor: c })} />)}
              </div>
            </div>
            <label className="field">Масштаб · {Math.round(o.zoom * 100)}%
              <input type="range" min={0.7} max={1.8} step={0.02} value={o.zoom} onChange={(e) => set({ zoom: Number(e.target.value) })} />
            </label>
            <label className="field">Зсув униз · {o.offsetY}px
              <input type="range" min={-200} max={200} step={2} value={o.offsetY} onChange={(e) => set({ offsetY: Number(e.target.value) })} />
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
