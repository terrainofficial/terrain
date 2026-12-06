/**
 * Single-scattering atmosphere (Rayleigh + Mie + ozone) evaluated on the CPU into a small
 * sky LUT that every shader samples. The same maths produces the light colours used on the
 * ground, so sky, fog, clouds and terrain always agree — through sunset and into night.
 */
import * as THREE from 'three';

const Re = 6360;
const Ra = 6420;
const Hr = 8;
const Hm = 1.2;
const betaR = [5.8e-3, 13.5e-3, 33.1e-3];
const betaM = 21e-3;
const betaO = [0.65e-3, 1.881e-3, 0.085e-3];
const g = 0.76;
const SUN_I = 20;
/** Multiple scattering re-fills the long horizon path; single scattering alone over-extinguishes it. */
const VIEW_TAU = 0.62;

export type V3 = [number, number, number];

function atmosphereExit(oy: number, dy: number): number {
  // ray from (0, oy, 0) along d (only y matters for a spherical, symmetric atmosphere)
  // distance to the sphere of radius Ra. d = (sqrt(1-dy²), dy)
  const b = oy * dy;
  const c = oy * oy - Ra * Ra;
  return -b + Math.sqrt(b * b - c);
}

function opticalDepth(oy: number, ox: number, dx: number, dy: number, out: number[]): boolean {
  // 2D marching (x horizontal, y radial from planet centre)
  const len = Math.sqrt((dx * dx + dy * dy));
  const ux = dx / len, uy = dy / len;
  const b = ox * ux + oy * uy;
  const c = ox * ox + oy * oy - Ra * Ra;
  const t1 = -b + Math.sqrt(Math.max(0, b * b - c));
  const N = 4;
  const ds = t1 / N;
  let r = 0, m = 0, o = 0;
  for (let i = 0; i < N; i++) {
    const t = (i + 0.5) * ds;
    const x = ox + ux * t, y = oy + uy * t;
    const h = Math.sqrt(x * x + y * y) - Re;
    if (h < 0) return false;
    r += Math.exp(-h / Hr) * ds;
    m += Math.exp(-h / Hm) * ds;
    o += Math.max(0, 1 - Math.abs(h - 25) / 15) * ds;
  }
  out[0] = r; out[1] = m; out[2] = o;
  return true;
}

const tmp = [0, 0, 0];

/** Radiance seen looking along `view` from altitude `altKm`, lit from `light` with intensity `I`. */
export function scatter(view: V3, light: V3, I: number, altKm = 0.05, out: V3 = [0, 0, 0]): V3 {
  // Work in the vertical plane containing the view ray; azimuth only matters for the phase function.
  const vy = Math.max(view[1], 0.0);
  const vh = Math.sqrt(Math.max(0, 1 - vy * vy));
  const oy = Re + altKm;
  const tMax = atmosphereExit(oy, vy);
  const STEPS = 12;
  const ds = tMax / STEPS;
  const mu = view[0] * light[0] + view[1] * light[1] + view[2] * light[2];
  // phase functions use the true view direction
  const pr = (3 / (16 * Math.PI)) * (1 + mu * mu);
  const pm = (3 / (8 * Math.PI)) * (((1 - g * g) * (1 + mu * mu)) / ((2 + g * g) * Math.pow(1 + g * g - 2 * g * mu, 1.5)));
  // light direction decomposed in the same plane: horizontal component along the view azimuth
  const lh = Math.sqrt(Math.max(0, 1 - light[1] * light[1]));
  const cosAz = vh > 1e-4 && lh > 1e-4 ? (view[0] * light[0] + view[2] * light[2]) / (vh * lh) : 1;
  const lx = lh * cosAz, ly = light[1];

  let sr = 0, sm = 0;
  const sumR = [0, 0, 0], sumM = [0, 0, 0];
  let odR = 0, odM = 0, odO = 0;
  for (let i = 0; i < STEPS; i++) {
    const t = (i + 0.5) * ds;
    const x = vh * t, y = oy + vy * t;
    const h = Math.sqrt(x * x + y * y) - Re;
    const hr = Math.exp(-h / Hr) * ds, hm = Math.exp(-h / Hm) * ds, ho = Math.max(0, 1 - Math.abs(h - 25) / 15) * ds;
    odR += hr; odM += hm; odO += ho;
    if (!opticalDepth(y, x, lx, ly, tmp)) continue; // sun below the local horizon
    for (let k = 0; k < 3; k++) {
      const tau = VIEW_TAU * (betaR[k] * odR + 1.11 * betaM * odM + betaO[k] * odO) + betaR[k] * tmp[0] + 1.11 * betaM * tmp[1] + betaO[k] * tmp[2];
      const a = Math.exp(-tau);
      sumR[k] += hr * a;
      sumM[k] += hm * a;
    }
  }
  void sr; void sm;
  for (let k = 0; k < 3; k++) {
    // 0.55 × isotropic Rayleigh stands in for multiple scattering, which single scattering lacks
    out[k] = I * (sumR[k] * betaR[k] * (pr + 0.3 / (4 * Math.PI)) + sumM[k] * betaM * pm);
  }
  return out;
}

