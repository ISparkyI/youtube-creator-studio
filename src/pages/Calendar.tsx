import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import Icon from "../components/Icon";
import { WEEKDAYS, timeOnly, dateTime } from "../format";
import type { Pattern, Slot, SlotStatus, Channel } from "../../shared/types";
import { useChannels } from "./Channels";

const COLORS = ["#e8343c", "#f5a524", "#22c55e", "#3b82f6", "#a855f7", "#ec4899", "#14b8a6"];
const STATUS: { id: SlotStatus; label: string; cls: string }[] = [
  { id: "planned", label: "Заплановано", cls: "" },
  { id: "in_progress", label: "У роботі", cls: "amber" },
  { id: "ready", label: "Готово", cls: "blue" },
  { id: "published", label: "Викладено", cls: "green" },
  { id: "skipped", label: "Пропущено", cls: "" },
];
const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0]; // week starts on Monday

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function newPattern(): Pattern {
  return {
    id: Math.random().toString(36).slice(2, 10), name: "Довге відео", channelId: null, kind: "long",
    weekdays: [6], everyDays: 0, times: ["12:00"], startDate: today(), color: COLORS[0], remindMinutes: 60, active: true,
  };
}

export function usePatterns(): Pattern[] {
  const [p, setP] = useState<Pattern[]>([]);
  useEffect(() => {
    const load = () => api.listPatterns().then(setP);
    load();
    return api.onDataChanged((w) => { if (w === "calendar") load(); });
  }, []);
  return p;
}

