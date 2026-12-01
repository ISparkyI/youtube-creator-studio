// Posting patterns -> concrete slots. Slots are generated on the fly from the patterns;
// only slots the user touched (status/title/note) or that already notified are stored.
import { all, get, run } from "./db";
import type { Pattern, Slot, SlotStatus } from "../shared/types";

export function listPatterns(): Pattern[] {
  return all<any>("SELECT * FROM patterns ORDER BY name").map((r) => ({
    id: r.id, name: r.name, channelId: r.channel_id || null, kind: r.kind,
    weekdays: JSON.parse(r.weekdays || "[]"), everyDays: Number(r.every_days || 0), times: JSON.parse(r.times || "[]"),
    startDate: r.start_date, color: r.color, remindMinutes: r.remind_minutes, active: !!r.active,
  }));
}

export function savePattern(p: Pattern): void {
  run(`INSERT INTO patterns (id, name, channel_id, kind, weekdays, every_days, times, start_date, color, remind_minutes, active)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, channel_id=excluded.channel_id, kind=excluded.kind,
         weekdays=excluded.weekdays, every_days=excluded.every_days, times=excluded.times, start_date=excluded.start_date,
         color=excluded.color, remind_minutes=excluded.remind_minutes, active=excluded.active`,
    [p.id, p.name, p.channelId, p.kind, JSON.stringify(p.weekdays), Math.max(0, Math.round(p.everyDays || 0)), JSON.stringify(p.times),
      p.startDate, p.color, p.remindMinutes, p.active ? 1 : 0]);
}

export function deletePattern(id: string): void {
  run("DELETE FROM patterns WHERE id = ?", [id]);
  run("DELETE FROM slots WHERE pattern_id = ? AND status = 'planned'", [id]);
}

function parseDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

/** All slots (generated + stored overrides) between two timestamps. */
export function listSlots(fromTs: number, toTs: number): Slot[] {
  const stored = new Map<string, Slot>();
  for (const r of all<any>("SELECT * FROM slots WHERE ts >= ? AND ts <= ?", [fromTs, toTs]))
    stored.set(r.id, { id: r.id, patternId: r.pattern_id, ts: r.ts, status: r.status, title: r.title || "", note: r.note || "" });

  const out = new Map<string, Slot>(stored);
  for (const p of listPatterns()) {
    const every = p.everyDays > 0 ? p.everyDays : 0;
    if (!p.active || (!every && !p.weekdays.length) || !p.times.length) continue;
    const start = parseDate(p.startDate).getTime();
    const day = new Date(Math.max(fromTs, start));
    day.setHours(0, 0, 0, 0);
    for (; day.getTime() <= toTs; day.setDate(day.getDate() + 1)) {
      if (every) {
        // whole days since the start date (rounded: DST days are 23/25 hours long)
        const n = Math.round((day.getTime() - start) / 86400e3);
        if (n < 0 || n % every !== 0) continue;
      } else if (!p.weekdays.includes(day.getDay())) continue;
      for (const t of p.times) {
        const [hh, mm] = t.split(":").map(Number);
        const d = new Date(day);
        d.setHours(hh || 0, mm || 0, 0, 0);
        const ts = d.getTime();
        if (ts < fromTs || ts > toTs || ts < start) continue;
        const id = `${p.id}|${ts}`;
        if (!out.has(id)) out.set(id, { id, patternId: p.id, ts, status: "planned", title: "", note: "" });
      }
    }
  }
  return [...out.values()].sort((a, b) => a.ts - b.ts);
}

export function updateSlot(s: Slot): void {
  run(`INSERT INTO slots (id, pattern_id, ts, status, title, note) VALUES (?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET status=excluded.status, title=excluded.title, note=excluded.note`,
    [s.id, s.patternId, s.ts, s.status, s.title, s.note]);
}

/** Slots whose reminder time has come and that were not announced yet. */
export function dueReminders(now: number): { slot: Slot; pattern: Pattern }[] {
  const patterns = new Map(listPatterns().map((p) => [p.id, p]));
  const due: { slot: Slot; pattern: Pattern }[] = [];
  for (const s of listSlots(now - 3600e3, now + 7 * 86400e3)) {
    const p = patterns.get(s.patternId);
    if (!p || s.status === "published" || s.status === "skipped") continue;
    const remindAt = s.ts - p.remindMinutes * 60e3;
    if (now < remindAt || now > s.ts + 3600e3) continue;
    const row = get<{ notified: number }>("SELECT notified FROM slots WHERE id = ?", [s.id]);
    if (row?.notified) continue;
    due.push({ slot: s, pattern: p });
  }
  return due;
}

export function markNotified(s: Slot): void {
  updateSlot(s);
  run("UPDATE slots SET notified = 1 WHERE id = ?", [s.id]);
}

export function statusLabel(s: SlotStatus): string {
  return { planned: "заплановано", in_progress: "у роботі", ready: "готово", published: "викладено", skipped: "пропущено" }[s];
}
