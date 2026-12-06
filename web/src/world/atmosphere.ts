/**
 * Single-scattering atmosphere (Nishita-style). The same model is implemented in GLSL (shaders.ts) for the
 * sky dome and here on the CPU, so lighting, fog and ambient colour always agree with what is drawn.
 */
export type Vec3 = [number, number, number];
export const EARTH_R = 6360e3;
export const ATMO_R = 6420e3;
export const H_R = 7994;
export const H_M = 1200;
export const BETA_R: Vec3 = [5.8e-6, 13.5e-6, 33.1e-6];
export const BETA_M = 21e-6;
export const MIE_G = 0.76;
export const SUN_INTENSITY = 22;
/** Single scattering over-reddens near-horizontal rays; capping the view path approximates the missing multiple scattering. */
export const VIEW_PATH_MAX = 70e3;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** distance along ray from inside a sphere of radius r centred at origin (far hit) or null */
function sphereFar(o: Vec3, d: Vec3, r: number): number {
  const b = dot(o, d);
  const c = dot(o, o) - r * r;
  const disc = b * b - c;
  return disc < 0 ? -1 : -b + Math.sqrt(disc);
}
function sphereNear(o: Vec3, d: Vec3, r: number): number {
  const b = dot(o, d);
  const c = dot(o, o) - r * r;
  const disc = b * b - c;
  return disc < 0 ? -1 : -b - Math.sqrt(disc);
}

export function skyRadiance(dir: Vec3, sun: Vec3, steps = 12, lightSteps = 5, altitude = 20): Vec3 {
  const o: Vec3 = [0, EARTH_R + altitude, 0];
  let tmax = sphereFar(o, dir, ATMO_R);
  if (tmax < 0) return [0, 0, 0];
  tmax = Math.min(tmax, VIEW_PATH_MAX);
  const seg = tmax / steps;
  let oR = 0, oM = 0;
  const sumR: Vec3 = [0, 0, 0], sumM: Vec3 = [0, 0, 0];
  for (let i = 0; i < steps; i++) {
    const t = seg * (i + 0.5);
    const p: Vec3 = [o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t];
    const h = Math.hypot(p[0], p[1], p[2]) - EARTH_R;
    const hr = Math.exp(-h / H_R) * seg, hm = Math.exp(-h / H_M) * seg;
    oR += hr; oM += hm;
    const lmax = sphereFar(p, sun, ATMO_R);
    const lseg = lmax / lightSteps;
    let lR = 0, lM = 0, blocked = false;
    for (let j = 0; j < lightSteps; j++) {
      const lt = lseg * (j + 0.5);
      const q: Vec3 = [p[0] + sun[0] * lt, p[1] + sun[1] * lt, p[2] + sun[2] * lt];
      const lh = Math.hypot(q[0], q[1], q[2]) - EARTH_R;
      if (lh < 0) { blocked = true; break; }
      lR += Math.exp(-lh / H_R) * lseg; lM += Math.exp(-lh / H_M) * lseg;
    }
    if (blocked) continue;
    for (let k = 0; k < 3; k++) {
      const tau = BETA_R[k]! * (oR + lR) + BETA_M * 1.1 * (oM + lM);
      const a = Math.exp(-tau);
      sumR[k]! += a * hr; sumM[k]! += a * hm;
    }
  }
  const mu = dot(dir, sun);
  const phaseR = (3 / (16 * Math.PI)) * (1 + mu * mu);
  const g = MIE_G;
  const phaseM = (3 / (8 * Math.PI)) * ((1 - g * g) * (1 + mu * mu)) / ((2 + g * g) * Math.pow(1 + g * g - 2 * g * mu, 1.5));
  return [0, 1, 2].map((k) => (sumR[k]! * BETA_R[k]! * phaseR + sumM[k]! * BETA_M * phaseM) * SUN_INTENSITY) as Vec3;
}

