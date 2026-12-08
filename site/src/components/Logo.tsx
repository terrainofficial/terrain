/** Terrain mark (diamond over a horizon line), redrawn from the brand logo, and the wordmark. */
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size * 1.9} height={size} viewBox="0 0 354 185" role="img" aria-label="Terrain" fill="currentColor">
      <path d="M178 0 l74 77 -74 73 -74 -73z" strokeLinejoin="round" stroke="currentColor" strokeWidth="6" />
      <rect x="0" y="163" width="354" height="22" />
    </svg>
  );
}
export function Logo({ size = 22, word = true }: { size?: number; word?: boolean }) {
  return (
    <span className="logo" style={{ display: 'inline-flex', alignItems: 'center', gap: size * 0.5 }}>
      <Mark size={size} />
      {word && <span style={{ fontFamily: 'var(--font-brand)', fontVariationSettings: '"wdth" 125', fontWeight: 700, fontSize: size * 1.05, letterSpacing: '-0.02em', lineHeight: 1 }}>terrain</span>}
    </span>
  );
}
