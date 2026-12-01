import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import Icon from "./Icon";
import { drawThumb, ensureFont, loadImage, type Frame, type ThumbOptions } from "../thumb";
import { fmtInt, humanize, statNumber } from "../../shared/meta";
import type { Chapter, Recording } from "../../shared/types";

const COLORS = ["#FFD61F", "#FFFFFF", "#E8343C", "#3BE0FF", "#7CFF5B"];

interface FrameRef { key: string; path: string; label: string; chapter: Chapter; kind: "start" | "end" }

/** "1,493 BALLS" from a simulation's final counter. */
function countLabel(c: Chapter): string {
  const n = statNumber(c.stat);
  const unit = /fruit/i.test(c.stat) && !/ball/i.test(c.stat) ? "FRUIT" : "BALLS";
  return n ? `${fmtInt(n)} ${unit}` : humanize(c.id).toUpperCase();
}

export default function ThumbnailEditor({ rec, onClose }: { rec: Recording; onClose: () => void }) {
  const hints = rec.hints;
  const frames = useMemo<FrameRef[]>(() => {
    const out: FrameRef[] = [];
    rec.chapters.forEach((c, i) => {
      const name = c.title && c.title.length < 40 ? c.title : humanize(c.id);
      if (c.startFrame) out.push({ key: c.startFrame, path: c.startFrame, label: `${i + 1}. ${name} · початок`, chapter: c, kind: "start" });
      if (c.endFrame) out.push({ key: c.endFrame, path: c.endFrame, label: `${i + 1}. ${name} · фініш`, chapter: c, kind: "end" });
    });
    return out;
  }, [rec]);

  // defaults: simulations → first item, start vs end; films → the winner moment (or the last frame)
  const initial = useMemo(() => {
    if (hints?.layout === "single" || !frames.some((f) => f.kind === "end" && f.chapter === rec.chapters[0])) {
      const right = [...frames].reverse().find((f) => f.kind === "end") || frames[frames.length - 1];
      const left = frames.find((f) => f.kind === "start") || frames[0];
      return { left, right, layout: (hints?.layout || "single") as ThumbOptions["layout"] };
    }
    const c0 = rec.chapters[0];
    return { left: frames.find((f) => f.chapter === c0 && f.kind === "start") || frames[0], right: frames.find((f) => f.chapter === c0 && f.kind === "end")!, layout: "split" as const };
  }, [frames]);

  const [leftKey, setLeftKey] = useState(initial.left?.key || "");
  const [rightKey, setRightKey] = useState(initial.right?.key || "");
  const left = frames.find((f) => f.key === leftKey) || null;
  const right = frames.find((f) => f.key === rightKey) || null;

  const [o, setO] = useState<ThumbOptions>({
    layout: initial.layout,
    leftLabel: hints ? hints.left || "" : "1 BALL",
    rightLabel: hints ? hints.right || "" : initial.right ? countLabel(initial.right.chapter) : "",
    leftColor: "#FFFFFF", rightColor: "#FFD61F", zoom: 1, offsetY: 0,
  });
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
