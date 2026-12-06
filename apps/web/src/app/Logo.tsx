/** Terrain mark: a horizon line over a reflected horizon, with a single drone pixel above. */
export function Logo({ size = 22, mono = false }: { size?: number; mono?: boolean }) {
  const a = mono ? 'currentColor' : '#7bc74d';
  const b = mono ? 'currentColor' : '#e6ebe7';
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="Terrain" shapeRendering="crispEdges">
      <rect x="22" y="4" width="3" height="3" fill={a} />
      <rect x="4" y="12" width="24" height="3" fill={b} />
      <rect x="14.5" y="12" width="3" height="10" fill={b} />
      <rect x="8" y="24" width="16" height="2" fill={a} opacity=".75" />
      <rect x="12" y="28" width="8" height="2" fill={a} opacity=".4" />
    </svg>
  );
}
