import { fbm2, hash2, mix, ridged2, smoothstep } from './noise';

/**
 * The world is a pure function of (x, z): infinite, deterministic, streamable.
 * Units are metres. y = 0 is the water level.
 */
export interface Lake { cx: number; cz: number; rx: number; rz: number; rot: number }

const CELL = 2600;
/** A lake is always placed along the first leg of the flight so the story reaches the water. */
const FORCED: Lake = { cx: 540, cz: -1950, rx: 440, rz: 780, rot: 0.1 };

const lakeCache = new Map<string, Lake[]>();
export function lakesNear(x: number, z: number): Lake[] {
  const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
  const key = `${ci},${cj}`;
  const hit = lakeCache.get(key);
  if (hit) return hit;
  const out: Lake[] = [];
  for (let i = ci - 1; i <= ci + 1; i++) {
    for (let j = cj - 1; j <= cj + 1; j++) {
      if (hash2(i, j, 91) < 0.4) {
        const rx = 240 + hash2(i, j, 92) * 380;
        const l: Lake = { cx: (i + 0.15 + hash2(i, j, 93) * 0.7) * CELL, cz: (j + 0.15 + hash2(i, j, 94) * 0.7) * CELL, rx, rz: rx * (1 + hash2(i, j, 95) * 1.4), rot: hash2(i, j, 96) * Math.PI };
        if (Math.hypot(l.cx, l.cz) > 900 && Math.hypot(l.cx - FORCED.cx, l.cz - FORCED.cz) > 1800) out.push(l);
      }
    }
  }
  out.push(FORCED);
  if (lakeCache.size > 64) lakeCache.clear();
  lakeCache.set(key, out);
  return out;
}

/** Normalised elliptical radius to the lake centre (1 = nominal shoreline), with an irregular shore. */
function lakeRadius(l: Lake, x: number, z: number): number {
  const dx = x - l.cx, dz = z - l.cz;
  if (dx * dx + dz * dz > (Math.max(l.rx, l.rz) * 2.1) ** 2) return 9;
  const c = Math.cos(l.rot), s = Math.sin(l.rot);
  const u = (dx * c + dz * s) / l.rx, v = (-dx * s + dz * c) / l.rz;
  const q = Math.hypot(u, v);
  const warp = 1 + 0.2 * fbm2(x / 260, z / 260, 3, 7) + 0.05 * fbm2(x / 55, z / 55, 2, 8);
  return q * warp;
}

export function lakeDepth(x: number, z: number): number {
  let m = 9;
  for (const l of lakesNear(x, z)) m = Math.min(m, lakeRadius(l, x, z));
  return m;
}

const BASE = 8.5;

export function heightAt(x: number, z: number): number {
  const rolling = fbm2(x / 420, z / 420, 4, 1) * 11;
  const medium = fbm2(x / 75, z / 75, 3, 2) * 1.25;
  const fine = fbm2(x / 8.5, z / 8.5, 2, 3) * 0.1;
  const away = Math.abs(x);
  const hillMask = smoothstep(380, 1500, away);
  let h = BASE + rolling + medium + fine;
  if (hillMask > 0) h += ridged2(x / 1100, z / 1100, 4, 5) * 210 * hillMask + fbm2(x / 260, z / 260, 3, 6) * 22 * hillMask;
  for (const l of lakesNear(x, z)) {
    const q = lakeRadius(l, x, z);
    if (q < 1.7) {
      const bank = smoothstep(1.62, 0.98, q);
      const floor = -0.9 - 9.5 * smoothstep(1.0, 0.0, q) ** 1.4;
      h = mix(h, floor, bank);
    }
  }
  return h;
}

/** 0..1 density of woodland at a point (used for tree placement and ground tint). */
export function forestDensity(x: number, z: number): number {
  const n = fbm2(x / 330 + 40, z / 330 - 17, 3, 21);
  return smoothstep(0.04, 0.42, n);
}

/** Camera path lateral offset: LEFT → CENTER → RIGHT → CENTER while flying forward (z negative). */
export function pathX(distance: number, amplitude = 42): number {
  const s = distance / 1500;
  return -amplitude * Math.cos(2 * Math.PI * s) + 0.18 * amplitude * Math.sin(2 * Math.PI * s * 2.7 + 1.3);
}
