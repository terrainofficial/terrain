import * as THREE from 'three';
import { vnoise } from './terrain';

/**
 * Procedural lunar albedo in the observer's frame (x → celestial west, y → celestial north)
 * with the near-side maria at their real selenographic coordinates. The shader lights it
 * from the true Sun direction, so the phase, terminator and orientation are all correct.
 */
const MARIA: { lat: number; lon: number; r: number; ar?: number; dark?: number }[] = [
  { lat: 32.8, lon: -15.6, r: 17 }, { lat: 28, lon: 17.5, r: 11 }, { lat: 8.5, lon: 31.4, r: 13 },
  { lat: 17, lon: 59.1, r: 8 }, { lat: -7.8, lon: 51.3, r: 9.5 }, { lat: -15.2, lon: 34.6, r: 7 },
  { lat: -21.3, lon: -16.6, r: 11 }, { lat: -24.4, lon: -38.6, r: 7 }, { lat: 18.4, lon: -57, r: 25, dark: 0.85 },
  { lat: 56, lon: 1, r: 22, ar: 0.3 }, { lat: 13.3, lon: 3.6, r: 6 }, { lat: -10.5, lon: -23.1, r: 6 },
  { lat: 7.5, lon: -30.7, r: 8 }, { lat: 1.3, lon: 87, r: 4 }, { lat: 2.4, lon: -34, r: 6, dark: 0.7 },
];
const rad = Math.PI / 180;

export function makeMoonTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = ((i + 0.5) / size) * 2 - 1;
      const y = 1 - ((j + 0.5) / size) * 2;
      const rr = x * x + y * y;
      const o = (j * size + i) * 4;
      if (rr >= 1) { data[o + 3] = 0; continue; }
      const z = Math.sqrt(1 - rr);
      const lat = Math.asin(y), lon = Math.atan2(x, z); // x is west: lunar-east longitude grows toward +x
      // distance to each mare on the sphere, with a noisy edge
      let mare = 0;
      for (const m of MARIA) {
        const dl = Math.acos(Math.min(1, Math.max(-1, Math.sin(lat) * Math.sin(m.lat * rad) + Math.cos(lat) * Math.cos(m.lat * rad) * Math.cos(lon - m.lon * rad)))) / rad;
        let d = dl / m.r;
        if (m.ar) d = Math.hypot((lat / rad - m.lat) / (m.r * m.ar), (lon / rad - m.lon) / m.r);
        d += 0.28 * vnoise(x * 6 + m.lat, y * 6 + m.lon, 8192, 7);
        mare = Math.max(mare, (m.dark ?? 1) * (1 - Math.min(1, Math.max(0, (d - 0.62) / 0.38))));
      }
      const hi = 0.5 + 0.12 * vnoise(x * 9, y * 9, 8192, 3) + 0.07 * vnoise(x * 31, y * 31, 8192, 4);
      let crater = 0;
      for (const s of [14, 29, 58]) {
        const c = vnoise(x * s + 3.1, y * s - 1.7, 8192, s);
        crater += Math.max(0, 0.12 - Math.abs(c - 0.45)) * (s > 40 ? 0.9 : 1.4);
      }
      // Tycho and its rays
      const tl = -43.3 * rad, tn = -11.4 * rad;
      const td = Math.acos(Math.min(1, Math.sin(lat) * Math.sin(tl) + Math.cos(lat) * Math.cos(tl) * Math.cos(lon - tn))) / rad;
      const rays = td < 40 ? Math.max(0, 1 - td / 40) * (0.5 + 0.5 * vnoise(Math.atan2(y + 0.7, x - 0.2) * 5, 0, 8192, 9)) * 0.22 : 0;
      let a = hi * (1 - mare * 0.62) + crater * 0.55 + rays + (td < 1.6 ? 0.2 : 0);
      a = Math.min(1, Math.max(0.05, a));
      const v = Math.round(a * 255);
      data[o] = v; data[o + 1] = Math.round(v * 0.97); data[o + 2] = Math.round(v * 0.92); data[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}
