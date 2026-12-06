/**
 * Star field built from real astrometry: ~100 of the brightest stars at their true J2000
 * positions and magnitudes, plus a procedurally generated faint population that follows the
 * real magnitude distribution (N ∝ 10^0.5m) and concentrates toward the galactic plane.
 * A separate low-resolution cube carries the Milky Way glow. Both are in the equatorial
 * frame; the sky shader rotates the view direction into it using local sidereal time.
 */
import * as THREE from 'three';

// [raH, raM, raS, decSign, decD, decM, decS, V magnitude, B−V]
type Row = [number, number, number, 1 | -1, number, number, number, number, number];
const CATALOG: Row[] = [
  [6, 45, 9, -1, 16, 42, 58, -1.46, 0.0], [6, 23, 57, -1, 52, 41, 45, -0.74, 0.15], [14, 15, 40, 1, 19, 10, 57, -0.05, 1.23],
  [14, 39, 37, -1, 60, 50, 2, -0.1, 0.7], [18, 36, 56, 1, 38, 47, 1, 0.03, 0.0], [5, 16, 41, 1, 45, 59, 53, 0.08, 0.8],
  [5, 14, 32, -1, 8, 12, 6, 0.13, -0.03], [7, 39, 18, 1, 5, 13, 30, 0.34, 0.42], [1, 37, 43, -1, 57, 14, 12, 0.46, -0.16],
  [5, 55, 10, 1, 7, 24, 25, 0.5, 1.85], [14, 3, 50, -1, 60, 22, 23, 0.61, -0.23], [19, 50, 47, 1, 8, 52, 6, 0.76, 0.22],
  [12, 26, 36, -1, 63, 5, 57, 0.76, -0.24], [4, 35, 55, 1, 16, 30, 33, 0.85, 1.54], [16, 29, 24, -1, 26, 25, 55, 0.96, 1.83],
  [13, 25, 12, -1, 11, 9, 41, 0.97, -0.23], [7, 45, 19, 1, 28, 1, 34, 1.14, 1.0], [22, 57, 39, -1, 29, 37, 20, 1.16, 0.09],
  [20, 41, 26, 1, 45, 16, 49, 1.25, 0.09], [12, 47, 44, -1, 59, 41, 19, 1.25, -0.23], [10, 8, 22, 1, 11, 58, 2, 1.35, -0.11],
  [6, 58, 38, -1, 28, 58, 20, 1.5, -0.21], [7, 34, 36, 1, 31, 53, 18, 1.58, 0.03], [12, 31, 10, -1, 57, 6, 48, 1.64, 1.6],
  [17, 33, 37, -1, 37, 6, 14, 1.62, -0.22], [5, 25, 8, 1, 6, 20, 59, 1.64, -0.22], [5, 26, 18, 1, 28, 36, 27, 1.65, -0.13],
  [9, 13, 12, -1, 69, 43, 2, 1.68, 0.0], [5, 36, 13, -1, 1, 12, 7, 1.69, -0.19], [22, 8, 14, -1, 46, 57, 40, 1.74, -0.13],
  [5, 40, 46, -1, 1, 56, 34, 1.74, -0.2], [12, 54, 2, 1, 55, 57, 35, 1.77, -0.02], [11, 3, 44, 1, 61, 45, 3, 1.79, 1.07],
  [3, 24, 19, 1, 49, 51, 40, 1.8, 0.48], [7, 8, 23, -1, 26, 23, 36, 1.84, 0.68], [17, 37, 19, -1, 42, 59, 52, 1.87, 0.41],
  [18, 24, 10, -1, 34, 23, 5, 1.85, -0.03], [8, 22, 31, -1, 59, 30, 34, 1.86, 1.2], [13, 47, 32, 1, 49, 18, 48, 1.86, -0.19],
  [5, 59, 32, 1, 44, 56, 51, 1.9, 0.08], [16, 48, 40, -1, 69, 1, 40, 1.92, 1.44], [6, 37, 43, 1, 16, 23, 57, 1.93, 0.0],
  [20, 25, 39, -1, 56, 44, 6, 1.94, -0.2], [2, 31, 49, 1, 89, 15, 51, 1.98, 0.6], [6, 22, 42, -1, 17, 57, 22, 1.98, -0.24],
  [9, 27, 35, -1, 8, 39, 31, 1.98, 1.44], [2, 7, 10, 1, 23, 27, 45, 2.0, 1.15], [0, 43, 35, -1, 17, 59, 12, 2.04, 1.02],
  [18, 55, 16, -1, 26, 17, 48, 2.05, -0.2], [14, 6, 41, -1, 36, 22, 12, 2.06, 1.01], [1, 9, 44, 1, 35, 37, 14, 2.05, 1.58],
  [0, 8, 23, 1, 29, 5, 26, 2.06, -0.11], [17, 34, 56, 1, 12, 33, 36, 2.07, 0.15], [5, 47, 45, -1, 9, 40, 11, 2.06, -0.17],
  [14, 50, 42, 1, 74, 9, 20, 2.08, 1.47], [11, 49, 4, 1, 14, 34, 19, 2.14, 0.09], [3, 8, 10, 1, 40, 57, 20, 2.12, -0.05],
  [13, 23, 56, 1, 54, 55, 31, 2.23, 0.02], [0, 40, 31, 1, 56, 32, 14, 2.24, 1.17], [17, 56, 36, 1, 51, 29, 20, 2.23, 1.52],
  [8, 3, 35, -1, 40, 0, 12, 2.25, -0.27], [2, 3, 54, 1, 42, 19, 47, 2.26, 1.37], [0, 9, 11, 1, 59, 8, 59, 2.27, 0.34],
  [9, 7, 59, -1, 43, 25, 57, 2.21, 0.04], [9, 17, 5, -1, 59, 16, 31, 2.21, 1.04], [14, 44, 59, 1, 27, 4, 27, 2.37, 0.97],
  [16, 0, 20, -1, 22, 37, 18, 2.32, -0.12], [16, 50, 10, -1, 34, 17, 36, 2.29, -0.2], [11, 1, 50, 1, 56, 22, 56, 2.37, 0.03],
  [0, 26, 17, -1, 42, 18, 22, 2.4, 1.09], [21, 44, 11, 1, 9, 52, 30, 2.38, 1.52], [23, 3, 46, 1, 28, 4, 58, 2.42, 1.67],
  [17, 10, 23, -1, 15, 43, 30, 2.43, 0.06], [11, 53, 50, 1, 53, 41, 41, 2.44, 0.0], [7, 24, 6, -1, 29, 18, 11, 2.45, -0.08],
  [23, 4, 46, 1, 15, 12, 19, 2.49, -0.04], [0, 56, 43, 1, 60, 43, 0, 2.47, -0.15], [21, 18, 35, 1, 62, 35, 8, 2.51, 0.22],
  [1, 25, 49, 1, 60, 14, 7, 2.68, -0.05], [12, 15, 25, 1, 57, 1, 57, 3.31, 0.08], [5, 35, 8, 1, 9, 56, 3, 3.39, -0.18],
  [1, 54, 24, 1, 63, 40, 13, 3.37, -0.15], [3, 47, 29, 1, 24, 6, 19, 2.87, -0.09], [3, 49, 10, 1, 24, 3, 12, 3.62, -0.11],
  [3, 44, 52, 1, 24, 6, 48, 3.7, -0.11], [3, 45, 50, 1, 24, 22, 4, 3.87, -0.07], [3, 46, 20, 1, 23, 56, 54, 4.18, -0.06],
  [3, 45, 12, 1, 24, 28, 2, 4.3, -0.11], [3, 49, 11, 1, 24, 8, 12, 5.05, -0.08], [18, 21, 0, -1, 29, 49, 0, 2.7, 1.0],
  [16, 21, 11, -1, 25, 35, 34, 2.82, -0.07], [7, 20, 7, -1, 30, 57, 0, 3.0, 1.0], [4, 22, 56, 1, 17, 32, 33, 3.4, 0.98],
  [20, 22, 14, 1, 40, 15, 24, 2.2, 0.67], [19, 5, 33, 1, 13, 51, 48, 3.0, 0.0], [19, 21, 0, 1, 27, 57, 0, 3.1, 1.1],
];

