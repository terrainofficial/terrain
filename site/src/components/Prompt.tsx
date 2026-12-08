import { useEffect, useState } from 'react';
import { APP_URL } from '../env';

const IDEAS = ['Ask an agent to triage my open GitHub issues', 'Connect an MCP server and list its tools', 'Summarize this week’s pull requests', 'Review a branch before I merge it'];

/** The prompt box hands your text to the app, where you pick an agent and send it. Nothing is sent from the site. */
export function Prompt({ id, placeholder = true }: { id: string; placeholder?: boolean }) {
  const [text, setText] = useState('');
  const [typed, setTyped] = useState('');
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (!placeholder || focus || text || matchMedia('(prefers-reduced-motion: reduce)').matches) { setTyped(IDEAS[0]!); return; }
    let i = 0, c = 0, dir = 1, t: ReturnType<typeof setTimeout>;
    const tick = () => {
      const s = IDEAS[i]!;
      c += dir; setTyped(s.slice(0, c));
      if (dir === 1 && c >= s.length) { dir = -1; t = setTimeout(tick, 1800); return; }
      if (dir === -1 && c <= 0) { dir = 1; i = (i + 1) % IDEAS.length; }
      t = setTimeout(tick, dir === 1 ? 42 : 18);
    };
    t = setTimeout(tick, 600); return () => clearTimeout(t);
  }, [focus, text, placeholder]);
  const go = () => { location.href = `${APP_URL}/app${text.trim() ? `?prompt=${encodeURIComponent(text.trim().slice(0, 2000))}` : ''}`; };
  return (
    <form className="prompt" onSubmit={(e) => { e.preventDefault(); go(); }}>
      <label htmlFor={id} className="sr-only">Describe what you want an agent to do</label>
      <textarea id={id} value={text} rows={2} maxLength={2000} onChange={(e) => setText(e.target.value)} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(); } }}
        placeholder={focus ? 'Describe what you want an agent to do' : ''} />
      {!text && !focus && <span className="typed" aria-hidden>{typed}<i /></span>}
      <button type="submit" className="send" aria-label="Open in Terrain"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" /></svg></button>
    </form>
  );
}
