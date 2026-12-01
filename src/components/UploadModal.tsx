import { useEffect, useState } from "react";
import { api } from "../api";
import Icon from "./Icon";
import { MONTHS_SHORT, timeOnly } from "../format";
import type { GoogleAccount, Pattern, Privacy, Recording, Slot } from "../../shared/types";

const CATEGORIES = [{ id: "24", label: "Розваги" }, { id: "20", label: "Ігри" }, { id: "28", label: "Наука й технології" }, { id: "1", label: "Фільми й анімація" }];

export default function UploadModal({ rec, onClose, onMeta }: { rec: Recording; onClose: () => void; onMeta: () => void }) {
  const [accounts, setAccounts] = useState<GoogleAccount[] | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [patterns, setPatterns] = useState<Pattern[]>([]);
  const [channelId, setChannelId] = useState("");
  const [when, setWhen] = useState<string>(rec.slotId || "now");
  const [privacy, setPrivacy] = useState<Privacy>("private");
  const [kids, setKids] = useState(false);
  const [category, setCategory] = useState("24");
  const [thumb, setThumb] = useState(!!rec.thumbnail);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.googleAccounts().then((a) => { setAccounts(a); if (a[0]) setChannelId(a[0].channelId); });
    const now = Date.now();
    api.listSlots(now + 15 * 60e3, now + 60 * 86400e3).then((l) => setSlots(l.filter((s) => ["planned", "in_progress", "ready"].includes(s.status))));
    api.listPatterns().then(setPatterns);
  }, []);

  if (!accounts) return null;
  const slotLabel = (s: Slot) => {
    const d = new Date(s.ts);
    return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${timeOnly(s.ts)} · ${patterns.find((p) => p.id === s.patternId)?.name || ""}`;
  };
  const slot = slots.find((s) => s.id === when) || null;

  const go = async () => {
    if (!rec.meta) return;
    setBusy(true); setError("");
    const r = await api.startUpload({
      recordingId: rec.id, channelId, title: rec.meta.title, description: rec.meta.description, tags: rec.meta.tags,
      categoryId: category, privacy: slot ? "private" : privacy, publishAt: slot ? slot.ts : null, madeForKids: kids,
      slotId: slot ? slot.id : rec.slotId, useThumbnail: thumb,
    });
    setBusy(false);
    if (r.ok) onClose(); else setError(r.error || "Не вдалося");
  };

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="card modal" onClick={(e) => e.stopPropagation()} style={{ width: 560 }}>
        <div className="row mb">
          <h3 style={{ margin: 0 }}>Завантажити на YouTube</h3>
          <div style={{ flex: 1 }} />
          <button className="btn ghost icon-btn" onClick={onClose}><Icon name="x" /></button>
        </div>
        {!accounts.length ? (
          <div className="muted">Спочатку підключи канал: Налаштування → Google → «Увійти через Google».</div>
        ) : !rec.meta ? (
          <div className="col">
            <div className="muted">Спершу збережи назву, опис і теги — без них YouTube не прийме відео.</div>
            <button className="btn primary" onClick={() => { onClose(); onMeta(); }}><Icon name="text" /> Назва й опис</button>
          </div>
        ) : (
          <div className="col">
            <div className="hint"><b>{rec.meta.title}</b><div className="faint" style={{ fontSize: 12 }}>{rec.meta.tags.length} тегів · {rec.thumbnail ? "превʼю готове" : "без свого превʼю"}</div></div>
            <label className="field">Канал
              <select className="input" value={channelId} onChange={(e) => setChannelId(e.target.value)}>
                {accounts.map((a) => <option key={a.channelId} value={a.channelId}>{a.title}</option>)}
              </select>
            </label>
            <label className="field">Коли опублікувати
              <select className="input" value={when} onChange={(e) => setWhen(e.target.value)}>
                <option value="now">Одразу після завантаження</option>
                {slots.map((s) => <option key={s.id} value={s.id}>За розкладом: {slotLabel(s)}</option>)}
              </select>
            </label>
            {!slot && (
              <label className="field">Доступ
                <select className="input" value={privacy} onChange={(e) => setPrivacy(e.target.value as Privacy)}>
                  <option value="private">Приватне</option>
                  <option value="unlisted">За посиланням</option>
                  <option value="public">Публічне</option>
                </select>
              </label>
            )}
            {slot && <div className="faint" style={{ fontSize: 12 }}>До часу слота відео буде приватним, потім YouTube сам зробить його публічним.</div>}
            <label className="field">Категорія
              <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
            <label className="check"><input type="checkbox" checked={thumb} disabled={!rec.thumbnail} onChange={(e) => setThumb(e.target.checked)} /> Поставити своє превʼю</label>
            <label className="check"><input type="checkbox" checked={kids} onChange={(e) => setKids(e.target.checked)} /> Відео для дітей (COPPA)</label>
            {error && <div className="error-box">{error}</div>}
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button className="btn primary" onClick={go} disabled={busy || !channelId} data-test="upload-go">{busy ? <span className="spin" /> : <Icon name="upload" />} Завантажити</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