export interface Star {
  /** unit vector in the equatorial frame (x → vernal equinox, z → north celestial pole) */
  v: [number, number, number];
  mag: number;
  bv: number;
}

function raDecToVec(raDeg: number, decDeg: number): [number, number, number] {
  const a = (raDeg * Math.PI) / 180, d = (decDeg * Math.PI) / 180;
  return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
}

// Equatorial → galactic rotation (rows: galactic x, y, z in equatorial coordinates).
const GAL: [number, number, number][] = [
  [-0.0548755604, -0.8734370902, -0.4838350155],
  [0.4941094279, -0.44482963, 0.7469822445],
  [-0.867666149, -0.1980763734, 0.4559837762],
];
export const galactic = (v: [number, number, number]) => {
  const x = GAL[0][0] * v[0] + GAL[0][1] * v[1] + GAL[0][2] * v[2];
  const y = GAL[1][0] * v[0] + GAL[1][1] * v[1] + GAL[1][2] * v[2];
  const z = GAL[2][0] * v[0] + GAL[2][1] * v[1] + GAL[2][2] * v[2];
  return { l: Math.atan2(y, x), b: Math.asin(Math.max(-1, Math.min(1, z))) };
};

function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Relative density of faint stars at galactic latitude b (radians). */
const planeDensity = (b: number) => 0.35 + 2.4 * Math.exp(-Math.pow(b / 0.2, 2));

