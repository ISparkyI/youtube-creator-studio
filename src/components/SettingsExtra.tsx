import { useEffect, useState } from "react";
import { api } from "../api";
import Icon from "./Icon";
import type { ClaudeInfo, GoogleAccount, GoogleConfig } from "../../shared/types";

export function GoogleSettings() {
  const [cfg, setCfg] = useState<GoogleConfig | null>(null);
  const [accounts, setAccounts] = useState<GoogleAccount[]>([]);
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [help, setHelp] = useState(false);

  const load = async () => {
    const c = await api.googleConfig();
    setCfg(c); setId(c.clientId); setAccounts(await api.googleAccounts());
    if (!c.clientId) setHelp(true);
  };
  useEffect(() => { load(); }, []);
  if (!cfg) return null;

  const saveCfg = async () => {
    const c = await api.setGoogleConfig(id, secret ? secret : null);
    setCfg(c); setSecret("");
    setMsg({ ok: true, text: "Збережено. Тепер натисни «Увійти через Google»." });
  };
  const signIn = async () => {
    setBusy(true); setMsg(null);
    const r = await api.googleSignIn();
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: `Підключено: ${r.account!.title}` } : { ok: false, text: r.error || "Не вдалося" });
    setAccounts(await api.googleAccounts());
  };
  const ext = (u: string) => (e: React.MouseEvent) => { e.preventDefault(); api.openExternal(u); };

  return (
    <div className="card col">
      <h3>Google: аналітика й завантаження</h3>
      <div className="sub">
        Вхід через Google дає програмі аналітику як у YouTube Studio і дозволяє завантажувати відео на твої канали.
        Доступ зберігається зашифрованим лише на цьому ПК; відкликати можна будь-коли тут або в myaccount.google.com/permissions.
      </div>

      {accounts.map((a) => (
        <div key={a.channelId} className="row account-row">
          {a.thumbnail ? <img src={a.thumbnail} className="avatar" alt="" /> : <div className="avatar" />}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{a.title}</div>
            <div className={a.error ? "down" : "faint"} style={{ fontSize: 12 }}>{a.error || "підключено"}</div>
          </div>
          {a.error && <button className="btn small" onClick={signIn} disabled={busy}>Увійти знову</button>}
          <button className="btn small ghost" onClick={async () => { if (confirm(`Відключити ${a.title}?`)) { await api.googleRemove(a.channelId); load(); } }}>Відключити</button>
        </div>
      ))}

      <div className="row">
        <button className="btn primary" onClick={signIn} disabled={busy || !cfg.clientId || !cfg.hasSecret}>
          {busy ? <span className="spin" /> : <Icon name="google" size={15} />} {accounts.length ? "Підключити ще канал" : "Увійти через Google"}
        </button>
        {busy && <span className="faint">Заверши вхід у браузері…</span>}
        <div style={{ flex: 1 }} />
        <button className="btn small ghost" onClick={() => setHelp(!help)}>{help ? "Сховати" : "Як отримати Client ID"}</button>
      </div>
      {msg && <div className={msg.ok ? "ok-box" : "error-box"}>{msg.text}</div>}

      {help && (
        <div className="hint col" style={{ gap: 8 }}>
          <b>Один раз, ~5 хвилин (у тому ж проєкті Google Cloud, де ключ API):</b>
          <div>1. <a href="#" onClick={ext("https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com")}>Увімкни YouTube Analytics API</a> (YouTube Data API v3 вже увімкнений).</div>
          <div>2. <a href="#" onClick={ext("https://console.cloud.google.com/auth/branding")}>Google Auth Platform → Branding</a>: назва «Creator Studio», твоя пошта. Audience: <b>External</b>, у Test users додай свою пошту Google.</div>
          <div>3. <a href="#" onClick={ext("https://console.cloud.google.com/auth/clients")}>Clients → Create client</a> → тип <b>Desktop app</b> → Create. Скопіюй Client ID і Client secret сюди.</div>
          <div>4. Натисни «Увійти через Google», вибери канал (бренд-акаунт, якщо канал на ньому) і постав усі галочки.</div>
          <div className="faint">Поки застосунок у режимі Testing, Google просить входити заново раз на 7 днів — програма покаже, коли треба. Щоб цього не було, у Audience натисни «Publish app» (перевірка Google для власного використання не потрібна, просто зʼявиться попередження «неперевірений застосунок»).</div>
        </div>
      )}

      <div className="row">
        <input className="input" placeholder="Client ID (…apps.googleusercontent.com)" value={id} onChange={(e) => setId(e.target.value)} />
      </div>
      <div className="row">
        <input className="input" type="password" placeholder={cfg.hasSecret ? "Client secret збережено (встав новий, щоб замінити)" : "Client secret"} value={secret} onChange={(e) => setSecret(e.target.value)} />
        <button className="btn" onClick={saveCfg} disabled={!id.trim() || (!secret.trim() && id === cfg.clientId)}><Icon name="check" /> Зберегти</button>
      </div>
      <div className="faint" style={{ fontSize: 12 }}>
        Про завантаження: раніше YouTube блокував як приватні відео з «неперевірених» API-проєктів, у свіжій документації це обмеження вже не згадується.
        Якщо після завантаження відео все ж буде «заблоковане як приватне», треба подати проєкт на аудит. Аналітика працює без аудиту.
        {" "}<a href="#" onClick={ext("https://support.google.com/youtube/contact/yt_api_form")}>Форма аудиту</a>
      </div>
    </div>
  );
}

