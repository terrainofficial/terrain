/**
 * The world's shape. One deterministic function, periodic in z (every 8192 m) so the drone
 * can fly forever without precision loss: when it has gone a full period the scene is
 * identical and the origin simply wraps. All lattice wavelengths are powers of two that
 * divide the period, which is what makes the noise tile exactly.
 */
export const PERIOD = 8192;
/** Water level. */
export const SEA = 0;

const imul = Math.imul;
function hash2(ix: number, iz: number, seed: number) {
  let n = imul(ix, 374761393) ^ imul(iz, 668265263) ^ imul(seed, 1442695041);
  n = imul(n ^ (n >>> 13), 1274126177);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967296;
}
const quint = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Tileable value noise in [−1, 1]. `wave` is the lattice wavelength in metres. */
function vnoise(x: number, z: number, wave: number, seed: number) {
  const fx = x / wave, fz = z / wave;
  const cells = Math.max(1, Math.round(PERIOD / wave));
  const ix = Math.floor(fx), iz = Math.floor(fz);
  const tx = quint(fx - ix), tz = quint(fz - iz);
  const z0 = ((iz % cells) + cells) % cells, z1 = (z0 + 1) % cells;
  const a = hash2(ix, z0, seed), b = hash2(ix + 1, z0, seed), c = hash2(ix, z1, seed), d = hash2(ix + 1, z1, seed);
  return lerp(lerp(a, b, tx), lerp(c, d, tx), tz) * 2 - 1;
}

function fbm(x: number, z: number, wave: number, oct: number, seed: number) {
  let s = 0, a = 1, n = 0;
  for (let i = 0; i < oct; i++) {
    s += vnoise(x, z, wave, seed + i * 31) * a;
    n += a;
    a *= 0.5;
    wave /= 2;
    x += 17.3; z += 9.1;
  }
  return s / n;
}

export const wrapZ = (z: number) => ((z % PERIOD) + PERIOD) % PERIOD;

/** Lake centre, in the periodic frame. The drone reaches the near shore ~420 m into the journey. */
const LAKE = { cx: 70, cz: -1560, rx: 540, rz: 1130 };

/** Approximate signed distance (m) into the lake. Positive inside, negative on land. */
export function lakeSdf(x: number, z: number) {
  let dz = wrapZ(z - LAKE.cz);
  if (dz > PERIOD / 2) dz -= PERIOD;
  const wx = x + 110 * fbm(x, z, 512, 3, 11);
  const wz = dz + 170 * fbm(x + 300, z, 512, 3, 17);
  const r = Math.hypot((wx - LAKE.cx) / LAKE.rx, wz / LAKE.rz);
  return (1 - r) * 620;
}

function landHeight(x: number, z: number) {
  const wx = x + 70 * vnoise(x, z, 512, 3), wz = z + 70 * vnoise(x, z, 512, 5);
  const meadow = 5.5 + 4.5 * fbm(wx, wz, 256, 4, 21) + 2.2 * fbm(wx, wz, 64, 3, 22);
  const rel = Math.abs(x);
  const amp = smooth(260, 1500, rel) * (0.55 + 0.45 * vnoise(x, z, 2048, 40)) * (60 + 90 * smooth(1000, 4000, rel));
  const ridge = 1 - Math.abs(fbm(wx, wz, 1024, 4, 31));
  const hills = amp * (ridge * ridge * 1.15 - 0.15);
  return meadow + hills;
}

export function terrainHeight(x: number, z: number): number {
  const s = lakeSdf(x, z);
  const shore = 0.95 + 0.4 * vnoise(x, z, 64, 51) + 0.2 * vnoise(x, z, 16, 52);
  if (s > 0) return shore - 8.5 * (1 - Math.exp(-s / 55)) - 0.12;
  const w = smooth(0, 280, -s);
  return lerp(shore, landHeight(x, z), w);
}

/** True where trees may grow: dry, gentle, away from the shore. */
export function treeSuitability(x: number, z: number): number {
  const grove = vnoise(x, z, 512, 61) * 0.6 + vnoise(x, z, 128, 62) * 0.4;
  return smooth(0.02, 0.5, grove);
}

export function terrainNormal(x: number, z: number, e = 1.5): [number, number, number] {
  const hl = terrainHeight(x - e, z), hr = terrainHeight(x + e, z), hd = terrainHeight(x, z - e), hu = terrainHeight(x, z + e);
  const nx = hl - hr, nz = hd - hu, ny = 2 * e;
  const l = Math.hypot(nx, ny, nz);
  return [nx / l, ny / l, nz / l];
}

export { hash2, smooth, vnoise };
