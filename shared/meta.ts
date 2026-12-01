// Titles, description and tags for a recorded compilation.
import type { Chapter, RecordingHints, VideoMeta } from "./types";

export const DEFAULT_META_TEMPLATE = `{count} oddly satisfying simulations in one video 🔴
Which one did you like the most? Tell me in the comments 👇

⏱ TIMESTAMPS
{chapters}

🔔 Subscribe for new simulations every week!

#satisfying #simulation #oddlysatisfying #physics #asmr`;

/** Default for projects that make one film per video (their bridge sends title/tag hints). */
export const DEFAULT_FILM_TEMPLATE = `{title}

Who was your favorite? Tell me in the comments 👇

⏱ TIMESTAMPS
{chapters}

🔔 Subscribe for a new video every week!`;

export function defaultTemplate(hints: RecordingHints | null): string {
  return hints ? DEFAULT_FILM_TEMPLATE : DEFAULT_META_TEMPLATE;
}

const BASE_TAGS = [
  "satisfying simulation", "satisfying video", "oddly satisfying", "physics simulation", "ball simulation",
  "marble simulation", "bouncing balls", "satisfying sounds", "relaxing video", "asmr", "satisfying",
];

export function timecode(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** First number in a stat line like "BALLS: 1,493 NOTES: 132" → 1493. */
export function statNumber(stat: string): number | null {
  const m = /(\d[\d,. ]*\d|\d)/.exec(stat || "");
  if (!m) return null;
  const n = Number(m[1].replace(/[,. ]/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** "Volcano" / "ColorWar" → "Volcano" / "Color War" */
export function humanize(id: string): string {
  return id.replace(/([a-z])([A-Z])/g, "$1 $2");
}

export function fmtInt(n: number): string {
  return n.toLocaleString("en-US");
}

export function chapterLines(chapters: Chapter[]): string {
  return chapters.map((c, i) => `${timecode(i === 0 ? 0 : c.start)} ${c.title || humanize(c.id)}`).join("\n");
}

export function titleOptions(chapters: Chapter[], hints?: RecordingHints | null): string[] {
  if (hints?.titles?.length) return hints.titles.map((t) => (t.length > 100 ? t.slice(0, 99) + "…" : t));
  const hero = chapters[0];
  const count = chapters.length;
  const n = hero ? statNumber(hero.stat) : null;
  const out: string[] = [];
  if (hero && n && n > 1) {
    out.push(`1 Ball vs ${fmtInt(n)} Balls 😳 Satisfying Simulations`);
    out.push(`This ${humanize(hero.id)} Turned 1 Ball Into ${fmtInt(n)}…`);
  }
  out.push(`${count} Satisfying Simulations to Relax Your Brain 🧠`);
  out.push(`Oddly Satisfying Ball Simulations (${count} in 1)`);
  return out.map((t) => (t.length > 100 ? t.slice(0, 99) + "…" : t));
}

export function buildMeta(chapters: Chapter[], template: string, hints?: RecordingHints | null): VideoMeta {
  const hero = chapters[0];
  const n = hero ? statNumber(hero.stat) : null;
  const title = titleOptions(chapters, hints)[0] || "Satisfying Simulations";
  const description = (template || defaultTemplate(hints ?? null))
    .replace(/\{title\}/g, title)
    .replace(/\{count\}/g, String(chapters.length))
    .replace(/\{chapters\}/g, chapterLines(chapters))
    .replace(/\{hero\}/g, hero ? humanize(hero.id) : "")
    .replace(/\{heroCount\}/g, n ? fmtInt(n) : "");
  const tags = hints ? [...(hints.tags || [])] : [...BASE_TAGS];
  if (!hints) {
    for (const c of chapters) {
      const t = `${humanize(c.id).toLowerCase()} simulation`;
      if (!tags.includes(t)) tags.push(t);
    }
  }
  // YouTube allows 500 characters of tags in total
  const limited: string[] = [];
  let len = 0;
  for (const t of tags) { if (len + t.length + 1 > 480) break; limited.push(t); len += t.length + 1; }
  return { title, description, tags: limited };
}
