import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { World, webglSupported, type Environment, type WorldStats, type QualityName } from './world';
import { placeFromTimezone, coarsen, type Place } from './astro';
import { useSettings } from '../data/hooks';
import { useMaybeStore } from '../data/hooks';

interface Ctx {
  world: React.MutableRefObject<World | null>;
  env: Environment | null; stats: WorldStats | null;
  supported: boolean; activeQuality: QualityName | null;
  place: Place; registerSlot: (el: HTMLElement | null) => void; setLocation: (p: 'approximate' | 'timezone') => Promise<string | null>;
}
const C = createContext<Ctx | null>(null);
export const useWorld = () => { const c = useContext(C); if (!c) throw new Error('no world'); return c; };

const PLACE_KEY = 'terrain.place.v1';
function loadPlace(): Place {
  try {
    const p = JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null') as Place | null;
    if (p && p.source === 'approximate-location') return p;
  } catch { /* ignore */ }
  return placeFromTimezone();
}

/** One persistent canvas behind both the landing page and the app. */
export function WorldProvider({ mode, children }: { mode: 'landing' | 'app'; children: ReactNode }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const worldRef = useRef<World | null>(null);
  const settings = useSettings();
  const store = useMaybeStore();
  void store;
  const [env, setEnv] = useState<Environment | null>(null);
  const [stats, setStats] = useState<WorldStats | null>(null);
  const [active, setActive] = useState<QualityName | null>(null);
  const [place, setPlace] = useState<Place>(loadPlace);
  const [supported] = useState(() => webglSupported());
  const boxRef = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const reduceOS = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const reduce = settings.reduceMotion || reduceOS;
  const initial = useRef({ q: settings.quality, reduce, place });

  useEffect(() => {
    if (!supported || !canvasRef.current) return;
    const w = new World({
      canvas: canvasRef.current, quality: initial.current.q, reduceMotion: initial.current.reduce, place: initial.current.place,
      onEnvironment: setEnv, onQualityChange: setActive,
      onStats: (s) => setStats((prev) => (prev && prev.quality === s.quality && Math.abs(prev.fps - s.fps) < 3 && prev.triangles === s.triangles ? prev : s)),
    });
    worldRef.current = w;
    if (import.meta.env.DEV) {
      // Dev-only hooks for visual checks: ?time=ISO&yaw=deg&p=scroll
      const q = new URLSearchParams(location.search);
      (window as unknown as Record<string, unknown>).__world = w;
      if (q.get('time')) w.setFixedTime(new Date(q.get('time')!));
      if (q.get('yaw')) w.lookYaw = (Number(q.get('yaw')) * Math.PI) / 180;
    }
    return () => { w.dispose(); worldRef.current = null; };
  }, [supported]);

  useEffect(() => { worldRef.current?.setMode(mode); }, [mode]);
  // The canvas lives in a fixed box that tracks a slot element (the landing hero figure); with no slot it is hidden and paused.
  useEffect(() => {
    const box = boxRef.current; if (!box) return;
    worldRef.current?.setPaused(!slot);
    if (!slot) { box.style.display = 'none'; return; }
    box.style.display = '';
    let raf = 0;
    const place = () => {
      const r = slot.getBoundingClientRect();
      box.style.transform = `translate3d(${r.left}px,${r.top}px,0)`;
      box.style.width = `${r.width}px`; box.style.height = `${r.height}px`;
      const visible = r.bottom > 0 && r.top < innerHeight;
      worldRef.current?.setPaused(!visible);
    };
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };
    place();
    addEventListener('scroll', on, { passive: true }); addEventListener('resize', on);
    const ro = new ResizeObserver(on); ro.observe(slot);
    return () => { cancelAnimationFrame(raf); removeEventListener('scroll', on); removeEventListener('resize', on); ro.disconnect(); };
  }, [slot, supported]);
  useEffect(() => { worldRef.current?.setQuality(settings.quality); }, [settings.quality]);
  useEffect(() => { worldRef.current?.setReduceMotion(reduce); }, [reduce]);
  useEffect(() => { worldRef.current?.setTimeOverride(settings.timeOverride); }, [settings.timeOverride]);
  useEffect(() => { worldRef.current?.setPlace(place); }, [place]);

  const value = useMemo<Ctx>(() => ({
    world: worldRef, registerSlot: setSlot, env, stats, supported, activeQuality: active, place,
    // Location is opt-in, coarsened to 0.5° (~50 km) and kept on this device only.
    setLocation: async (kind) => {
      if (kind === 'timezone') { localStorage.removeItem(PLACE_KEY); setPlace(placeFromTimezone()); return null; }
      if (!navigator.geolocation) return 'Location is not available in this browser.';
      return new Promise<string | null>((res) => navigator.geolocation.getCurrentPosition(
        (pos) => {
          const p: Place = { lat: coarsen(pos.coords.latitude), lon: coarsen(pos.coords.longitude), source: 'approximate-location', label: 'Approximate location' };
          localStorage.setItem(PLACE_KEY, JSON.stringify(p)); setPlace(p); res(null);
        },
        (err) => res(err.code === err.PERMISSION_DENIED ? 'Location permission was denied. Using your timezone instead.' : 'Could not determine location. Using your timezone instead.'),
        { maximumAge: 3600_000, timeout: 10_000 },
      ));
    },
  }), [env, stats, supported, active, place]);

  return (
    <C.Provider value={value}>
      <div ref={boxRef} className="world-slot-canvas" style={{ display: 'none', top: 0, left: 0 }} aria-hidden>
        {supported ? <canvas ref={canvasRef} /> : <div className="world-fallback" data-phase={env?.label ?? phaseNow()} />}
      </div>
      {children}
    </C.Provider>
  );
}

function phaseNow() {
  const h = new Date().getHours();
  return h < 5 || h >= 21 ? 'night' : h < 10 ? 'morning' : h < 17 ? 'day' : 'evening';
}
