// Draws a YouTube thumbnail (1280x720) from frames captured by the Unity bridge:
// "1 BALL" (start of the simulation) vs "1,493 BALLS" (the moment it finished).
import type { Chapter, Crop, Recording } from "../shared/types";
import { fmtInt, humanize, statNumber } from "../shared/meta";

export const THUMB_W = 1280;
export const THUMB_H = 720;
export const FONT_FAMILY = "Archivo Black";

export interface Frame { img: HTMLImageElement; crop: Crop }

export interface ThumbOptions {
  layout: "split" | "single";
  leftLabel: string;
  rightLabel: string;
  leftColor: string;
  rightColor: string;
  zoom: number;     // 1 = arena fills the panel height
  offsetY: number;  // px, moves the picture down
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image"));
    img.src = src;
  });
}

export async function ensureFont(): Promise<void> {
  try { await document.fonts.load(`80px "${FONT_FAMILY}"`); } catch { /* falls back to bold system font */ }
}

/** Draws the frame so the arena centre lands on (cx, cy) with the arena half size = half px, clipped to a rect. */
function drawFrame(ctx: CanvasRenderingContext2D, f: Frame, clip: [number, number, number, number], cx: number, cy: number, half: number) {
  const { img, crop } = f;
  const sx = (crop.cx || 0.5) * img.width, sy = (crop.cy || 0.5) * img.height;
  let scale: number;
  if ((crop.half || 0) >= 0.49) {
    // whole-frame shot (films): cover the panel, zoom on top; half/302 or half/330 is the zoom factor
    const zoom = half / (clip[2] > 700 ? 330 : 302);
    scale = Math.max(clip[2] / img.width, clip[3] / img.height) * zoom;
    cx = clip[0] + clip[2] / 2;
    cy = clip[1] + clip[3] / 2 + (cy - (clip[2] > 700 ? 420 : 418));
  } else {
    scale = half / Math.max(1, (crop.half || 0.42) * img.height);
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(...clip);
  ctx.clip();
  ctx.fillStyle = "#000";
  ctx.fillRect(...clip);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, cx - sx * scale, cy - sy * scale, img.width * scale, img.height * scale);
  ctx.restore();
}

function label(ctx: CanvasRenderingContext2D, text: string, cx: number, top: number, maxW: number, size: number, color: string) {
  if (!text.trim()) return;
  let s = size;
  for (; s > 30; s -= 2) {
    ctx.font = `${s}px "${FONT_FAMILY}", "Arial Black", sans-serif`;
    if (ctx.measureText(text).width + s * 0.25 <= maxW) break;
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;
  ctx.lineWidth = s * 0.24;
  ctx.strokeStyle = "#000";
  ctx.strokeText(text, cx, top);
  ctx.fillStyle = color;
  ctx.fillText(text, cx, top);
}

export function drawThumb(canvas: HTMLCanvasElement, left: Frame | null, right: Frame | null, o: ThumbOptions): void {
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, THUMB_W, THUMB_H);

  if (o.layout === "split") {
    const gap = 8;
    const pw = (THUMB_W - gap) / 2;
    const half = 302 * o.zoom;
    const cy = 418 + o.offsetY;
    if (left) drawFrame(ctx, left, [0, 0, pw, THUMB_H], pw / 2, cy, half);
    if (right) drawFrame(ctx, right, [pw + gap, 0, pw, THUMB_H], pw + gap + pw / 2, cy, half);
    ctx.fillStyle = "#fff";
    ctx.fillRect(pw, 0, gap, THUMB_H);
    label(ctx, o.leftLabel, pw / 2, 22, pw - 40, 78, o.leftColor);
    label(ctx, o.rightLabel, pw + gap + pw / 2, 22, pw - 40, 78, o.rightColor);
  } else {
    if (right) drawFrame(ctx, right, [0, 0, THUMB_W, THUMB_H], THUMB_W / 2, 420 + o.offsetY, 330 * o.zoom);
    label(ctx, o.rightLabel, THUMB_W / 2, 24, THUMB_W - 80, 104, o.rightColor);
  }
}

// ------------------------------------------------------------------ defaults shared by the editor and auto-render

export interface FrameRef { key: string; path: string; label: string; chapter: Chapter; kind: "start" | "end" }

/** "1,493 BALLS" from a simulation's final counter. */
export function countLabel(c: Chapter): string {
  const n = statNumber(c.stat);
  const unit = /fruit/i.test(c.stat) && !/ball/i.test(c.stat) ? "FRUIT" : "BALLS";
  return n ? `${fmtInt(n)} ${unit}` : humanize(c.id).toUpperCase();
}

export function framesOf(rec: Recording): FrameRef[] {
  const out: FrameRef[] = [];
  rec.chapters.forEach((c, i) => {
    const name = c.title && c.title.length < 40 ? c.title : humanize(c.id);
    if (c.startFrame) out.push({ key: c.startFrame, path: c.startFrame, label: `${i + 1}. ${name} · початок`, chapter: c, kind: "start" });
    if (c.endFrame) out.push({ key: c.endFrame, path: c.endFrame, label: `${i + 1}. ${name} · фініш`, chapter: c, kind: "end" });
  });
  return out;
}

/** Simulations: first item, start vs end ("1 BALL" / "N BALLS"); films: the winner moment with the project's text. */
export function defaultThumb(rec: Recording): { left: FrameRef | null; right: FrameRef | null; options: ThumbOptions } {
  const frames = framesOf(rec);
  const hints = rec.hints;
  const c0 = rec.chapters[0];
  let left: FrameRef | null, right: FrameRef | null, layout: ThumbOptions["layout"];
  if (hints?.layout === "single" || !frames.some((f) => f.kind === "end" && f.chapter === c0)) {
    right = [...frames].reverse().find((f) => f.kind === "end") || frames[frames.length - 1] || null;
    left = frames.find((f) => f.kind === "start") || frames[0] || null;
    layout = hints?.layout || "single";
  } else {
    left = frames.find((f) => f.chapter === c0 && f.kind === "start") || frames[0] || null;
    right = frames.find((f) => f.chapter === c0 && f.kind === "end") || null;
    layout = "split";
  }
  return {
    left, right,
    options: {
      layout,
      leftLabel: hints ? hints.left || "" : "1 BALL",
      rightLabel: hints ? hints.right || "" : right ? countLabel(right.chapter) : "",
      leftColor: "#FFFFFF", rightColor: "#FFD61F", zoom: 1, offsetY: 0,
    },
  };
}