export default function CalendarPage() {
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const patterns = usePatterns();
  const [channels] = useChannels();
  const [slots, setSlots] = useState<Slot[]>([]);
  const [editing, setEditing] = useState<Pattern | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);

  // 6-week grid starting on Monday
  const days = useMemo(() => {
    const first = new Date(month);
    const offset = (first.getDay() + 6) % 7;
    const start = new Date(first); start.setDate(first.getDate() - offset);
    return Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  }, [month]);

  const loadSlots = () => {
    const from = days[0].getTime();
    const to = new Date(days[41]).setHours(23, 59, 59, 999);
    api.listSlots(from, to).then(setSlots);
  };
  useEffect(() => {
    loadSlots();
    return api.onDataChanged((w) => { if (w === "calendar") loadSlots(); });
  }, [days, patterns]);

  const pmap = new Map(patterns.map((p) => [p.id, p]));
  const todayKey = new Date().toDateString();

  return (
    <div className="cal-wrap">
      <div className="card">
        <div className="cal-head">
          <button className="btn icon-btn" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><Icon name="chevL" /></button>
          <h2>{month.toLocaleDateString("uk-UA", { month: "long", year: "numeric" })}</h2>
          <button className="btn icon-btn" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><Icon name="chevR" /></button>
          <button className="btn small" onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }}>Сьогодні</button>
        </div>
        <div className="cal-grid">
          {DOW_ORDER.map((d) => <div key={d} className="cal-dow">{WEEKDAYS[d]}</div>)}
          {days.map((d) => {
            const key = d.toDateString();
            const items = slots.filter((s) => new Date(s.ts).toDateString() === key);
            return (
              <div key={key} className={"cal-day" + (d.getMonth() !== month.getMonth() ? " other" : "") + (key === todayKey ? " today" : "")}>
                <div className="num">{d.getDate()}</div>
                {items.map((s) => {
                  const p = pmap.get(s.patternId);
                  return (
                    <div key={s.id} className={"slot-pill " + s.status} style={{ borderLeftColor: p?.color || "var(--faint)" }}
                         onClick={() => setSlot(s)} title={`${p?.name || ""} ${timeOnly(s.ts)}`}>
                      <b>{timeOnly(s.ts)}</b> {s.title || p?.name || "Слот"}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      <div className="col">
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
            <h3 style={{ margin: 0 }}>Патерни викладання</h3>
            <button className="btn small primary" onClick={() => setEditing(newPattern())}><Icon name="plus" size={15} /> Новий</button>
          </div>
          {!patterns.length && <div className="sub">Задай, коли ти викладаєш відео, наприклад «щосуботи о 12:00», і календар сам розставить наступні дати та нагадає.</div>}
          {patterns.map((p) => (
            <div key={p.id} className="upcoming-item" style={{ cursor: "pointer" }} onClick={() => setEditing(p)}>
              <span className="dot" style={{ background: p.color, width: 12, height: 12 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{p.name} {!p.active && <span className="chip">вимкнено</span>}</div>
                <div className="sub">
                  {p.everyDays > 0 ? everyLabel(p.everyDays) : DOW_ORDER.filter((d) => p.weekdays.includes(d)).map((d) => WEEKDAYS[d]).join(", ")} · {p.times.join(", ")}
                  {p.channelId && " · " + (channels.find((c) => c.id === p.channelId)?.title || "")}
                </div>
              </div>
              <span className="chip">{p.kind === "short" ? "шортс" : "довге"}</span>
            </div>
          ))}
        </div>
        <Upcoming slots={slots} patterns={pmap} onOpen={setSlot} />
      </div>

      {editing && <PatternEditor value={editing} channels={channels} onClose={() => setEditing(null)} />}
      {slot && <SlotEditor value={slot} pattern={pmap.get(slot.patternId)} onClose={() => setSlot(null)} />}
    </div>
  );
}

function Upcoming({ slots, patterns, onOpen }: { slots: Slot[]; patterns: Map<string, Pattern>; onOpen: (s: Slot) => void }) {
  const next = slots.filter((s) => s.ts >= Date.now() - 3600e3 && s.status !== "published" && s.status !== "skipped").slice(0, 6);
  return (
    <div className="card">
      <h3>Найближчі</h3>
      {!next.length && <div className="sub">Немає запланованих викладань.</div>}
      {next.map((s) => {
        const p = patterns.get(s.patternId);
        const st = STATUS.find((x) => x.id === s.status)!;
        return (
          <div key={s.id} className="upcoming-item" style={{ cursor: "pointer" }} onClick={() => onOpen(s)}>
            <span className="dot" style={{ background: p?.color }} />
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600 }}>{s.title || p?.name}</div>
              <div className="sub">{dateTime(s.ts)}</div>
            </div>
            <span className={"chip " + st.cls}>{st.label}</span>
          </div>
        );
      })}
    </div>
  );
}

function PatternEditor({ value, channels, onClose }: { value: Pattern; channels: Channel[]; onClose: () => void }) {
  const [p, setP] = useState<Pattern>(value);
  const [time, setTime] = useState("18:00");
  const set = (patch: Partial<Pattern>) => setP({ ...p, ...patch });
  const toggleDay = (d: number) => set({ weekdays: p.weekdays.includes(d) ? p.weekdays.filter((x) => x !== d) : [...p.weekdays, d] });
  const addTime = () => { if (time && !p.times.includes(time)) set({ times: [...p.times, time].sort() }); };
  // a time typed in the field but not added with the button still counts when the list is empty
  const effectiveTimes = p.times.length ? p.times : time ? [time] : [];
  const save = async () => { await api.savePattern({ ...p, times: effectiveTimes }); onClose(); };
  const remove = async () => { if (confirm("Видалити патерн?")) { await api.deletePattern(p.id); onClose(); } };

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="card modal col" onClick={(e) => e.stopPropagation()}>
        <h3>Патерн викладання</h3>
        <label className="field">Назва<input className="input" value={p.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <div className="row">
          <label className="field" style={{ flex: 1 }}>Канал
            <select className="input" value={p.channelId || ""} onChange={(e) => set({ channelId: e.target.value || null })}>
              <option value="">— будь-який —</option>
              {channels.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </label>
          <label className="field" style={{ width: 140 }}>Тип
            <select className="input" value={p.kind} onChange={(e) => set({ kind: e.target.value as Pattern["kind"] })}>
              <option value="long">Довге відео</option>
              <option value="short">Шортс</option>
            </select>
          </label>
        </div>
        <div className="field">Як часто
          <div className="tabs">
            <button className={!p.everyDays ? "active" : ""} onClick={() => set({ everyDays: 0 })}>Дні тижня</button>
            <button className={p.everyDays > 0 ? "active" : ""} onClick={() => set({ everyDays: p.everyDays || 2 })} data-test="every-mode">Кожні N днів</button>
          </div>
        </div>
        {!p.everyDays ? (
          <div className="weekday-picker">
            {DOW_ORDER.map((d) => <button key={d} className={p.weekdays.includes(d) ? "on" : ""} onClick={() => toggleDay(d)}>{WEEKDAYS[d]}</button>)}
          </div>
        ) : (
          <div className="col" style={{ gap: 8 }}>
            <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
              {[1, 2, 3, 4, 7].map((n) => (
                <button key={n} className={"btn small" + (p.everyDays === n ? " primary" : "")} onClick={() => set({ everyDays: n })}>{everyLabel(n)}</button>
              ))}
              <span className="row" style={{ gap: 6, fontSize: 13 }}>
                кожні <input className="input" type="number" min={1} max={60} value={p.everyDays} style={{ width: 70, padding: "6px 8px" }}
                             onChange={(e) => set({ everyDays: Math.max(1, Math.min(60, Number(e.target.value) || 1)) })} /> дн.
              </span>
            </div>
            <div className="faint" style={{ fontSize: 12 }}>Найближчі дні: {nextDays(p).join(", ")} — відлік від дати «Починаючи з».</div>
          </div>
        )}
        <label className="field">Час (за твоїм часовим поясом)
          <div className="row" style={{ flexWrap: "wrap" }}>
            {p.times.map((t) => (
              <span key={t} className="chip">{t}
                <button className="btn ghost" style={{ padding: 0 }} onClick={() => set({ times: p.times.filter((x) => x !== t) })}><Icon name="x" size={13} /></button>
              </span>
            ))}
            <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ width: 120 }} />
            <button className="btn small" onClick={addTime}><Icon name="plus" size={14} /> Додати час</button>
          </div>
          {!p.times.length && time && <div className="faint" style={{ fontSize: 12 }}>Збережеться з часом {time}. Ще один час — кнопкою «Додати час».</div>}
        </label>
        <div className="row">
          <label className="field" style={{ flex: 1 }}>Починаючи з<input className="input" type="date" value={p.startDate} onChange={(e) => set({ startDate: e.target.value })} /></label>
          <label className="field" style={{ flex: 1 }}>Нагадати за (хв)<input className="input" type="number" min={0} value={p.remindMinutes} onChange={(e) => set({ remindMinutes: Number(e.target.value) })} /></label>
        </div>
        <label className="field">Колір
          <div className="color-swatches">
            {COLORS.map((c) => <button key={c} className={p.color === c ? "on" : ""} style={{ background: c }} onClick={() => set({ color: c })} />)}
          </div>
        </label>
        <div className="row"><button className={"toggle" + (p.active ? " on" : "")} onClick={() => set({ active: !p.active })} /> Активний</div>
        <div className="row mt">
          {value.name && <button className="btn ghost" onClick={remove}><Icon name="trash" /> Видалити</button>}
          <div style={{ flex: 1 }} />
          <button className="btn" onClick={onClose}>Скасувати</button>
          <button className="btn primary" onClick={save} disabled={!p.name.trim() || (!p.everyDays && !p.weekdays.length) || !effectiveTimes.length}
                  title={!p.name.trim() ? "Впиши назву" : !p.everyDays && !p.weekdays.length ? "Вибери хоча б один день тижня" : !effectiveTimes.length ? "Додай час" : ""}>Зберегти</button>
        </div>
      </div>
    </div>
  );
}

function SlotEditor({ value, pattern, onClose }: { value: Slot; pattern?: Pattern; onClose: () => void }) {
  const [s, setS] = useState<Slot>(value);
  const save = async () => { await api.updateSlot(s); onClose(); };
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="card modal col" onClick={(e) => e.stopPropagation()}>
        <div className="row"><span className="dot" style={{ background: pattern?.color, width: 12, height: 12 }} /><h3 style={{ margin: 0 }}>{pattern?.name || "Слот"}</h3></div>
        <div className="sub">{new Date(s.ts).toLocaleString("uk-UA", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}</div>
        <label className="field">Назва відео<input className="input" placeholder="Наприклад: These Satisfying Simulations…" value={s.title} onChange={(e) => setS({ ...s, title: e.target.value })} /></label>
        <label className="field">Статус
          <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
            {STATUS.map((st) => (
              <button key={st.id} className={"btn small" + (s.status === st.id ? " primary" : "")} onClick={() => setS({ ...s, status: st.id })}>{st.label}</button>
            ))}
          </div>
        </label>
        <label className="field">Нотатки<textarea className="input" value={s.note} onChange={(e) => setS({ ...s, note: e.target.value })} /></label>
        <div className="row mt">
          <div style={{ flex: 1 }} />
          <button className="btn" onClick={onClose}>Скасувати</button>
          <button className="btn primary" onClick={save}>Зберегти</button>
        </div>
      </div>
    </div>
  );
}

function everyLabel(n: number): string {
  if (n === 1) return "щодня";
  if (n === 2) return "через день";
  if (n === 7) return "раз на тиждень";
  return `кожні ${n} ${n < 5 ? "дні" : "днів"}`;
}

/** Preview of the next few posting days of an "every N days" pattern. */
function nextDays(p: Pattern): string[] {
  const [y, m, d] = p.startDate.split("-").map(Number);
  const start = new Date(y, (m || 1) - 1, d || 1);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const out: string[] = [];
  for (let day = new Date(Math.max(start.getTime(), today.getTime())); out.length < 5; day.setDate(day.getDate() + 1)) {
    const n = Math.round((day.getTime() - start.getTime()) / 86400e3);
    if (n >= 0 && n % p.everyDays === 0) out.push(day.toLocaleDateString("uk-UA", { day: "numeric", month: "short", weekday: "short" }));
  }
  return out;
}
