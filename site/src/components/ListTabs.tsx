import { useState, type ReactNode } from 'react';

export interface TabItem { title: string; body: string }

/** Accordion-style tab list. The active item fills a progress underline and then advances; hovering pauses it. */
export function ListTabs({ items, onChange, dur = 7 }: { items: TabItem[]; onChange?: (i: number) => void; dur?: number }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const set = (n: number) => { setI(n); onChange?.(n); };
  return (
    <div className={`tabs ${paused ? 'paused' : ''}`} role="tablist" style={{ ['--dur' as string]: `${dur}s` }} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      {items.map((t, n) => (
        <button key={t.title} role="tab" className="tab" aria-selected={i === n} onClick={() => set(n)} onAnimationEnd={() => i === n && set((n + 1) % items.length)}>
          <b>{t.title}</b><p>{t.body}</p>
        </button>
      ))}
    </div>
  );
}
export const Stage = ({ children }: { children: ReactNode }) => <div className="stage">{children}</div>;
