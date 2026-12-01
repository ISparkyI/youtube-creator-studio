// A small, safe Markdown renderer for Claude's answers (no HTML injection).
import { Fragment, type ReactNode } from "react";
import { api } from "../api";

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const rx = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^)\s]+)\)|https?:\/\/[^\s)]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = rx.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const k = `${key}-${i++}`;
    if (t.startsWith("**")) out.push(<b key={k}>{t.slice(2, -2)}</b>);
    else if (t.startsWith("*")) out.push(<i key={k}>{t.slice(1, -1)}</i>);
    else if (t.startsWith("`")) out.push(<code key={k}>{t.slice(1, -1)}</code>);
    else if (t.startsWith("[")) {
      const label = t.slice(1, t.indexOf("]"));
      const url = m[2];
      out.push(<a key={k} href="#" onClick={(e) => { e.preventDefault(); api.openExternal(url); }}>{label}</a>);
    } else out.push(<a key={k} href="#" onClick={(e) => { e.preventDefault(); api.openExternal(t); }}>{t}</a>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export default function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const parts = text.split(/```/);
  parts.forEach((part, pi) => {
    if (pi % 2 === 1) {
      const nl = part.indexOf("\n");
      const code = nl >= 0 ? part.slice(nl + 1) : part;
      blocks.push(<pre key={`c${pi}`} className="md-code"><code>{code.replace(/\n$/, "")}</code></pre>);
      return;
    }
    const lines = part.split("\n");
    let list: { ordered: boolean; items: ReactNode[] } | null = null;
    let para: string[] = [];
    const flushPara = () => {
      if (para.length) blocks.push(<p key={`p${pi}-${blocks.length}`}>{inline(para.join(" "), `p${pi}-${blocks.length}`)}</p>);
      para = [];
    };
    const flushList = () => {
      if (!list) return;
      const items = list.items.map((it, i) => <li key={i}>{it}</li>);
      blocks.push(list.ordered ? <ol key={`l${pi}-${blocks.length}`}>{items}</ol> : <ul key={`l${pi}-${blocks.length}`}>{items}</ul>);
      list = null;
    };
    lines.forEach((raw, li) => {
      const line = raw.trimEnd();
      const h = /^(#{1,4})\s+(.*)$/.exec(line);
      const b = /^\s*[-*•]\s+(.*)$/.exec(line);
      const n = /^\s*\d+[.)]\s+(.*)$/.exec(line);
      if (h) { flushPara(); flushList(); blocks.push(<div key={`h${pi}-${li}`} className={`md-h md-h${h[1].length}`}>{inline(h[2], `h${pi}-${li}`)}</div>); }
      else if (b || n) {
        flushPara();
        const ordered = !!n;
        if (!list || list.ordered !== ordered) { flushList(); list = { ordered, items: [] }; }
        list.items.push(<Fragment key={li}>{inline((b || n)![1], `i${pi}-${li}`)}</Fragment>);
      } else if (!line.trim()) { flushPara(); flushList(); }
      else { flushList(); para.push(line); }
    });
    flushPara();
    flushList();
  });
  return <div className="md">{blocks}</div>;
}