/** Transmittance of the full atmosphere along a direction from the ground (0 when below the horizon). */
export function transmittance(dir: V3, altKm = 0.05): V3 {
  if (dir[1] < -0.02) return [0, 0, 0];
  const dy = Math.max(dir[1], 0.0);
  const dh = Math.sqrt(1 - dy * dy);
  if (!opticalDepth(Re + altKm, 0, dh, dy, tmp)) return [0, 0, 0];
  // Refraction lifts the horizon: fade smoothly instead of cutting at y=0.
  const fade = dir[1] < 0 ? Math.max(0, 1 + dir[1] / 0.02) : 1;
  return [0, 1, 2].map((k) => Math.exp(-(betaR[k] * tmp[0] + 1.11 * betaM * tmp[1] + betaO[k] * tmp[2])) * fade) as V3;
}

export interface Lights {
  sunDir: V3;
  moonDir: V3;
  moonIllum: number;
  /** Colour of direct sunlight at the ground (HDR, linear). */
  sunColor: V3;
  moonColor: V3;
  ambientUp: V3;
  ambientDown: V3;
  /** Sky radiance near the horizon, used for haze tint on the CPU side (CSS fallback etc). */
  exposure: number;
  night: number;
  sunDisc: V3;
}

const SKY_GAIN = 0.3;
/** Artistic boost so a moonlit scene reads at all — a real Moon is ~400 000× dimmer than the Sun. */
const MOON_BOOST = 1800;
const MOON_I = SUN_I * 2.6e-6 * MOON_BOOST;
const AIRGLOW: V3 = [0.00035, 0.0006, 0.0011];
/** Starlight and airglow on the ground — what lets you still read a landscape on a moonless night. */
const NIGHT_AMBIENT: V3 = [0.0024, 0.0036, 0.0068];