export function buildStars(): Star[] {
  const stars: Star[] = CATALOG.map((r) => ({
    v: raDecToVec((r[0] + r[1] / 60 + r[2] / 3600) * 15, r[3] * (r[4] + r[5] / 60 + r[6] / 3600)),
    mag: r[7],
    bv: r[8],
  }));
  // Procedural faint stars. Cumulative counts N(<m) ≈ 10^(0.5 m − 0.1): ~4 700 up to m = 6.2.
  const rand = mulberry32(0x7e44a1);
  const mMin = 3.0, mMax = 6.3, total = 5600;
  const cdf = (m: number) => Math.pow(10, 0.5 * m) - Math.pow(10, 0.5 * mMin);
  const norm = cdf(mMax);
  let made = 0;
  while (made < total) {
    const z = rand() * 2 - 1, phi = rand() * Math.PI * 2, r = Math.sqrt(1 - z * z);
    const v: [number, number, number] = [r * Math.cos(phi), r * Math.sin(phi), z];
    if (rand() * 2.75 > planeDensity(galactic(v).b)) continue;
    const m = (2 * Math.log10(rand() * norm + Math.pow(10, 0.5 * mMin)));
    stars.push({ v, mag: m, bv: -0.1 + rand() * rand() * 1.7 + rand() * 0.25 });
    made++;
  }
  return stars;
}

/** Blackbody-ish colour from B−V (Ballesteros temperature, Tanner Helland fit). */
export function starColor(bv: number): [number, number, number] {
  const T = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
  const t = T / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = (x: number) => Math.min(1, Math.max(0, x / 255));
  // desaturate: the eye sees faint stars as nearly white
  const m = (c(r) + c(g) + c(b)) / 3;
  return [m + (c(r) - m) * 0.6, m + (c(g) - m) * 0.6, m + (c(b) - m) * 0.6];
}

