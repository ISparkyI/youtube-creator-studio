// Draws a YouTube thumbnail (1280x720) from frames captured by the Unity bridge:
// "1 BALL" (start of the simulation) vs "1,493 BALLS" (the moment it finished).
import type { Crop } from "../shared/types";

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