export function lightsFor(sunDir: V3, moonDir: V3, moonIllum: number): Lights {
  const sunT = transmittance(sunDir);
  const moonT = transmittance(moonDir);
  const sunColor = sunT.map((t) => t * 3.1) as V3;
  const moonK = moonIllum * Math.pow(moonIllum, 0.3);
  const moonColor = moonT.map((t) => t * 3.1 * 2.6e-6 * MOON_BOOST * moonK) as V3;
  // Ambient: average sky radiance over a handful of directions.
  const probe = (d: V3): V3 => {
    const a = scatter(d, sunDir, SUN_I * SKY_GAIN);
    const b = moonDir[1] > -0.1 ? scatter(d, moonDir, MOON_I * moonK * SKY_GAIN) : [0, 0, 0];
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  };
  const dirs: V3[] = [[0, 1, 0]];
  for (let i = 0; i < 4; i++) {
    const az = (i * Math.PI) / 2;
    dirs.push([Math.cos(az) * 0.7071, 0.7071, Math.sin(az) * 0.7071], [Math.cos(az) * 0.94, 0.34, Math.sin(az) * 0.94]);
  }
  const up: V3 = [0, 0, 0];
  for (const d of dirs) {
    const c = probe(d);
    up[0] += c[0] / dirs.length; up[1] += c[1] / dirs.length; up[2] += c[2] / dirs.length;
  }
  for (let k = 0; k < 3; k++) up[k] += AIRGLOW[k] + NIGHT_AMBIENT[k];
  const bounce = Math.max(sunDir[1], 0) * 0.18;
  const down: V3 = [
    up[0] * 0.35 + sunColor[0] * bounce * 0.12 * 0.9 + moonColor[0] * 0.06,
    up[1] * 0.33 + sunColor[1] * bounce * 0.12 * 1.0 + moonColor[1] * 0.06,
    up[2] * 0.25 + sunColor[2] * bounce * 0.12 * 0.5 + moonColor[2] * 0.05,
  ];
  const lum = (c: V3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const keyLum = Math.max(lum(up) + lum(sunColor) * Math.max(sunDir[1], 0) * 0.3 + lum(moonColor) * 0.5, 1e-5);
  const exposure = Math.min(Math.max(0.62 / keyLum, 1.0), 38);
  const night = Math.min(1, Math.max(0, Math.log10(exposure) / Math.log10(38)));
  const disc: V3 = sunT.map((t) => t * 90) as V3;
  return { sunDir, moonDir, moonIllum, sunColor, moonColor, ambientUp: up, ambientDown: down, exposure, night, sunDisc: disc };
}

/** Elevation ⇄ LUT row with a sqrt mapping that gives the horizon the most texels. */
export const lutV = (elev: number) => 0.5 + 0.5 * Math.sign(elev) * Math.sqrt(Math.abs(elev) / (Math.PI / 2));
export const lutElev = (v: number) => {
  const s = (v - 0.5) * 2;
  return Math.sign(s) * s * s * (Math.PI / 2);
};

export class SkyLut {
  static W = 128;
  static H = 64;
  readonly data = new Uint16Array(SkyLut.W * SkyLut.H * 4);
  readonly texture: THREE.DataTexture;
  private row = SkyLut.H;
  private params: { sun: V3; moon: V3; moonI: number } | null = null;
  constructor() {
    this.texture = new THREE.DataTexture(this.data, SkyLut.W, SkyLut.H, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.wrapS = THREE.RepeatWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
  }
  /** Begin a refresh; `step` fills it a few rows at a time so no frame stalls. */
  begin(sun: V3, moon: V3, moonIllum: number) {
    this.params = { sun, moon, moonI: MOON_I * moonIllum * Math.pow(moonIllum, 0.3) };
    this.row = 0;
  }
  get busy() {
    return this.row < SkyLut.H;
  }
  step(rows: number) {
    const p = this.params;
    if (!p) return;
    const end = Math.min(SkyLut.H, this.row + rows);
    const c: V3 = [0, 0, 0];
    const m: V3 = [0, 0, 0];
    for (; this.row < end; this.row++) {
      const v = (this.row + 0.5) / SkyLut.H;
      const el = lutElev(v);
      const eff = Math.max(el, 0);
      for (let x = 0; x < SkyLut.W; x++) {
        const az = ((x + 0.5) / SkyLut.W - 0.5) * 2 * Math.PI;
        const ce = Math.cos(el);
        const dir: V3 = [ce * Math.sin(az), Math.sin(el), -ce * Math.cos(az)];
        const sdir: V3 = [Math.cos(eff) * Math.sin(az), Math.sin(eff), -Math.cos(eff) * Math.cos(az)];
        scatter(sdir, p.sun, SUN_I * SKY_GAIN, 0.05, c);
        if (p.moon[1] > -0.15 && p.moonI > 1e-9) {
          scatter(sdir, p.moon, p.moonI * SKY_GAIN, 0.05, m);
          c[0] += m[0]; c[1] += m[1]; c[2] += m[2];
        }
        const below = el < 0 ? Math.max(0, 1 + el / 0.25) * 0.55 : 1;
        const o = (this.row * SkyLut.W + x) * 4;
        this.data[o] = THREE.DataUtils.toHalfFloat((c[0] + AIRGLOW[0]) * below);
        this.data[o + 1] = THREE.DataUtils.toHalfFloat((c[1] + AIRGLOW[1]) * below);
        this.data[o + 2] = THREE.DataUtils.toHalfFloat((c[2] + AIRGLOW[2]) * below);
        this.data[o + 3] = THREE.DataUtils.toHalfFloat(1);
        void dir;
      }
    }
    if (this.row >= SkyLut.H) this.texture.needsUpdate = true;
  }
  /** Sky colour at a direction, read back from the same table (for CSS fallbacks). */
  sample(dir: V3): V3 {
    const el = Math.asin(Math.max(-1, Math.min(1, dir[1])));
    const az = Math.atan2(dir[0], -dir[2]);
    const fx = ((az / (2 * Math.PI) + 0.5) * SkyLut.W - 0.5 + SkyLut.W) % SkyLut.W;
    const fy = Math.min(SkyLut.H - 1, Math.max(0, lutV(el) * SkyLut.H - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = (x0 + 1) % SkyLut.W, y1 = Math.min(SkyLut.H - 1, y0 + 1);
    const tx = fx - x0, ty = fy - y0;
    const out: V3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const h = (x: number, y: number) => THREE.DataUtils.fromHalfFloat(this.data[(y * SkyLut.W + x) * 4 + k]);
      out[k] = (h(x0, y0) * (1 - tx) + h(x1, y0) * tx) * (1 - ty) + (h(x0, y1) * (1 - tx) + h(x1, y1) * tx) * ty;
    }
    return out;
  }
}

/** HDR → CSS colour with the same tone curve the shaders use (for the no-WebGL fallback). */
export function toCss(c: V3, exposure: number): string {
  const f = (x: number) => {
    const v = Math.max(0, x * exposure);
    const a = Math.min(1, (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14));
    return Math.round(Math.pow(a, 1 / 2.2) * 255);
  };
  return `rgb(${f(c[0])}, ${f(c[1])}, ${f(c[2])})`;
}
