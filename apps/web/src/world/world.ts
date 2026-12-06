import * as THREE from 'three';
import { SkyLut, lightsFor, type Lights, type V3 } from './atmosphere';
import { computeSky, dirFromAltAz, nextNight, nextRiseSet, placeFromTimezone, type DayPhase, type Place, type RiseSet, type Sky } from './astro';
import { CHUNK, GRASS_PATCH, PRESETS, buildHillsGeometry, buildTerrainGeometry, generateGrassPatch, generateTrees, makeBroadleafGeometry, makeConiferGeometry, makeTuftGeometry, type QualityPreset } from './chunks';
import { makeMoonTexture } from './moon';
import { grassMaterial, hillsMaterial, makeUniforms, skyMaterial, terrainMaterial, treeMaterial } from './shaders';
import { makeMilkyWayCube, makeStarCube } from './stars';
import { lakeSdf, terrainHeight } from './terrain';

export type QualityName = QualityPreset['name'];
export type QualitySetting = QualityName | 'auto';
export type TimeOverride = 'auto' | 'morning' | 'day' | 'evening' | 'night';

export interface Environment {
  time: Date;
  label: DayPhase;
  sunAlt: number;
  moonAlt: number;
  moonPhase: string;
  moonIllumination: number;
  place: Place;
  sun: RiseSet;
  moon: RiseSet;
  overridden: boolean;
}
export interface WorldStats {
  fps: number;
  quality: QualityName;
  calls: number;
  triangles: number;
  chunks: number;
  grassPatches: number;
  reflection: boolean;
}