export function ClaudeSettings() {
  const [info, setInfo] = useState<ClaudeInfo | null>(null);
  const [sl, setSl] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { api.claudeInfo().then(setInfo); api.statusLineState().then(setSl); }, []);
  if (!info) return null;
  return (
    <div className="card col">
      <h3>Claude</h3>
      <div className="sub">Асистент і конвеєр працюють через Claude Code з твоєю підпискою Claude.</div>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <div>{info.found ? `Claude Code ${info.version}` : "Claude Code не знайдено"}</div>
          <div className="sub ellipsis" style={{ maxWidth: 480 }}>{info.found ? info.path : "Встанови: irm https://claude.ai/install.ps1 | iex — і увійди командою claude"}</div>
        </div>
        <div className="row">
          <button className="btn small" onClick={async () => setInfo(await api.claudeInfo(true))}><Icon name="refresh" size={14} /> Перевірити</button>
          <button className="btn small ghost" onClick={async () => setInfo(await api.chooseClaude())}>Вказати файл…</button>
        </div>
      </div>
      <CommandsToggle />
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <div>Ліміти з термінального Claude Code</div>
          <div className="sub">Додає в status line Claude Code крихітний скрипт, що передає програмі відсотки лімітів, коли ти працюєш з Claude Code в терміналі (попередній status line зберігається).</div>
        </div>
        <button className={"toggle" + (sl ? " on" : "")} onClick={async () => {
          const r = await api.setStatusLine(!sl);
          if (r.ok) setSl(!sl); else setMsg(r.error || "Помилка");
        }} />
      </div>
      {msg && <div className="error-box">{msg}</div>}
    </div>
  );
}

function CommandsToggle() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { api.getSettings().then((s) => setOn(s.claudeCommands)); }, []);
  if (on == null) return null;
  return (
    <div className="row" style={{ justifyContent: "space-between" }}>
      <div>
        <div>Claude може запускати команди</div>
        <div className="sub">Авто-режим Claude Code: Claude сам запускає PowerShell, Python тощо (наприклад, щоб зробити картинку превʼю), а окремий запобіжник перевіряє кожну дію й блокує незворотні чи руйнівні. Вимкни — і Claude лише читатиме та редагуватиме файли.</div>
      </div>
      <button className={"toggle" + (on ? " on" : "")} onClick={async () => { const s = await api.setSettings({ claudeCommands: !on }); setOn(s.claudeCommands); }} />
    </div>
  );
}
