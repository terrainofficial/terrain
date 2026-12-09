import { useEffect, useRef, useState } from 'react';
import { WorldRenderer, type WorldMode } from '../world/WorldRenderer';
import { resolveTimezoneLocation } from '../world/skyClock';
import { useMedia } from '../ui';
import type { QualityTier } from '@terrain/shared';

export interface WorldHandle { current: WorldRenderer | null }
export const worldRef: WorldHandle = { current: null };
const listeners = new Set<() => void>();
export const onWorld = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

function webglOk() { try { const c = document.createElement('canvas'); return !!c.getContext('webgl2'); } catch { return false; } }

/** Single persistent world canvas behind every route. Falls back to a static CSS gradient if WebGL2 is unavailable. */
export function World({ mode, quality, location, reducedMotion, blur = 'soft' }: { blur?: 'off' | 'soft' | 'strong'; mode: WorldMode; quality: QualityTier; location: { lat: number; lon: number } | null; reducedMotion: 'system' | 'on' | 'off' }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const sysReduce = useMedia('(prefers-reduced-motion: reduce)');
  const reduce = reducedMotion === 'on' || (reducedMotion === 'system' && sysReduce);
  useEffect(() => {
    if (!ref.current) return;
    if (!webglOk()) { setFailed(true); return; }
    let w: WorldRenderer;
    try { w = new WorldRenderer({ canvas: ref.current, quality, mode, geo: location ?? resolveTimezoneLocation().geo, reducedMotion: reduce }); }
    catch (e) { console.warn('World failed to start', e); setFailed(true); return; }
    worldRef.current = w; w.start(); listeners.forEach((l) => l());
    return () => { w.dispose(); worldRef.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { worldRef.current?.setMode(mode); }, [mode]);
  useEffect(() => { worldRef.current?.setQuality(quality); }, [quality]);
  useEffect(() => { if (location) worldRef.current?.setGeo(location); }, [location]);
  useEffect(() => { worldRef.current?.setReducedMotion(reduce); }, [reduce]);
  const px = blur === 'off' ? 0 : (blur === 'strong' ? 1.7 : 1) * (mode === 'story' ? 6 : 14);
  return <>
    <div id="world-fallback" style={{ background: 'linear-gradient(#233a52 0%, #6f8fa6 48%, #3b4f2c 52%, #1b2a15 100%)' }} aria-hidden="true" />
    {!failed && <canvas id="world" ref={ref} aria-hidden="true" />}
    <div className="world-scrim" style={{ '--world-blur': `${px}px`, '--world-tint': blur === 'off' ? 0 : mode === 'story' ? 0.1 : 0.22 } as React.CSSProperties} />
  </>;
}