const PATH_LEN = 3600;
const RAD = Math.PI / 180;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function webglSupported(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

/** GPU-aware starting point. Runtime measurement may lower it further. */
export function pickQuality(gl?: WebGL2RenderingContext | null): QualityName {
  const ua = navigator.userAgent;
  const mobile = /Android|iPhone|iPad|Mobile/i.test(ua) || (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900);
  let renderer = '';
  try {
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    if (ext) renderer = String(gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  } catch { /* ignore */ }
  if (/swiftshader|llvmpipe|software|basic render|softpipe/i.test(renderer)) return 'minimal';
  if (mobile) return 'performance';
  if (/intel/i.test(renderer) && !/arc/i.test(renderer)) return 'balanced';
  const cores = navigator.hardwareConcurrency ?? 4;
  if (cores <= 4) return 'balanced';
  return 'high';
}

function scanTime(from: Date, place: Place, pred: (s: Sky, prev: Sky | null) => boolean, spanH = 30): Date | null {
  let prev: Sky | null = null;
  for (let t = from.getTime(); t <= from.getTime() + spanH * 3600_000; t += 5 * 60_000) {
    const s = computeSky(new Date(t), place);
    if (pred(s, prev)) return new Date(t);
    prev = s;
  }
  return null;
}
export function timeForOverride(kind: Exclude<TimeOverride, 'auto'>, now: Date, place: Place): Date {
  const start = new Date(now.getTime() - 12 * 3600_000);
  if (kind === 'night') return nextNight(now, place);
  if (kind === 'morning') return scanTime(start, place, (s, p) => !!p && p.sun.alt < 14 && s.sun.alt >= 14 && s.label !== 'evening') ?? now;
  if (kind === 'evening') return scanTime(start, place, (s, p) => !!p && p.sun.alt > 5 && s.sun.alt <= 5 && s.label === 'evening') ?? now;
  let best = start, bestAlt = -99;
  for (let t = start.getTime(); t <= start.getTime() + 24 * 3600_000; t += 10 * 60_000) {
    const a = computeSky(new Date(t), place).sun.alt;
    if (a > bestAlt) { bestAlt = a; best = new Date(t); }
  }
  return best;
}

interface ChunkRec {
  key: string;
  cx: number;
  cz: number;
  lod: number;
  mesh: THREE.Mesh;
  trees: THREE.InstancedMesh[];
  treesDone: boolean;
}

export interface WorldOptions {
  canvas: HTMLCanvasElement;
  quality: QualitySetting;
  reduceMotion: boolean;
  place?: Place;
  onEnvironment?: (e: Environment) => void;
  onStats?: (s: WorldStats) => void;
  onQualityChange?: (q: QualityName) => void;
}

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(52, 1, 1, 22000);
  private U = makeUniforms();
  private lut = new SkyLut();
  private preset: QualityPreset;
  private setting: QualitySetting;
  private place: Place;
  private mode: 'landing' | 'app' = 'landing';
  private scroll = 0;
  private storyNight = 0;
  private timeOverride: TimeOverride = 'auto';
  private fixedTime: Date | null = null;
  private reduceMotion: boolean;
  private raf = 0;
  private paused = false;
  private disposed = false;
  private lastT = 0;
  private clock = 0;

  // drone state (absolute world coordinates)
  private dist = 0;
  private distVel = 0;
  private distTarget = 0;
  private lat = 0;
  private latVel = 0;
  private alt = 24;
  private altVel = 0;
  private yaw = 0;
  private roll = 0;
  private lastLatVel = 0;
  /** Test/debug aid: extra yaw (radians) added to the drone's heading. */
  lookYaw = 0;
  private origin = new THREE.Vector3();
  private camAbs = new THREE.Vector3(0, 24, 0);

  // environment
  private env: { sky: Sky; lights: Lights; effective: Date; moonDir: V3; sunDir: V3 } | null = null;
  private envTimer = 99;
  private envCallbackTimer = 99;
  private lastLutSun: V3 = [0, 0, 0];
  private lastLutMoon: V3 = [0, 0, 0];
  private exposure = 1;
  private moonTex = makeMoonTexture(256);
  private starCube: THREE.CubeTexture | null = null;
  private milkyCube: THREE.CubeTexture | null = null;
  private starsPending = true;

  // scene objects
  private sky: THREE.Mesh;
  private terrainMat: THREE.ShaderMaterial;
  private hillsMat: THREE.ShaderMaterial;
  private grassMat: THREE.ShaderMaterial;
  private treeMats: THREE.ShaderMaterial[];
  private chunks = new Map<string, ChunkRec>();
  private cellCache = new Map<string, boolean>();
  private hills: THREE.Mesh | null = null;
  private hillsCenter = new THREE.Vector2(1e9, 1e9);
  private grass = new Map<string, THREE.Mesh>();
  private tuft = makeTuftGeometry();
  private treeGeos = [makeBroadleafGeometry(), makeConiferGeometry(), makeBroadleafGeometry()];
  private grassGroup = new THREE.Group();
  private rt: THREE.WebGLRenderTarget | null = null;
  private reflCam = new THREE.PerspectiveCamera();
  private frameN = 0;
  private fpsEma = 60;
  private lowSince = 0;
  private stats: WorldStats = { fps: 0, quality: 'balanced', calls: 0, triangles: 0, chunks: 0, grassPatches: 0, reflection: false };
  private statTimer = 0;
  private opts: WorldOptions;
  private resizeObs: ResizeObserver;
  private onVis = () => { if (document.hidden) cancelAnimationFrame(this.raf); else if (!this.disposed && !this.paused) { this.lastT = performance.now(); this.raf = requestAnimationFrame(this.frame); } };

  constructor(opts: WorldOptions) {
    this.opts = opts;
    this.setting = opts.quality;
    this.reduceMotion = opts.reduceMotion;
    this.place = opts.place ?? placeFromTimezone();
    this.renderer = new THREE.WebGLRenderer({ canvas: opts.canvas, antialias: false, powerPreference: 'high-performance', alpha: false, stencil: false });
    this.renderer.autoClear = true;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const startQ: QualityName = opts.quality === 'auto' ? pickQuality(gl) : opts.quality;
    this.preset = PRESETS[startQ];
    this.renderer.setClearColor(0x05070a, 1);

    this.U.uSkyLut.value = this.lut.texture;
    this.U.uMoonTex.value = this.moonTex;
    this.sky = new THREE.Mesh(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)),
      skyMaterial(this.U),
    );
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -100;
    this.scene.add(this.sky);
    this.terrainMat = terrainMaterial(this.U);
    this.hillsMat = hillsMaterial(this.U);
    this.grassMat = grassMaterial(this.U);
    this.treeMats = [treeMaterial(this.U, 0), treeMaterial(this.U, 1), treeMaterial(this.U, 2)];
    this.scene.add(this.grassGroup);

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(opts.canvas.parentElement ?? opts.canvas);
    document.addEventListener('visibilitychange', this.onVis);
    this.applyPreset();
    this.updateEnvironment(true);
    // Build the star cube a moment later so the first frame is not delayed.
    setTimeout(() => this.buildStars(), 60);
    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  // ---------------------------------------------------------------- public API
  setMode(m: 'landing' | 'app') {
    if (m === this.mode) return;
    this.mode = m;
    this.camera.fov = m === 'landing' ? 52 : 48;
    this.camera.updateProjectionMatrix();
    this.distTarget = this.dist;
  }
  setScroll(p: number) { this.scroll = clamp(p, 0, 1); }
  setStoryNight(s: number) { this.storyNight = clamp(s, 0, 1); }
  setReduceMotion(v: boolean) { this.reduceMotion = v; }
  setQuality(q: QualitySetting) {
    this.setting = q;
    const next = q === 'auto' ? pickQuality(this.renderer.getContext() as WebGL2RenderingContext) : q;
    if (next !== this.preset.name) { this.preset = PRESETS[next]; this.applyPreset(); }
  }
  setPlace(p: Place) { this.place = p; this.envTimer = 99; }
  setTimeOverride(t: TimeOverride) { this.timeOverride = t; this.envTimer = 99; }
  /** Pin the sky to an exact instant (time scrubber, tests). `null` returns to the clock. */
  setFixedTime(d: Date | null) { this.fixedTime = d; this.envTimer = 99; }
  get quality(): QualityName { return this.preset.name; }

  /** Stop rendering while the canvas is not visible (e.g. inside the app). */
  setPaused(p: boolean) {
    if (p === this.paused || this.disposed) return;
    this.paused = p;
    if (p) cancelAnimationFrame(this.raf);
    else { this.lastT = performance.now(); this.raf = requestAnimationFrame(this.frame); }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    document.removeEventListener('visibilitychange', this.onVis);
    this.clearChunks();
    this.rt?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  // ---------------------------------------------------------------- setup
  private applyPreset() {
    const p = this.preset;
    this.clearChunks();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, p.dpr));
    this.U.uRange.value = p.ring * CHUNK * 0.96;
    this.U.uGrassFarV.value = Math.max(p.grassRadius, 1);
    this.rt?.dispose();
    this.rt = null;
    this.resize();
    this.starCube && this.buildStars(true);
    this.stats.quality = p.name;
    this.opts.onQualityChange?.(p.name);
  }

  private buildStars(rebuild = false) {
    if (this.disposed) return;
    if (this.starCube && !rebuild) return;
    this.starCube?.dispose();
    this.milkyCube?.dispose();
    this.starCube = makeStarCube(this.preset.stars);
    this.milkyCube = makeMilkyWayCube(160);
    this.U.uStars.value = this.starCube;
    this.U.uMilky.value = this.milkyCube;
    this.starsPending = false;
  }

  private resize() {
    const el = this.opts.canvas.parentElement ?? this.opts.canvas;
    const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.rt) { this.rt.dispose(); this.rt = null; }
  }

  private clearChunks() {
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear();
    for (const m of this.grass.values()) { this.grassGroup.remove(m); m.geometry.dispose(); }
    this.grass.clear();
    if (this.hills) { this.scene.remove(this.hills); this.hills.geometry.dispose(); this.hills = null; this.hillsCenter.set(1e9, 1e9); }
  }
  private disposeChunk(c: ChunkRec) {
    this.scene.remove(c.mesh);
    c.mesh.geometry.dispose();
    for (const t of c.trees) { this.scene.remove(t); t.geometry.dispose(); t.dispose(); }
  }

  // ---------------------------------------------------------------- environment
  private effectiveTime(): Date {
    const now = new Date();
    let base = this.fixedTime ?? now;
    if (!this.fixedTime && this.timeOverride !== 'auto') base = timeForOverride(this.timeOverride, now, this.place);
    if (this.storyNight > 0.001) {
      const night = nextNight(base, this.place);
      const e = this.storyNight * this.storyNight * (3 - 2 * this.storyNight);
      return new Date(base.getTime() + (night.getTime() - base.getTime()) * e);
    }
    return base;
  }

  private updateEnvironment(force = false) {
    const t = this.effectiveTime();
    const sky = computeSky(t, this.place);
    const sunDir = dirFromAltAz(sky.sun.apparentAlt, sky.sun.az) as V3;
    const moonDir = dirFromAltAz(sky.moon.apparentAlt, sky.moon.az) as V3;
    const illum = sky.moon.phase.illumination;
    const lights = lightsFor(sunDir, moonDir, illum);
    this.env = { sky, lights, effective: t, sunDir, moonDir };

    const U = this.U;
    (U.uSunDir.value as THREE.Vector3).set(...sunDir);
    (U.uMoonDir.value as THREE.Vector3).set(...moonDir);
    (U.uSunColor.value as THREE.Vector3).set(...lights.sunColor);
    (U.uMoonColor.value as THREE.Vector3).set(...lights.moonColor);
    (U.uAmbientUp.value as THREE.Vector3).set(...lights.ambientUp);
    (U.uAmbientDown.value as THREE.Vector3).set(...lights.ambientDown);
    (U.uSunDisc.value as THREE.Vector3).set(...lights.sunDisc);
    U.uMoonIllum.value = illum;
    // star rotation: world direction → equatorial frame
    const lst = sky.lst * RAD, phi = this.place.lat * RAD;
    const sl = Math.sin(lst), cl = Math.cos(lst), sp = Math.sin(phi), cp = Math.cos(phi);
    const M = [[-sl, cl, 0], [cp * cl, cp * sl, sp], [sp * cl, sp * sl, -cp]]; // equatorial → world
    (U.uStarRot.value as THREE.Matrix3).set(M[0][0], M[1][0], M[2][0], M[0][1], M[1][1], M[2][1], M[0][2], M[1][2], M[2][2]);
    // moon frame: up = celestial north projected on the sky, right = toward celestial west
    const m = new THREE.Vector3(...moonDir);
    const ncp = new THREE.Vector3(...dirFromAltAz(this.place.lat, 0));
    const up = ncp.clone().sub(m.clone().multiplyScalar(ncp.dot(m))).normalize();
    const right = new THREE.Vector3().crossVectors(m, up).normalize();
    const s = new THREE.Vector3(...sunDir);
    (U.uMoonRight.value as THREE.Vector3).copy(right);
    (U.uMoonUp.value as THREE.Vector3).copy(up);
    (U.uMoonLight.value as THREE.Vector3).set(s.dot(right), s.dot(up), -s.dot(m));
    const nightF = lights.night;
    (U.uMoonDisc.value as THREE.Vector3).set(...(transmittanceTint(moonDir).map((c) => (c * 1.15 * (0.28 + 0.72 * nightF)) / Math.max(lights.exposure, 1)) as V3));
    // weather & atmosphere
    const day = Math.floor(t.getTime() / 864e5);
    const h = Math.sin(day * 12.9898) * 43758.5453;
    U.uCoverage.value = 0.27 + 0.12 * (h - Math.floor(h));
    const low = 1 - smooth(2, 22, sky.sun.alt);
    U.uHaze.value = (0.00019 + 0.00024 * low) * (this.preset.name === 'minimal' ? 1.4 : 1);
    U.uStarGain.value = 0.052;
    U.uMilkyGain.value = 0.014;
    U.uWindStrength.value = this.reduceMotion ? 0.35 : 1;
    // refresh the LUT when the light has moved
    const moved = (a: V3, b: V3) => Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)) > 0.0025;
    if ((force || moved(sunDir, this.lastLutSun) || moved(moonDir, this.lastLutMoon)) && !this.lut.busy) {
      this.lut.begin(sunDir, moonDir, illum);
      this.lastLutSun = sunDir; this.lastLutMoon = moonDir;
      if (force) this.lut.step(64);
    }
    if (force) this.exposure = lights.exposure;
  }

  private emitEnvironment() {
    if (!this.env || !this.opts.onEnvironment) return;
    const { sky, effective } = this.env;
    this.opts.onEnvironment({
      time: effective, label: sky.label, sunAlt: sky.sun.alt, moonAlt: sky.moon.apparentAlt,
      moonPhase: sky.moon.phase.name, moonIllumination: sky.moon.phase.illumination, place: this.place,
      sun: nextRiseSet('sun', effective, this.place), moon: nextRiseSet('moon', effective, this.place),
      overridden: this.timeOverride !== 'auto' || !!this.fixedTime || this.storyNight > 0.01,
    });
  }

  // ---------------------------------------------------------------- drone
  private updateDrone(dt: number) {
    const rm = this.reduceMotion ? 0.45 : 1;
    this.clock += dt;
    const t = this.clock;
    if (this.mode === 'landing') this.distTarget = this.scroll * PATH_LEN;
    else this.distTarget += 5.5 * rm * dt;
    // critically damped follow: gentle acceleration and deceleration
    const w = 1.5;
    const acc = w * w * (this.distTarget - this.dist) - 2 * w * this.distVel;
    this.distVel = clamp(this.distVel + acc * dt, -120, 120);
    this.dist += this.distVel * dt;

    const A = 34 * rm;
    const wind = 3.2 * Math.sin(t * 0.29) + 1.7 * Math.sin(t * 0.71 + 1.3) + 0.7 * Math.sin(t * 1.7 + 0.4);
    const latTarget = -A * Math.cos((2 * Math.PI * this.dist) / 1500) + wind * rm;
    const wl = 0.85;
    const la = wl * wl * (latTarget - this.lat) - 2 * wl * this.latVel;
    this.latVel += la * dt;
    this.lat += this.latVel * dt;

    const z = -this.dist;
    const gx = this.lat;
    const ground = Math.max(terrainHeight(gx, z), terrainHeight(gx, z - 50), terrainHeight(gx + 30, z - 25), terrainHeight(gx - 30, z - 25), 0);
    const altTarget = Math.max(ground + 17, 21) + (0.18 * Math.sin(t * 0.9) + 0.1 * Math.sin(t * 2.3 + 1)) * rm;
    const wa = 0.7;
    const aa = wa * wa * (altTarget - this.alt) - 2 * wa * this.altVel;
    this.altVel += aa * dt;
    this.alt += this.altVel * dt;

    const latAcc = (this.latVel - this.lastLatVel) / Math.max(dt, 1e-3);
    this.lastLatVel = this.latVel;
    const yawT = clamp(-this.latVel * 0.0085, -0.07, 0.07) + 0.006 * Math.sin(t * 0.21) * rm;
    this.yaw += (yawT - this.yaw) * (1 - Math.exp(-dt * 1.4));
    const rollT = clamp(-latAcc * 0.012, -0.035, 0.035) + 0.003 * Math.sin(t * 0.5) * rm;
    this.roll += (rollT - this.roll) * (1 - Math.exp(-dt * 1.2));
    const pitch = -0.1 + 0.008 * Math.sin(t * 0.37) * rm;

    this.camAbs.set(this.lat, this.alt, z);
    // rebase the floating origin so everything on the GPU stays small
    if (Math.abs(this.camAbs.x - this.origin.x) > 900 || Math.abs(this.camAbs.z - this.origin.z) > 900) {
      this.origin.set(Math.round(this.camAbs.x / CHUNK) * CHUNK, 0, Math.round(this.camAbs.z / CHUNK) * CHUNK);
      for (const c of this.chunks.values()) this.placeChunk(c);
      for (const [k, m] of this.grass) { const [px, pz] = k.split(',').map(Number); m.position.set(px * GRASS_PATCH - this.origin.x, 0, pz * GRASS_PATCH - this.origin.z); }
    }
    const cp = this.camAbs.clone().sub(this.origin);
    this.camera.position.copy(cp);
    this.camera.rotation.set(pitch, this.yaw + this.lookYaw, this.roll, 'YXZ');
    this.camera.updateMatrixWorld(true);
    (this.U.uCamPos.value as THREE.Vector3).copy(cp);
    (this.U.uOrigin.value as THREE.Vector3).copy(this.origin);
    (this.U.uDrone.value as THREE.Vector2).set(cp.x, cp.z);
    this.U.uDroneStrength.value = (this.reduceMotion ? 0.5 : 1) * (this.mode === 'landing' ? 0.7 + 0.3 * smooth(0, 14, Math.abs(this.distVel) + 4) : 1);
  }

  // ---------------------------------------------------------------- streaming
  private placeChunk(c: ChunkRec) {
    const x = c.cx * CHUNK - this.origin.x, z = c.cz * CHUNK - this.origin.z;
    c.mesh.position.set(x, 0, z);
    for (const t of c.trees) t.position.set(x, 0, z);
  }

  private lodFor(cx: number, cz: number, ring: number): number {
    let lod = ring <= 1 ? 0 : ring <= 3 ? 1 : ring <= 5 ? 2 : 3;
    if (lod > 0) {
      const key = `${cx},${cz}`;
      let near = this.cellCache.get(key);
      if (near === undefined) {
        const s = lakeSdf(cx * CHUNK + CHUNK / 2, cz * CHUNK + CHUNK / 2);
        near = Math.abs(s) < 230;
        if (this.cellCache.size > 4000) this.cellCache.clear();
        this.cellCache.set(key, near);
      }
      if (near) lod -= 1;
    }
    return lod;
  }

  private streamChunks(budgetMs: number) {
    const p = this.preset;
    const ccx = Math.floor(this.camAbs.x / CHUNK), ccz = Math.floor(this.camAbs.z / CHUNK);
    const want = new Map<string, { cx: number; cz: number; ring: number; d: number }>();
    for (let dz = -p.ring; dz <= p.ring; dz++) for (let dx = -p.ring; dx <= p.ring; dx++) {
      const d = Math.hypot(dx, dz);
      if (d > p.ring + 0.5) continue;
      want.set(`${ccx + dx},${ccz + dz}`, { cx: ccx + dx, cz: ccz + dz, ring: Math.max(Math.abs(dx), Math.abs(dz)), d });
    }
    for (const [k, c] of this.chunks) if (!want.has(k)) { this.disposeChunk(c); this.chunks.delete(k); }
    const todo = [...want.entries()].filter(([k, w]) => { const c = this.chunks.get(k); return !c || c.lod !== this.lodFor(w.cx, w.cz, w.ring) || (!c.treesDone && w.ring <= p.treeRing); }).sort((a, b) => a[1].d - b[1].d);
    const t0 = performance.now();
    for (const [k, w] of todo) {
      if (performance.now() - t0 > budgetMs) break;
      const lod = this.lodFor(w.cx, w.cz, w.ring);
      let rec = this.chunks.get(k);
      if (!rec || rec.lod !== lod) {
        const geo = buildTerrainGeometry(w.cx, w.cz, p.lodRes[lod]);
        if (rec) { rec.mesh.geometry.dispose(); rec.mesh.geometry = geo; rec.lod = lod; }
        else {
          const mesh = new THREE.Mesh(geo, this.terrainMat);
          this.scene.add(mesh);
          rec = { key: k, cx: w.cx, cz: w.cz, lod, mesh, trees: [], treesDone: false };
          this.chunks.set(k, rec);
        }
        this.placeChunk(rec);
      }
      if (!rec.treesDone && w.ring <= p.treeRing) {
        rec.treesDone = true;
        const inst = generateTrees(w.cx, w.cz, p.treeCandidates);
        if (inst) {
          (['broadleaf', 'conifer', 'shrub'] as const).forEach((kind, i) => {
            const n = inst.counts[kind];
            if (!n) return;
            const base = this.treeGeos[i];
            const g = new THREE.BufferGeometry();
            g.index = base.index;
            for (const name of Object.keys(base.attributes)) g.setAttribute(name, base.attributes[name]);
            g.setAttribute('aTint', new THREE.InstancedBufferAttribute(inst.tints[kind], 3));
            const im = new THREE.InstancedMesh(g, this.treeMats[i], n);
            (im.instanceMatrix as THREE.BufferAttribute).set(inst[kind]);
            im.computeBoundingSphere();
            this.scene.add(im);
            rec!.trees.push(im);
          });
          this.placeChunk(rec);
        }
      }
    }
  }

  private streamGrass(budgetMs: number) {
    const p = this.preset;
    if (p.grassRadius <= 0) return;
    const R = p.grassRadius + GRASS_PATCH;
    const cx = Math.floor(this.camAbs.x / GRASS_PATCH), cz = Math.floor(this.camAbs.z / GRASS_PATCH);
    const n = Math.ceil(R / GRASS_PATCH);
    const wanted: { px: number; pz: number; d: number }[] = [];
    for (let dz = -n; dz <= n; dz++) for (let dx = -n; dx <= n; dx++) {
      const px = cx + dx, pz = cz + dz;
      const d = Math.hypot((px + 0.5) * GRASS_PATCH - this.camAbs.x, (pz + 0.5) * GRASS_PATCH - this.camAbs.z);
      if (d <= R) wanted.push({ px, pz, d });
    }
    const keys = new Set(wanted.map((w) => `${w.px},${w.pz}`));
    for (const [k, m] of this.grass) if (!keys.has(k)) { this.grassGroup.remove(m); m.geometry.dispose(); this.grass.delete(k); }
    const t0 = performance.now();
    wanted.sort((a, b) => a.d - b.d);
    for (const w of wanted) {
      const k = `${w.px},${w.pz}`;
      if (this.grass.has(k)) continue;
      if (performance.now() - t0 > budgetMs) break;
      const data = generateGrassPatch(w.px, w.pz, p.grassDensity);
      const g = new THREE.InstancedBufferGeometry();
      g.index = this.tuft.index;
      g.setAttribute('position', this.tuft.attributes.position);
      if (data) {
        g.setAttribute('aOffset', new THREE.InstancedBufferAttribute(data.offset, 3));
        g.setAttribute('aRand', new THREE.InstancedBufferAttribute(data.rand, 4));
        g.instanceCount = data.count;
      } else g.instanceCount = 0;
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(GRASS_PATCH / 2, 8, GRASS_PATCH / 2), GRASS_PATCH * 0.9 + 12);
      const mesh = new THREE.Mesh(g, this.grassMat);
      mesh.position.set(w.px * GRASS_PATCH - this.origin.x, 0, w.pz * GRASS_PATCH - this.origin.z);
      this.grassGroup.add(mesh);
      this.grass.set(k, mesh);
    }
  }

  private streamHills() {
    const dx = this.camAbs.x - this.hillsCenter.x, dz = this.camAbs.z - this.hillsCenter.y;
    if (this.hills && dx * dx + dz * dz < 350 * 350) {
      this.hills.position.set(this.camAbs.x - this.origin.x - (this.hillsCenter.x - this.origin.x) + (this.hillsCenter.x - this.origin.x), 0, this.camAbs.z - this.origin.z);
      this.hills.position.x = this.hillsCenter.x - this.origin.x;
      this.hills.position.z = this.hillsCenter.y - this.origin.z;
      return;
    }
    const geo = buildHillsGeometry(this.camAbs.x, this.camAbs.z, this.preset.ring * CHUNK * 0.9);
    if (this.hills) { this.hills.geometry.dispose(); this.hills.geometry = geo; }
    else { this.hills = new THREE.Mesh(geo, this.hillsMat); this.hills.frustumCulled = false; this.hills.renderOrder = -50; this.scene.add(this.hills); }
    this.hillsCenter.set(this.camAbs.x, this.camAbs.z);
    this.hills.position.set(this.camAbs.x - this.origin.x, 0, this.camAbs.z - this.origin.z);
  }

  // ---------------------------------------------------------------- reflection
  private renderReflection() {
    const p = this.preset;
    if (p.reflection <= 0) { this.U.uReflOn.value = 0; return; }
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const w = Math.max(64, Math.round(size.x * p.reflection)), h = Math.max(64, Math.round(size.y * p.reflection));
    if (!this.rt || this.rt.width !== w || this.rt.height !== h) {
      this.rt?.dispose();
      this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: true, samples: p.msaa ? 4 : 0, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
      this.rt.texture.colorSpace = THREE.NoColorSpace;
    }
    if (this.frameN % p.reflectionEvery !== 0 && this.U.uReflOn.value > 0.5) return;
    const cam = this.camera;
    const rc = this.reflCam;
    const camPos = cam.position;
    const rotation = new THREE.Matrix4().extractRotation(cam.matrixWorld);
    const look = new THREE.Vector3(0, 0, -1).applyMatrix4(rotation).add(camPos);
    const n = new THREE.Vector3(0, 1, 0);
    const rp = new THREE.Vector3(0, 0, 0);
    const view = new THREE.Vector3().subVectors(rp, camPos);
    if (view.dot(n) > 0) { this.U.uReflOn.value = 0; return; }
    view.reflect(n).negate().add(rp);
    const target = new THREE.Vector3().subVectors(rp, look).reflect(n).negate().add(rp);
    rc.position.copy(view);
    rc.up.set(0, 1, 0).applyMatrix4(rotation).reflect(n);
    rc.lookAt(target);
    rc.fov = cam.fov; rc.aspect = cam.aspect; rc.near = cam.near; rc.far = cam.far;
    rc.updateProjectionMatrix();
    rc.updateMatrixWorld(true);
    rc.matrixWorldInverse.copy(rc.matrixWorld).invert();
    (this.U.uReflMatrix.value as THREE.Matrix4).set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(rc.projectionMatrix).multiply(rc.matrixWorldInverse);
    this.U.uRefl.value = this.rt.texture;
    const prevTarget = this.renderer.getRenderTarget();
    this.U.uReflect.value = 1;
    this.grassGroup.visible = false;
    (this.U.uCamPos.value as THREE.Vector3).copy(rc.position);
    this.renderer.setRenderTarget(this.rt);
    this.renderer.clear();
    this.renderer.render(this.scene, rc);
    this.renderer.setRenderTarget(prevTarget);
    (this.U.uCamPos.value as THREE.Vector3).copy(cam.position);
    this.U.uReflect.value = 0;
    this.grassGroup.visible = true;
    this.U.uReflOn.value = 1;
  }

  // ---------------------------------------------------------------- frame loop
  private frame = (now: number) => {
    if (this.disposed) return;
    const budget = 1000 / this.preset.fps;
    const raw = now - this.lastT;
    if (raw < budget - 2) { this.raf = requestAnimationFrame(this.frame); return; }
    const dt = Math.min(raw / 1000, 0.1);
    this.lastT = now;
    this.frameN++;
    this.U.uTime.value += dt;
    this.updateDrone(dt);

    this.envTimer += dt;
    if (this.envTimer > (this.storyNight > 0 && this.storyNight < 1 ? 0.12 : 0.6)) { this.envTimer = 0; this.updateEnvironment(); }
    this.envCallbackTimer += dt;
    if (this.envCallbackTimer > 20 || (this.envCallbackTimer > 1.2 && this.storyNight > 0 && this.storyNight < 1)) { this.envCallbackTimer = 0; this.emitEnvironment(); }
    if (this.lut.busy) this.lut.step(6);
    if (this.env) {
      this.exposure += (this.env.lights.exposure - this.exposure) * (1 - Math.exp(-dt / 1.1));
      this.U.uExposure.value = this.exposure;
      this.U.uNight.value = clamp(Math.log10(this.exposure) / Math.log10(38), 0, 1);
    }
    this.streamChunks(this.frameN < 4 ? 40 : 4.5);
    this.streamGrass(this.frameN < 4 ? 12 : 2.5);
    this.streamHills();
    this.U.uCloudWind.value.set(0.00012, 0.00005).multiplyScalar(this.reduceMotion ? 0.4 : 1);

    this.renderReflection();
    this.renderer.render(this.scene, this.camera);

    // statistics + adaptive quality
    this.fpsEma += (1000 / Math.max(raw, 1) - this.fpsEma) * 0.06;
    this.statTimer += dt;
    if (this.statTimer > 1) {
      this.statTimer = 0;
      const i = this.renderer.info;
      this.stats = { fps: Math.round(this.fpsEma), quality: this.preset.name, calls: i.render.calls, triangles: i.render.triangles, chunks: this.chunks.size, grassPatches: this.grass.size, reflection: this.U.uReflOn.value > 0.5 };
      this.opts.onStats?.(this.stats);
      if (this.setting === 'auto' && this.frameN > 120) {
        const target = this.preset.fps;
        if (this.fpsEma < target * 0.62) this.lowSince += 1; else this.lowSince = 0;
        if (this.lowSince >= 4) {
          this.lowSince = 0;
          const order: QualityName[] = ['high', 'balanced', 'performance', 'minimal'];
          const next = order[Math.min(order.length - 1, order.indexOf(this.preset.name) + 1)];
          if (next !== this.preset.name) { this.preset = PRESETS[next]; this.applyPreset(); }
        }
      }
    }
    this.raf = requestAnimationFrame(this.frame);
  };
}

function transmittanceTint(dir: V3): V3 {
  // Warm the Moon near the horizon without importing the full transmittance twice.
  const h = clamp(dir[1], 0, 1);
  const k = Math.pow(h, 0.35);
  return [1, 0.82 + 0.18 * k, 0.62 + 0.38 * k];
}
