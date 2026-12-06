/** Small, safe markdown renderer (no innerHTML). Streaming-friendly: an unterminated code fence renders as an open block. */
import { Fragment, useState, type ReactNode } from 'react';

export type Block =
  | { t: 'p'; text: string } | { t: 'h'; level: number; text: string } | { t: 'code'; lang: string; code: string; open: boolean }
  | { t: 'ul' | 'ol'; items: string[] } | { t: 'quote'; text: string } | { t: 'hr' }
  | { t: 'table'; head: string[]; rows: string[][] };

const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const out: Block[] = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i]!;
    const fence = /^(\s*)(```+|~~~+)\s*([\w+#.-]*)/.exec(l);
    if (fence) {
      const mark = fence[2]![0]!.repeat(fence[2]!.length); const code: string[] = []; i++;
      let closed = false;
      while (i < lines.length) { if (lines[i]!.trim().startsWith(mark) && lines[i]!.trim().replace(new RegExp(`^${mark[0]}+`), '') === '') { closed = true; i++; break; } code.push(lines[i]!); i++; }
      out.push({ t: 'code', lang: fence[3] ?? '', code: code.join('\n'), open: !closed }); continue;
    }
    if (!l.trim()) { i++; continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(l);
    if (h) { out.push({ t: 'h', level: h[1]!.length, text: h[2]!.replace(/\s+#+\s*$/, '') }); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push({ t: 'hr' }); i++; continue; }
    if (/^\s*>/.test(l)) { const q: string[] = []; while (i < lines.length && /^\s*>/.test(lines[i]!)) q.push(lines[i++]!.replace(/^\s*>\s?/, '')); out.push({ t: 'quote', text: q.join('\n') }); continue; }
    if (l.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1]!)) {
      const head = cells(l); i += 2; const rows: string[][] = [];
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim()) rows.push(cells(lines[i++]!));
      out.push({ t: 'table', head, rows }); continue;
    }
    const li = /^\s*([-*+]|\d+[.)])\s+/.exec(l);
    if (li) {
      const ordered = /\d/.test(li[1]!); const items: string[] = [];
      while (i < lines.length) {
        const m = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]!);
        if (m && /\d/.test(m[1]!) === ordered) { items.push(m[2]!); i++; }
        else if (/^\s{2,}\S/.test(lines[i]!) && items.length) { items[items.length - 1] += ` ${lines[i]!.trim()}`; i++; }
        else break;
      }
      out.push({ t: ordered ? 'ol' : 'ul', items }); continue;
    }
    const p: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(\s*(```|~~~)|#{1,6}\s|\s*>|\s*([-*+]|\d+[.)])\s)/.test(lines[i]!)) p.push(lines[i++]!);
    out.push({ t: 'p', text: p.join('\n') });
  }
  return out;
}

export const safeUrl = (u: string) => (/^(https?:|mailto:)/i.test(u.trim()) ? u.trim() : null);

const INLINE = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\*\*([^*]+?)\*\*|(?<![\w*])\*([^*\n]+?)\*(?![\w*])|~~([^~]+?)~~|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<)]+[^\s<).,;:!?'"])/g;
export function inline(text: string, key = 'i'): ReactNode[] {
  const out: ReactNode[] = []; let last = 0, n = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    const k = `${key}${n++}`;
    if (m[2] !== undefined) out.push(<code key={k} className="md-ic">{m[2]}</code>);
    else if (m[3] !== undefined) out.push(<strong key={k}>{inline(m[3], k)}</strong>);
    else if (m[4] !== undefined) out.push(<em key={k}>{inline(m[4], k)}</em>);
    else if (m[5] !== undefined) out.push(<del key={k}>{m[5]}</del>);
    else if (m[6] !== undefined) { const u = safeUrl(m[7]!); out.push(u ? <a key={k} href={u} target="_blank" rel="noopener noreferrer nofollow" className="link">{m[6]}</a> : m[0]); }
    else if (m[8] !== undefined) out.push(<a key={k} href={m[8]} target="_blank" rel="noopener noreferrer nofollow" className="link">{m[8]}</a>);
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
const withBreaks = (t: string, k: string) => t.split('\n').map((ln, i) => <Fragment key={i}>{i > 0 && <br />}{inline(ln, `${k}${i}`)}</Fragment>);

// ---- minimal highlighter: comments, strings, numbers, keywords
const KW = /^(?:const|let|var|function|return|if|else|for|while|import|from|export|default|class|new|await|async|try|catch|throw|true|false|null|undefined|def|self|None|True|False|fn|pub|use|mut|impl|struct|enum|match|in|of|type|interface|extends|public|private|static|void|int|string|bool|package|func|go|select)$/;
const TOKEN = /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(\b\d[\d_.]*\b)|([A-Za-z_$][\w$]*)/g;
export function highlight(code: string, lang: string): ReactNode[] {
  if (/^(json|jsonc)$/.test(lang) === false && /^(text|txt|diff|md|markdown|)$/.test(lang) && lang !== '') return [code];
  const out: ReactNode[] = []; let last = 0, n = 0;
  for (const m of code.matchAll(TOKEN)) {
    if (m.index! > last) out.push(code.slice(last, m.index));
    const cls = m[1] ? 'c' : m[2] ? 's' : m[3] ? 'n' : KW.test(m[4]!) ? 'k' : null;
    // `#` is only a comment for scripting languages
    const isHashComment = m[1]?.startsWith('#') && !/^(py|python|sh|bash|shell|zsh|yaml|yml|toml|rb|ruby|)$/.test(lang);
    out.push(cls && !isHashComment ? <span key={n++} className={`hl-${cls}`}>{m[0]}</span> : m[0]);
    last = m.index! + m[0].length;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}

export function CodeBlock({ lang, code, open }: { lang: string; code: string; open?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1400); } catch { /* clipboard unavailable */ } };
  return (
    <figure className="md-code">
      <figcaption><span>{lang || 'text'}</span><button type="button" onClick={copy} aria-label="Copy code">{copied ? 'Copied' : 'Copy'}</button></figcaption>
      <pre tabIndex={0}><code>{open ? code : highlight(code, lang)}{open && <span className="caret-blink" aria-hidden />}</code></pre>
    </figure>
  );
}

export function Markdown({ text }: { text: string }) {
  const blocks = parseBlocks(text);
  return (
    <div className="md">
      {blocks.map((b, i) => {
        const k = `b${i}`;
        switch (b.t) {
          case 'p': return <p key={k}>{withBreaks(b.text, k)}</p>;
          case 'h': { const H = `h${Math.min(6, b.level + 1)}` as 'h2'; return <H key={k}>{inline(b.text, k)}</H>; }
          case 'code': return <CodeBlock key={k} lang={b.lang} code={b.code} open={b.open} />;
          case 'ul': return <ul key={k}>{b.items.map((x, j) => <li key={j}>{inline(x, `${k}${j}`)}</li>)}</ul>;
          case 'ol': return <ol key={k}>{b.items.map((x, j) => <li key={j}>{inline(x, `${k}${j}`)}</li>)}</ol>;
          case 'quote': return <blockquote key={k}>{withBreaks(b.text, k)}</blockquote>;
          case 'hr': return <hr key={k} />;
          case 'table': return <div key={k} className="md-table"><table><thead><tr>{b.head.map((c, j) => <th key={j}>{inline(c, `${k}h${j}`)}</th>)}</tr></thead><tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, q) => <td key={q}>{inline(c, `${k}${j}${q}`)}</td>)}</tr>)}</tbody></table></div>;
        }
      })}
    </div>
  );
}