/** Transmittance of sunlight through the whole atmosphere towards direction `sun` (observer near ground). */
export function sunTransmittance(sun: Vec3, altitude = 20): Vec3 {
  const o: Vec3 = [0, EARTH_R + altitude, 0];
  if (sphereNear(o, sun, EARTH_R) > 0) return [0, 0, 0];
  const lmax = sphereFar(o, sun, ATMO_R);
  const n = 16, seg = lmax / n;
  let oR = 0, oM = 0;
  for (let i = 0; i < n; i++) {
    const t = seg * (i + 0.5);
    const h = Math.hypot(o[0] + sun[0] * t, o[1] + sun[1] * t, o[2] + sun[2] * t) - EARTH_R;
    oR += Math.exp(-h / H_R) * seg; oM += Math.exp(-h / H_M) * seg;
  }
  return [0, 1, 2].map((k) => Math.exp(-(BETA_R[k]! * oR + BETA_M * 1.1 * oM))) as Vec3;
}

export const GLSL_ATMOSPHERE = /* glsl */ `
const float EARTH_R = ${EARTH_R.toFixed(1)};
const float ATMO_R = ${ATMO_R.toFixed(1)};
const float H_R = ${H_R.toFixed(1)};
const float H_M = ${H_M.toFixed(1)};
const vec3 BETA_R = vec3(${BETA_R.map((v) => v.toExponential(2)).join(',')});
const float BETA_M = ${BETA_M.toExponential(2)};
const float MIE_G = ${MIE_G};
const float SUN_I = ${SUN_INTENSITY.toFixed(1)};
const float VIEW_PATH_MAX = ${VIEW_PATH_MAX.toFixed(1)};

float sphereFar(vec3 o, vec3 d, float r){ float b=dot(o,d); float c=dot(o,o)-r*r; float disc=b*b-c; return disc<0.0?-1.0:-b+sqrt(disc); }

vec3 skyRadiance(vec3 dir, vec3 sun){
  vec3 o = vec3(0.0, EARTH_R + 20.0, 0.0);
  float tmax = sphereFar(o, dir, ATMO_R);
  if (tmax < 0.0) return vec3(0.0);
  tmax = min(tmax, VIEW_PATH_MAX);
  float seg = tmax / float(SKY_STEPS);
  float oR = 0.0, oM = 0.0;
  vec3 sumR = vec3(0.0), sumM = vec3(0.0);
  for (int i = 0; i < SKY_STEPS; i++) {
    float t = seg * (float(i) + 0.5);
    vec3 p = o + dir * t;
    float h = length(p) - EARTH_R;
    float hr = exp(-h / H_R) * seg, hm = exp(-h / H_M) * seg;
    oR += hr; oM += hm;
    float lmax = sphereFar(p, sun, ATMO_R);
    float lseg = lmax / float(SKY_LIGHT_STEPS);
    float lR = 0.0, lM = 0.0; bool blocked = false;
    for (int j = 0; j < SKY_LIGHT_STEPS; j++) {
      float lt = lseg * (float(j) + 0.5);
      vec3 q = p + sun * lt;
      float lh = length(q) - EARTH_R;
      if (lh < 0.0) { blocked = true; break; }
      lR += exp(-lh / H_R) * lseg; lM += exp(-lh / H_M) * lseg;
    }
    if (blocked) continue;
    vec3 tau = BETA_R * (oR + lR) + vec3(BETA_M * 1.1 * (oM + lM));
    vec3 a = exp(-tau);
    sumR += a * hr; sumM += a * hm;
  }
  float mu = dot(dir, sun);
  float phaseR = 3.0 / (16.0 * 3.14159265) * (1.0 + mu * mu);
  float g = MIE_G;
  float phaseM = 3.0 / (8.0 * 3.14159265) * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  return (sumR * BETA_R * phaseR + sumM * BETA_M * phaseM) * SUN_I;
}
`;
