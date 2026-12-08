import { useState } from 'react';

export function Faq({ items }: { items: { q: string; a: string }[] }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="faq">
      {items.map((it, i) => (
        <div key={it.q} className="faq-item" data-open={open === i ? '' : undefined}>
          <h3><button aria-expanded={open === i} aria-controls={`faq-${i}`} onClick={() => setOpen(open === i ? null : i)}>{it.q}</button></h3>
          <div className="faq-a" id={`faq-${i}`} role="region"><p>{it.a}</p></div>
        </div>
      ))}
    </div>
  );
}