// ---- cube map helpers (OpenGL face convention, no flip: sample with textureCube(dir))
export const FACES = ['+x', '-x', '+y', '-y', '+z', '-z'] as const;
export function dirToFacePixel(d: [number, number, number], size: number): { face: number; x: number; y: number } {
  const [rx, ry, rz] = d;
  const ax = Math.abs(rx), ay = Math.abs(ry), az = Math.abs(rz);
  let face: number, sc: number, tc: number, ma: number;
  if (ax >= ay && ax >= az) { ma = ax; if (rx > 0) { face = 0; sc = -rz; tc = -ry; } else { face = 1; sc = rz; tc = -ry; } }
  else if (ay >= az) { ma = ay; if (ry > 0) { face = 2; sc = rx; tc = rz; } else { face = 3; sc = rx; tc = -rz; } }
  else { ma = az; if (rz > 0) { face = 4; sc = rx; tc = -ry; } else { face = 5; sc = -rx; tc = -ry; } }
  return { face, x: ((sc / ma + 1) / 2) * size, y: ((tc / ma + 1) / 2) * size };
}
export function facePixelToDir(face: number, x: number, y: number, size: number): [number, number, number] {
  const sc = (2 * x) / size - 1, tc = (2 * y) / size - 1;
  const d: [number, number, number][] = [[1, -tc, -sc], [-1, -tc, sc], [sc, 1, tc], [sc, -1, -tc], [sc, -tc, 1], [-sc, -tc, -1]];
  const v = d[face];
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

function faceTextures(size: number, fill?: Uint8Array<ArrayBuffer>[]) {
  return FACES.map((_, i) => {
    const data = (fill?.[i] ?? new Uint8Array(size * size * 4)) as Uint8Array<ArrayBuffer>;
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.needsUpdate = true;
    return t;
  });
}
function cubeFrom(faces: THREE.DataTexture[]) {
  const cube = new THREE.CubeTexture(faces as any);
  cube.generateMipmaps = true;
  cube.minFilter = THREE.LinearMipmapLinearFilter;
  cube.magFilter = THREE.LinearFilter;
  cube.needsUpdate = true;
  return cube;
}

/** Stars splatted into a cube. Values are stored as sqrt(flux/4) to keep dynamic range in 8 bits. */
export function makeStarCube(size = 1024): THREE.CubeTexture {
  const buf = FACES.map(() => new Float32Array(size * size * 3));
  const px = (180 / Math.PI) / (90 / size); // texels per radian is ~ size/(π/2)
  void px;
  for (const s of buildStars()) {
    const flux = Math.pow(10, -0.4 * s.mag);
    const col = starColor(s.bv);
    const sigma = 0.62 + 0.38 * Math.max(0, 2.2 - s.mag) ** 0.8;
    const { face, x, y } = dirToFacePixel(s.v, size);
    const R = Math.ceil(sigma * 3);
    const norm = 1 / (2 * Math.PI * sigma * sigma) * 2.2; // peak ≈ flux for σ≈0.7
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const ix = Math.floor(x) + dx, iy = Math.floor(y) + dy;
        if (ix < 0 || iy < 0 || ix >= size || iy >= size) continue; // edge stars lose a sliver; invisible in practice
        const w = Math.exp(-((ix + 0.5 - x) ** 2 + (iy + 0.5 - y) ** 2) / (2 * sigma * sigma)) * norm * flux;
        const o = (iy * size + ix) * 3;
        buf[face][o] += w * col[0]; buf[face][o + 1] += w * col[1]; buf[face][o + 2] += w * col[2];
      }
    }
  }
  const bytes = buf.map((f) => {
    const out = new Uint8Array(size * size * 4);
    for (let i = 0, p = 0; i < size * size; i++, p += 4) {
      for (let k = 0; k < 3; k++) out[p + k] = Math.round(Math.min(1, Math.sqrt(f[i * 3 + k] / 4)) * 255);
      out[p + 3] = 255;
    }
    return out;
  });
  return cubeFrom(faceTextures(size, bytes));
}

function vnoise(x: number, y: number, z: number) {
  const h = (a: number, b: number, c: number) => {
    let n = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 2147483647);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = x - xi, fy = y - yi, fz = z - zi;
  const s = (t: number) => t * t * (3 - 2 * t);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  const u = s(fx), v = s(fy), w = s(fz);
  return L(
    L(L(h(xi, yi, zi), h(xi + 1, yi, zi), u), L(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
    L(L(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), L(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v),
    w,
  );
}

/** The Milky Way: a smooth band along the galactic plane, brightest toward the centre, broken by dust lanes. */
export function makeMilkyWayCube(size = 192): THREE.CubeTexture {
  const bytes = FACES.map((_, f) => {
    const out = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = facePixelToDir(f, x + 0.5, y + 0.5, size);
        const { l, b } = galactic(d);
        const lw = Math.atan2(Math.sin(l), Math.cos(l));
        const bulge = Math.exp(-Math.pow(lw / 0.9, 2));
        const width = 0.1 + 0.11 * bulge;
        let I = (0.28 + 0.9 * bulge) * Math.exp(-Math.pow(b / width, 2));
        const dust = vnoise(d[0] * 9, d[1] * 9, d[2] * 9) * 0.65 + vnoise(d[0] * 22, d[1] * 22, d[2] * 22) * 0.35;
        const lane = Math.exp(-Math.pow((b - 0.02 * Math.sin(lw * 3)) / 0.035, 2)) * Math.max(0, dust - 0.38) * 2.2;
        I *= Math.max(0.12, 1 - lane) * (0.65 + 0.6 * dust);
        const p = (y * size + x) * 4;
        out[p] = Math.round(Math.min(1, I) * 255);
        out[p + 1] = Math.round(Math.min(1, I * 0.93) * 255);
        out[p + 2] = Math.round(Math.min(1, I * 0.82) * 255);
        out[p + 3] = 255;
      }
    }
    return out;
  });
  return cubeFrom(faceTextures(size, bytes));
}
