import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DepthTexture, DoubleSide, FloatType, HalfFloatType, InstancedBufferAttribute,
  InstancedBufferGeometry, LessEqualDepth, LinearFilter, Matrix3, Matrix4, Mesh, NearestFilter, OrthographicCamera, PerspectiveCamera, Points,
  RGBAFormat, Scene, ShaderMaterial, SphereGeometry, Sphere, UnsignedByteType, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget, CylinderGeometry, IcosahedronGeometry,
  Float32BufferAttribute, NormalBlending, type Object3D, type IUniform,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type QualityTier } from '@terrain/shared';
import { skyRadiance, sunTransmittance, type Vec3 } from './atmosphere';
import { clamp, mix, mulberry32, smoothstep, hash2 } from './noise';
import { PROFILES, detectTier, gpuInfo, type QualityProfile, type Tier, type GpuInfo } from './quality';
import { buildStarField } from './stars';
import { chooseHeading, computeSky, hoursUntilNight, type SkyState } from './skyClock';
import * as S from './shaders';
import { forestDensity, heightAt, lakeDepth, pathX } from './terrain';

export type WorldMode = 'story' | 'app' | 'docs';
export interface WorldOptions {
  canvas: HTMLCanvasElement;
  quality: QualityTier;
  mode: WorldMode;
  geo: { lat: number; lon: number };
  timeOverride?: Date | null;
  reducedMotion?: boolean;
}
export interface WorldStats {
  fps: number; frameMs: number; backend: 'webgl2'; quality: Tier; resolutionScale: number; gpu: string;
  chunks: number; grassTiles: number; drawCalls: number; triangles: number;
  sky: SkyState | null; reflecting: boolean;
}

const MODE = {
  story: { clearance: 30, pitch: -7, creep: 1.6, amp: 42 },
  app: { clearance: 21, pitch: -5.5, creep: 2.6, amp: 30 },
  docs: { clearance: 34, pitch: -6.5, creep: 1.3, amp: 26 },
} as const;
const STORY_LENGTH = 4300;
const TIERS = [
  { size: 160, res: 56, drop: 0, skirt: 2.5, trees: true },
  { size: 640, res: 40, drop: 0.7, skirt: 9, trees: false },
  { size: 2560, res: 36, drop: 3.2, skirt: 45, trees: false },
] as const;

const v3 = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const u = <T,>(value: T): IUniform<T> => ({ value });
const lerp = mix;
const toV3 = (a: ArrayLike<number>) => v3(a[0]!, a[1]!, a[2]!);
const smoothDamp = (cur: number, target: number, vel: { v: number }, smoothTime: number, dt: number) => {
  const omega = 2 / smoothTime, x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = cur - target;
  const temp = (vel.v + omega * change) * dt;
  vel.v = (vel.v - omega * temp) * exp;
  return target + (change + temp) * exp;
};

interface Chunk { mesh: Mesh; trees?: Mesh; shadows?: Mesh }

export class WorldRenderer {
  readonly renderer: WebGLRenderer;
  readonly gpu: GpuInfo;
  private scene = new Scene();
  private camera = new PerspectiveCamera(52, 1, 2, 12000);
  private reflCam = new PerspectiveCamera(52, 1, 2, 12000);
  private quadCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: Mesh;
  private sceneRT!: WebGLRenderTarget;
  private reflRT!: WebGLRenderTarget;
  private composite!: ShaderMaterial;
  private profile!: QualityProfile;
  private requested: QualityTier;
  private opts: WorldOptions;
  private hdr: boolean;

  private U = {
    uTime: u(0), uSunDir: u(v3(0, 1, 0)), uMoonDir: u(v3(0, -1, 0)), uSunColor: u(v3()), uMoonColor: u(v3()),
    uAmbSky: u(v3()), uAmbGround: u(v3()), uFogColor: u(v3()), uFogSun: u(v3()), uFogDensity: u(1 / 3400),
    uClipY: u(-1e5), uWind: u(new Vector2(1, 0.3)), uDrone: u(v3()), uDroneStrength: u(1),
    uCloudCover: u(0.34), uCloudOffset: u(new Vector2(0.3, 0.7)), uCamXZ: u(new Vector2()),
  };
  private skyMat!: ShaderMaterial; private starMat!: ShaderMaterial; private terrainMat!: ShaderMaterial;
  private grassMat!: ShaderMaterial; private treeMat!: ShaderMaterial; private treeShadowMat!: ShaderMaterial;
  private skyMesh!: Mesh; private stars!: Points;
  private chunks = new Map<string, Chunk>();
  private grass = new Map<string, Mesh>();
  private bladeGeo!: BufferGeometry; private treeGeo!: BufferGeometry; private shadowGeo!: BufferGeometry;

  private raf = 0; private running = false; private lastT = 0; private time = 0; private frameCount = 0;
  private fpsAccum = 0; private fpsFrames = 0; private fps = 60; private frameMs = 16;
  private slowWindows = 0;
  private mode: WorldMode;
  private progress = 0;
  private rig = { dist: 0, vel: { v: 0 }, idle: 0, y: 40, yVel: { v: 0 }, roll: 0, yaw: 0, pitch: -7 * Math.PI / 180, clearance: 30, amp: 42, creep: 1.6 };
  private heading: number;
  private warpHours = 0; private nightHours = 0;
  private sky: SkyState | null = null;
  private waterNear = false; private waterCheckAt = 0;
  private reflecting = false;
  private stats = { drawCalls: 0, triangles: 0 };
  private wasPaused = false;

  constructor(opts: WorldOptions) {
    this.opts = opts;
    this.requested = opts.quality;
    this.mode = opts.mode;
    this.renderer = new WebGLRenderer({ canvas: opts.canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!this.renderer.capabilities.isWebGL2) throw new Error('WebGL2 is required');
    this.renderer.autoClear = false;
    this.renderer.setClearColor(new Color(0x000000), 1);
    this.gpu = gpuInfo(this.renderer.getContext());
    const ext = this.renderer.extensions;
    this.hdr = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');
    const geo = opts.geo;
    this.heading = chooseHeading(opts.timeOverride ?? new Date(), geo);
    this.nightHours = hoursUntilNight(opts.timeOverride ?? new Date(), geo);
    this.quad = new Mesh(new BufferGeometry().setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)), undefined);
    this.quad.frustumCulled = false;
    this.buildStatic();
    this.applyProfile(this.requested === 'auto' ? detectTier(this.gpu) : this.requested);
    this.resize();
    const p = MODE[this.mode];
    Object.assign(this.rig, { clearance: p.clearance, amp: p.amp, creep: p.creep, pitch: (p.pitch * Math.PI) / 180 });
    this.rig.dist = 40;
    this.onVis = this.onVis.bind(this);
    document.addEventListener('visibilitychange', this.onVis);
    window.addEventListener('resize', this.resizeBound);
  }
  private resizeBound = () => this.resize();
  private onVis() { if (document.hidden) { this.wasPaused = true; } else if (this.wasPaused) { this.wasPaused = false; this.lastT = performance.now(); } }

  // ---------------------------------------------------------------------------------------------- public API
  setMode(m: WorldMode) { this.mode = m; }
  setProgress(p: number) { this.progress = clamp(p, 0, 1); }
  setQuality(q: QualityTier) { this.requested = q; this.applyProfile(q === 'auto' ? detectTier(this.gpu) : q); this.resize(); }
  setTimeOverride(d: Date | null) { this.opts.timeOverride = d; this.heading = chooseHeading(d ?? new Date(), this.opts.geo); this.nightHours = hoursUntilNight(d ?? new Date(), this.opts.geo); }
  setGeo(g: { lat: number; lon: number }) { this.opts.geo = g; this.setTimeOverride(this.opts.timeOverride ?? null); }
  setReducedMotion(v: boolean) { this.opts.reducedMotion = v; }
  getStats(): WorldStats {
    return { fps: this.fps, frameMs: this.frameMs, backend: 'webgl2', quality: this.profile.tier, resolutionScale: this.profile.resolutionScale, gpu: this.gpu.renderer, chunks: this.chunks.size, grassTiles: this.grass.size, drawCalls: this.stats.drawCalls, triangles: this.stats.triangles, sky: this.sky, reflecting: this.reflecting };
  }
  getSky() { return this.sky; }
  /** Jump the camera/time to the state for story progress `p` (deterministic screenshots; also used on route changes). */
  snap(p: number) {
    this.progress = clamp(p, 0, 1);
    const e = this.progress * this.progress * (3 - 2 * this.progress) * 0.35 + this.progress * 0.65;
    this.rig.dist = this.mode === 'story' ? e * STORY_LENGTH : this.rig.dist;
    this.rig.idle = 0; this.rig.vel.v = 0;
    this.warpHours = this.mode === 'story' ? smoothstep(0.58, 0.9, this.progress) * this.nightHours : 0;
    const x = pathX(this.rig.dist, this.rig.amp);
    this.rig.y = Math.max(0, heightAt(x, -this.rig.dist)) + this.rig.clearance;
    this.rig.pitch = (this.pitchFor() * Math.PI) / 180;
  }

  start() { if (this.running) return; this.running = true; this.lastT = performance.now(); this.raf = requestAnimationFrame((t) => this.frame(t)); }
  stop() { this.running = false; cancelAnimationFrame(this.raf); }
  /** Render exactly `n` frames synchronously (used for deterministic screenshots/tests). */
  renderFrames(n: number, dt = 1 / 30) { for (let i = 0; i < n; i++) this.step(dt); }
  dispose() {
    this.stop();
    document.removeEventListener('visibilitychange', this.onVis);
    window.removeEventListener('resize', this.resizeBound);
    for (const c of this.chunks.values()) this.disposeChunk(c);
    for (const g of this.grass.values()) g.geometry.dispose();
    this.sceneRT?.dispose(); this.reflRT?.dispose();
    this.renderer.dispose();
  }

  // ---------------------------------------------------------------------------------------------- setup
  private applyProfile(t: Tier) {
    this.profile = { ...PROFILES[t] };
    this.skyMat?.dispose();
    this.skyMat = new ShaderMaterial({
      vertexShader: S.skyVertex, fragmentShader: S.skyFragment(this.profile.skySteps, this.profile.skyLightSteps),
      uniforms: { ...this.U, uNight: u(0), uNightSky: u(v3(0.0016, 0.0028, 0.0066)), uMoonGlow: u(v3()), uSunDisc: u(1), uSunDiscColor: u(v3()), uMoonRadius: u(0.0105), uMoonBright: u(2.3), uPole: u(v3(0, 1, 0)), uWorld2Eq: u(new Matrix3()), uMilky: u(0) },
      depthWrite: false, depthTest: true, depthFunc: LessEqualDepth, side: DoubleSide,
    });
    if (this.skyMesh) this.skyMesh.material = this.skyMat;
    this.terrainMat?.dispose();
    this.terrainMat = new ShaderMaterial({ vertexShader: S.terrainVertex, fragmentShader: S.terrainFragment(this.profile.cloudShadows), uniforms: { ...this.U }, side: DoubleSide });
    this.grassMat?.dispose();
    this.grassMat = new ShaderMaterial({ vertexShader: S.grassVertex, fragmentShader: S.grassFragment(this.profile.cloudShadows), uniforms: { ...this.U, uGrassRadius: u(this.profile.grassRadius) }, side: DoubleSide });
    this.treeMat?.dispose();
    this.treeMat = new ShaderMaterial({ vertexShader: S.treeVertex, fragmentShader: S.treeFragment, uniforms: { ...this.U }, side: DoubleSide });
    // invalidate world content; it is cheap to stream again
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear();
    for (const g of this.grass.values()) { this.scene.remove(g); g.geometry.dispose(); }
    this.grass.clear();
    this.rebuildComposite();
  }

  private buildStatic() {
    const sky = new Mesh(new SphereGeometry(1, 48, 32), undefined);
    sky.frustumCulled = false; sky.renderOrder = -2;
    sky.layers.enable(1); sky.layers.enable(2);
    this.skyMesh = sky;
    this.scene.add(sky);

    const sf = buildStarField();
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(new Float32Array(sf.count * 3), 3));
    g.setAttribute('aDir', new Float32BufferAttribute(sf.dirs, 3));
    g.setAttribute('aMag', new Float32BufferAttribute(sf.mags, 1));
    g.setAttribute('aColor', new Float32BufferAttribute(sf.colors, 3));
    this.starMat = new ShaderMaterial({ vertexShader: S.starVertex, fragmentShader: S.starFragment, uniforms: { ...this.U, uEq2World: u(new Matrix3()), uStarVis: u(0), uPixelRatio: u(1), uStarGain: u(0.9) }, blending: AdditiveBlending, transparent: true, depthWrite: false, depthTest: true });
    this.stars = new Points(g, this.starMat);
    this.stars.frustumCulled = false; this.stars.renderOrder = -1;
    this.stars.layers.enable(1); this.stars.layers.enable(2);
    this.scene.add(this.stars);

    // grass blade: 7 vertices, tapered
    const rows = [[0, 1], [0.34, 0.86], [0.67, 0.56]] as const;
    const pos: number[] = [];
    for (const [y, w] of rows) pos.push(-w * 0.5, y, 0, w * 0.5, y, 0);
    pos.push(0, 1, 0);
    const bg = new BufferGeometry();
    bg.setAttribute('position', new Float32BufferAttribute(pos, 3));
    bg.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6]);
    this.bladeGeo = bg;

    // tree: trunk + three lumpy crowns
    const trunk = new CylinderGeometry(0.018, 0.04, 0.42, 6, 1).translate(0, 0.21, 0).toNonIndexed();
    const col = (geo: BufferGeometry, r: number, gg: number, b: number, leaf: number) => {
      const n = geo.attributes['position']!.count;
      const c = new Float32Array(n * 3), l = new Float32Array(n);
      for (let i = 0; i < n; i++) { c[i * 3] = r; c[i * 3 + 1] = gg; c[i * 3 + 2] = b; l[i] = leaf; }
      geo.setAttribute('color', new BufferAttribute(c, 3)); geo.setAttribute('aLeaf', new BufferAttribute(l, 1));
      geo.deleteAttribute('uv');
      return geo;
    };
    const blob = (x: number, y: number, z: number, r: number, sy: number) => col(new IcosahedronGeometry(r, 3).scale(1, sy, 1).translate(x, y, z), 0, 0, 0, 1);
    this.treeGeo = mergeGeometries([col(trunk, 0.09, 0.06, 0.04, 0), blob(0, 0.62, 0, 0.30, 0.95), blob(0.15, 0.5, 0.06, 0.22, 0.85), blob(-0.13, 0.76, -0.05, 0.21, 0.9)], false)!;

    // tree shadow decal quad on XZ
    const sg = new BufferGeometry();
    sg.setAttribute('position', new Float32BufferAttribute([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5], 3));
    sg.setIndex([0, 2, 1, 0, 3, 2]);
    this.shadowGeo = sg;
    this.treeShadowMat = new ShaderMaterial({ vertexShader: S.treeShadowVertex, fragmentShader: S.treeShadowFragment, uniforms: { ...this.U, uShadowLen: u(1), uShadowStrength: u(0.5) }, transparent: true, depthWrite: false, blending: NormalBlending, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }

  private rebuildComposite() {
    const rt = this.profile.reflection !== 'none';
    this.composite?.dispose();
    this.composite = new ShaderMaterial({
      vertexShader: S.fullscreenVertex, fragmentShader: S.compositeFragment(rt ? 'rt' : 'none'),
      uniforms: { ...this.U, tScene: u(null as unknown), tDepth: u(null as unknown), tRefl: u(null as unknown), uInvProj: u(new Matrix4()), uCamWorld: u(new Matrix4()), uRes: u(new Vector2(1, 1)), uGrain: u(0.4), uExposure: u(1), uVignette: u(0.35), uWaterHeight: u(0), uSunSpec: u(v3()), uMoonSpec: u(v3()), uSkyZenith: u(v3()), uSkyHorizon: u(v3()) },
      depthTest: false, depthWrite: false,
    });
    this.quad.material = this.composite;
  }

  private makeRT(w: number, h: number, depth: boolean, samples = 0): WebGLRenderTarget {
    const rt = new WebGLRenderTarget(w, h, {
      type: this.hdr ? HalfFloatType : UnsignedByteType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter,
      depthBuffer: true, samples: this.hdr ? samples : 0,
    });
    if (depth) { rt.depthTexture = new DepthTexture(w, h, FloatType); rt.depthTexture.minFilter = NearestFilter; rt.depthTexture.magFilter = NearestFilter; }
    return rt;
  }

  private resize() {
    const canvas = this.opts.canvas;
    const cw = canvas.clientWidth || window.innerWidth, ch = canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, this.profile.pixelRatioCap) * this.profile.resolutionScale;
    const w = Math.max(2, Math.floor(cw * dpr)), h = Math.max(2, Math.floor(ch * dpr));
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.sceneRT?.dispose(); this.reflRT?.dispose();
    this.sceneRT = this.makeRT(w, h, true, this.profile.msaa);
    const rs = this.profile.reflectionScale;
    this.reflRT = this.makeRT(Math.max(2, Math.floor(w * rs)), Math.max(2, Math.floor(h * rs)), false, 0);
    const aspect = w / h;
    const fov = Math.max(52, (2 * Math.atan(Math.tan((40 * Math.PI) / 180) / aspect) * 180) / Math.PI);
    this.camera.aspect = aspect; this.camera.fov = Math.min(fov, 95); this.camera.updateProjectionMatrix();
    this.reflCam.aspect = aspect; this.reflCam.fov = this.camera.fov; this.reflCam.updateProjectionMatrix();
    this.composite.uniforms['uRes']!.value.set(w, h);
    (this.starMat.uniforms['uPixelRatio'] as IUniform<number>).value = Math.max(1, dpr);
  }

  // ---------------------------------------------------------------------------------------------- frame
  private frame(now: number) {
    if (!this.running) return;
    this.raf = requestAnimationFrame((t) => this.frame(t));
    if (document.hidden) return;
    const cap = this.profile.fpsCap;
    if (cap && now - this.lastT < 1000 / cap - 1) return;
    const dt = Math.min(0.1, (now - this.lastT) / 1000);
    this.lastT = now;
    const t0 = performance.now();
    this.step(dt);
    this.frameMs = lerp(this.frameMs, performance.now() - t0, 0.1);
    this.fpsAccum += dt; this.fpsFrames++;
    if (this.fpsAccum >= 1) {
      this.fps = this.fpsFrames / this.fpsAccum; this.fpsAccum = 0; this.fpsFrames = 0;
      this.adapt();
    }
  }

  /** Adaptive quality: if the GPU cannot hold ~30fps, trade resolution first, then drop a tier. */
  private adapt() {
    if (this.fps < 26) this.slowWindows++; else this.slowWindows = Math.max(0, this.slowWindows - 1);
    if (this.slowWindows < 4) return;
    this.slowWindows = 0;
    if (this.profile.resolutionScale > 0.62) { this.profile.resolutionScale = Math.max(0.55, this.profile.resolutionScale - 0.15); this.resize(); return; }
    if (this.requested === 'auto') {
      const order: Tier[] = ['high', 'balanced', 'performance', 'minimal'];
      const i = order.indexOf(this.profile.tier);
      if (i < order.length - 1) { this.applyProfile(order[i + 1]!); this.resize(); }
    }
  }

  private step(dt: number) {
    this.time += dt; this.frameCount++;
    const U = this.U;
    const reduced = !!this.opts.reducedMotion;
    // ---- sky / time
    const real = this.opts.timeOverride ?? new Date();
    const warp = this.mode === 'story' ? smoothstep(0.58, 0.9, this.progress) : 0;
    this.warpHours = lerp(this.warpHours, warp * this.nightHours, 1 - Math.exp(-dt * 2.2));
    const date = new Date(real.getTime() + this.warpHours * 3600_000);
    const sky = computeSky(date, this.opts.geo, this.heading);
    this.sky = sky;
    this.updateLighting(sky, dt);

    // ---- camera rig
    this.updateRig(dt, reduced);
    this.camera.updateMatrixWorld();
    U.uCamXZ.value.set(this.camera.position.x, this.camera.position.z);
    const fwd = v3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    U.uDrone.value.set(this.camera.position.x + fwd.x * 26, this.camera.position.y, this.camera.position.z + fwd.z * 26);
    U.uTime.value = this.time;
    const windA = 0.6 + 0.35 * Math.sin(this.time * 0.021) + 0.15 * Math.sin(this.time * 0.057 + 2);
    const windS = 3.2 + 1.3 * Math.sin(this.time * 0.07 + 1) + 0.6 * Math.sin(this.time * 0.19);
    U.uWind.value.set(Math.cos(windA) * windS, Math.sin(windA) * windS);
    U.uCloudOffset.value.x -= Math.cos(windA) * 5.5 * 0.00042 * dt;
    U.uCloudOffset.value.y -= Math.sin(windA) * 5.5 * 0.00042 * dt;
    U.uDroneStrength.value = 0.85 + 0.25 * Math.sin(this.time * 0.9);

    // ---- streaming
    this.stream();

    // ---- water visibility
    if (this.time > this.waterCheckAt) {
      this.waterCheckAt = this.time + 0.6;
      const c = this.camera.position;
      let near = 9;
      for (let a = 0; a < 8; a++) near = Math.min(near, lakeDepth(c.x + Math.cos(a * 0.785) * 1400, c.z + Math.sin(a * 0.785) * 1400));
      near = Math.min(near, lakeDepth(c.x, c.z - 600), lakeDepth(c.x, c.z - 1500), lakeDepth(c.x, c.z));
      this.waterNear = near < 1.6;
    }
    this.draw();
  }

  private updateRig(dt: number, reduced: boolean) {
    const r = this.rig;
    const p = MODE[this.mode];
    const k = 1 - Math.exp(-dt * 0.9);
    r.clearance = lerp(r.clearance, p.clearance, k); r.amp = lerp(r.amp, p.amp, k);
    r.creep = lerp(r.creep, p.creep * (reduced ? 0.25 : 1), k);
    r.pitch = lerp(r.pitch, (this.pitchFor() * Math.PI) / 180, 1 - Math.exp(-dt * 1.4));
    r.idle += r.creep * dt;
    if (this.mode === 'story') {
      const e = this.progress * this.progress * (3 - 2 * this.progress) * 0.35 + this.progress * 0.65;
      const target = e * STORY_LENGTH + r.idle;
      r.dist = smoothDamp(r.dist, target, r.vel, reduced ? 2.4 : 1.1, dt);
    } else {
      r.dist += r.creep * dt * (1 + 0.15 * Math.sin(this.time * 0.13));
      r.vel.v = r.creep;
    }
    const s = r.dist;
    const t = this.time;
    const gust = (a: number, f: number) => Math.sin(t * f + a) * 0.6 + Math.sin(t * f * 2.31 + a * 1.7) * 0.4;
    const wind = reduced ? 0 : 1;
    const x = pathX(s, r.amp) + gust(0.3, 0.23) * 1.6 * wind;
    const z = -s;
    const dx = (pathX(s + 2, r.amp) - pathX(s - 2, r.amp)) / 4;
    const vx = dx * r.vel.v;
    r.roll = lerp(r.roll, clamp(-vx * 0.014, -0.04, 0.04), 1 - Math.exp(-dt * 1.6));
    const lakeYaw = this.mode === 'story' ? -0.16 * smoothstep(0.22, 0.42, this.progress) * (1 - smoothstep(0.55, 0.75, this.progress)) : 0;
    r.yaw = lerp(r.yaw, -Math.atan(dx) * 0.55 + lakeYaw, 1 - Math.exp(-dt * 1.2));
    const ground = Math.max(0, (heightAt(x, z) + heightAt(x, z - 40) + heightAt(x, z - 100)) / 3);
    r.y = smoothDamp(r.y, ground + r.clearance, r.yVel, 2.4, dt);
    const bob = (Math.sin(t * 0.61) * 0.22 + Math.sin(t * 1.37 + 1.0) * 0.12) * wind;
    this.camera.position.set(x, r.y + bob, z);
    const pitch = r.pitch + (gust(1.1, 0.19) * 0.0045) * wind;
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(pitch, r.yaw + gust(2.2, 0.17) * 0.004 * wind, r.roll + gust(0.7, 0.21) * 0.0035 * wind);
  }

  private pitchFor(): number {
    if (this.mode !== 'story') return MODE[this.mode].pitch;
    const p = this.progress;
    // keyframes: hero, agents, lake, ... night
    const k: [number, number][] = [[0, -6.5], [0.3, -8], [0.5, -11], [0.7, -7], [0.88, -3.5], [1, -3]];
    for (let i = 1; i < k.length; i++) if (p <= k[i]![0]) { const [p0, a0] = k[i - 1]!; const [p1, a1] = k[i]!; return lerp(a0, a1, smoothstep(p0, p1, p)); }
    return -3;
  }

  // ---------------------------------------------------------------------------------------------- lighting
  private updateLighting(sky: SkyState, dt: number) {
    const U = this.U;
    const sunDir = sky.sunDir as Vec3, sunAlt = sky.sunAlt;
    const horizonFade = smoothstep(-1.4, 1.3, sunAlt);
    const trans = sunTransmittance(sunDir);
    const night = smoothstep(-1, -13, sunAlt);
    const moonVis = smoothstep(-2, 6, sky.moonAlt) * Math.pow(sky.moon.illumination, 0.85) * (1 - smoothstep(-6, 4, sunAlt));
    const sunCol = trans.map((c) => c * 3.7 * horizonFade) as Vec3;
    U.uSunDir.value.set(...(sunDir as [number, number, number]));
    U.uMoonDir.value.set(...sky.moonDir);
    U.uSunColor.value.set(...sunCol);
    U.uMoonColor.value.set(0.50 * 0.33 * moonVis, 0.60 * 0.33 * moonVis, 0.85 * 0.33 * moonVis);
    const az = Math.atan2(sunDir[0], -sunDir[2]);
    const dirAt = (az0: number, alt: number): Vec3 => [Math.sin(az0) * Math.cos(alt), Math.sin(alt), -Math.cos(az0) * Math.cos(alt)];
    const away = dirAt(az + Math.PI, 0.09), toward = dirAt(az, 0.07), up: Vec3 = [0, 1, 0], mid = dirAt(az + Math.PI * 0.5, 0.8);
    const st = this.profile.skySteps, ls = this.profile.skyLightSteps;
    const zen = skyRadiance(up, sunDir, st, ls), hAway = skyRadiance(away, sunDir, st, ls), hSun = skyRadiance(toward, sunDir, st, ls), m45 = skyRadiance(mid, sunDir, st, ls);
    const nightSky: Vec3 = [0.0016, 0.0028, 0.0066];
    const star: Vec3 = [0.028, 0.038, 0.075];
    const amb: Vec3 = [0, 1, 2].map((i) => (zen[i]! * 0.45 + m45[i]! * 0.55) * 0.95 + star[i]! * night * 0.9 + [0.02, 0.03, 0.05][i]! * moonVis + nightSky[i]! * night) as Vec3;
    U.uAmbSky.value.set(...amb);
    U.uAmbGround.value.set(amb[0] * 0.30 + sunCol[0] * 0.020, amb[1] * 0.36 + sunCol[1] * 0.030, amb[2] * 0.28 + sunCol[2] * 0.010);
    const fogA: Vec3 = [0, 1, 2].map((i) => hAway[i]! + nightSky[i]! * night * 1.4 + [0.02, 0.03, 0.05][i]! * moonVis * 0.5) as Vec3;
    const fogS: Vec3 = [0, 1, 2].map((i) => hSun[i]! + nightSky[i]! * night * 1.4) as Vec3;
    U.uFogColor.value.set(...fogA); U.uFogSun.value.set(...fogS);
    const haze = 1 + 0.5 * (1 - smoothstep(4, 30, sunAlt)) * (sunAlt > -5 ? 1 : 0);
    U.uFogDensity.value = (1 / 3600) * haze;
    U.uCloudCover.value = 0.33 + 0.05 * Math.sin(this.time * 0.011);

    const sm = this.skyMat.uniforms;
    (sm['uNight'] as IUniform<number>).value = night;
    (sm['uMoonGlow'] as IUniform<Vector3>).value.set(0.35 * moonVis * 0.06, 0.45 * moonVis * 0.06, 0.7 * moonVis * 0.06);
    (sm['uSunDiscColor'] as IUniform<Vector3>).value.set(trans[0] * 260 * horizonFade, trans[1] * 260 * horizonFade, trans[2] * 260 * horizonFade);
    (sm['uPole'] as IUniform<Vector3>).value.set(...sky.poleDir);
    (sm['uMoonBright'] as IUniform<number>).value = 2.4;
    const eq = sky.eq2world;
    const m = new Matrix3().set(eq[0]!, eq[1]!, eq[2]!, eq[3]!, eq[4]!, eq[5]!, eq[6]!, eq[7]!, eq[8]!);
    (this.starMat.uniforms['uEq2World'] as IUniform<Matrix3>).value.copy(m);
    (sm['uWorld2Eq'] as IUniform<Matrix3>).value.copy(m.clone().transpose());
    const starVis = smoothstep(-3, -13, sunAlt) * (1 - 0.6 * moonVis);
    (this.starMat.uniforms['uStarVis'] as IUniform<number>).value = starVis;
    (sm['uMilky'] as IUniform<number>).value = smoothstep(-8, -16, sunAlt) * (1 - 0.9 * moonVis);

    const exposure = lerp(1.0, 3.2, night) * lerp(1, 0.92, smoothstep(30, 70, sunAlt));
    const cu = this.composite.uniforms;
    (cu['uExposure'] as IUniform<number>).value = exposure;
    (cu['uSunSpec'] as IUniform<Vector3>).value.set(trans[0] * horizonFade, trans[1] * horizonFade, trans[2] * horizonFade);
    (cu['uMoonSpec'] as IUniform<Vector3>).value.set(0.5 * moonVis, 0.6 * moonVis, 0.85 * moonVis);
    (cu['uSkyZenith'] as IUniform<Vector3>).value.set(...zen);
    (cu['uSkyHorizon'] as IUniform<Vector3>).value.set(...hAway);
    const ts = this.treeShadowMat.uniforms;
    (ts['uShadowLen'] as IUniform<number>).value = clamp(1 / Math.tan(Math.max(sunAlt, 2.5) * Math.PI / 180), 0.2, 9) * 0.5;
    (ts['uShadowStrength'] as IUniform<number>).value = 0.48 * smoothstep(0, 9, sunAlt) * (this.profile.treeShadows ? 1 : 0);
    void dt;
  }

  // ---------------------------------------------------------------------------------------------- streaming
  private stream() {
    const cam = this.camera.position;
    const t0 = performance.now();
    const radii = this.profile.tierRadii;
    const wanted = new Set<string>();
    const queue: { key: string; ti: number; i: number; j: number; d: number }[] = [];
    for (let ti = 0; ti < 3; ti++) {
      const T = TIERS[ti]!, R = radii[ti]!;
      const ci = Math.floor(cam.x / T.size), cj = Math.floor(cam.z / T.size);
      for (let di = -R; di <= R; di++) for (let dj = -R - 1; dj <= R; dj++) {
        const key = `${ti}:${ci + di}:${cj + dj}`;
        wanted.add(key);
        if (!this.chunks.has(key)) queue.push({ key, ti, i: ci + di, j: cj + dj, d: Math.hypot(di, dj + 0.5) * T.size * (ti === 0 ? 1 : 0.6) });
      }
    }
    for (const [key, c] of this.chunks) if (!wanted.has(key)) { this.disposeChunk(c); this.chunks.delete(key); }
    queue.sort((a, b) => a.d - b.d);
    const budget = this.frameCount < 3 ? 120 : 5;
    for (const q of queue) {
      if (performance.now() - t0 > budget) break;
      this.chunks.set(q.key, this.buildChunk(q.ti, q.i, q.j));
    }
    this.streamGrass(t0);
  }

  private disposeChunk(c: Chunk) {
    this.scene.remove(c.mesh); c.mesh.geometry.dispose();
    if (c.trees) { this.scene.remove(c.trees); c.trees.geometry.dispose(); }
    if (c.shadows) { this.scene.remove(c.shadows); c.shadows.geometry.dispose(); }
  }

  private buildChunk(ti: number, ci: number, cj: number): Chunk {
    const T = TIERS[ti]!;
    const res = T.res, n = res + 3;
    const x0 = ci * T.size, z0 = cj * T.size, step = T.size / res;
    const H = new Float32Array(n * n);
    // padded height grid indices -1..res+1 → 0..res+2
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) H[b * n + a] = heightAt(x0 + (a - 1) * step, z0 + (b - 1) * step);
    const pos = new Float32Array(n * n * 3), nor = new Float32Array(n * n * 3), forest = new Float32Array(n * n);
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
      const ia = clamp(a, 1, res + 1), ib = clamp(b, 1, res + 1);
      const wx = x0 + (ia - 1) * step, wz = z0 + (ib - 1) * step;
      const hC = H[ib * n + ia]!;
      const hx = (H[ib * n + ia + 1]! - H[ib * n + ia - 1]!) / (2 * step), hz = (H[(ib + 1) * n + ia]! - H[(ib - 1) * n + ia]!) / (2 * step);
      const inv = 1 / Math.hypot(hx, 1, hz);
      const i = b * n + a;
      const isSkirt = a === 0 || b === 0 || a === n - 1 || b === n - 1;
      pos[i * 3] = wx; pos[i * 3 + 1] = hC - T.drop - (isSkirt ? T.skirt : 0); pos[i * 3 + 2] = wz;
      nor[i * 3] = -hx * inv; nor[i * 3 + 1] = inv; nor[i * 3 + 2] = -hz * inv;
      forest[i] = ti < 2 || (a + b) % 1 === 0 ? forestDensity(wx, wz) : 0;
    }
    const idx = new Uint32Array((n - 1) * (n - 1) * 6);
    let k = 0;
    for (let b = 0; b < n - 1; b++) for (let a = 0; a < n - 1; a++) {
      const i0 = b * n + a, i1 = i0 + 1, i2 = i0 + n, i3 = i2 + 1;
      idx[k++] = i0; idx[k++] = i2; idx[k++] = i1; idx[k++] = i1; idx[k++] = i2; idx[k++] = i3;
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('normal', new BufferAttribute(nor, 3));
    geo.setAttribute('aForest', new BufferAttribute(forest, 1));
    geo.setIndex(new BufferAttribute(idx, 1));
    geo.boundingSphere = new Sphere(v3(x0 + T.size / 2, 40, z0 + T.size / 2), T.size * 0.75 + 260);
    const mesh = new Mesh(geo, this.terrainMat);
    mesh.layers.enable(1);
    this.scene.add(mesh);
    const chunk: Chunk = { mesh };
    if (T.trees && this.profile.trees) this.addTrees(chunk, ci, cj, x0, z0, T.size);
    return chunk;
  }

  private addTrees(chunk: Chunk, ci: number, cj: number, x0: number, z0: number, size: number) {
    const rng = mulberry32(((ci * 73856093) ^ (cj * 19349663)) >>> 0);
    const spacing = 15;
    const off: number[] = [], par: number[] = [];
    for (let a = 0; a * spacing < size; a++) for (let b = 0; b * spacing < size; b++) {
      const x = x0 + (a + rng()) * spacing, z = z0 + (b + rng()) * spacing;
      const dens = forestDensity(x, z);
      const p = 0.012 + 0.95 * Math.pow(dens, 1.4);
      if (rng() > p) continue;
      const h = heightAt(x, z);
      if (h < 1.9) continue;
      const th = 7 + rng() * 9 + dens * 4;
      off.push(x, h - 0.15, z);
      par.push(rng() * 6.283, th, th * (0.72 + rng() * 0.4), rng());
    }
    const count = off.length / 3;
    if (!count) return;
    const g = new InstancedBufferGeometry();
    if (this.treeGeo.index) g.setIndex(this.treeGeo.index);
    for (const name of Object.keys(this.treeGeo.attributes)) g.setAttribute(name, this.treeGeo.attributes[name]!);
    g.setAttribute('aOffset', new InstancedBufferAttribute(new Float32Array(off), 3));
    g.setAttribute('aParams', new InstancedBufferAttribute(new Float32Array(par), 4));
    g.instanceCount = count;
    g.boundingSphere = new Sphere(v3(x0 + size / 2, 20, z0 + size / 2), size * 0.75 + 30);
    const m = new Mesh(g, this.treeMat);
    m.layers.enable(1);
    this.scene.add(m);
    chunk.trees = m;
    if (this.profile.treeShadows) {
      const sg = new InstancedBufferGeometry();
      sg.index = this.shadowGeo.index;
      sg.setAttribute('position', this.shadowGeo.attributes['position']!);
      sg.setAttribute('aOffset', g.attributes['aOffset']!);
      sg.setAttribute('aParams', g.attributes['aParams']!);
      sg.instanceCount = count;
      sg.boundingSphere = new Sphere(v3(x0 + size / 2, 20, z0 + size / 2), size * 0.75 + 120);
      const s = new Mesh(sg, this.treeShadowMat);
      s.renderOrder = 1;
      this.scene.add(s);
      chunk.shadows = s;
    }
  }

  private streamGrass(t0: number) {
    const R = this.profile.grassRadius;
    if (R <= 0) return;
    const TS = 16;
    const cam = this.camera.position;
    const ci = Math.floor(cam.x / TS), cj = Math.floor(cam.z / TS);
    const rt = Math.ceil(R / TS) + 1;
    const wanted = new Set<string>();
    const todo: { key: string; i: number; j: number; d: number }[] = [];
    for (let di = -rt; di <= rt; di++) for (let dj = -rt; dj <= rt; dj++) {
      const d = Math.hypot((ci + di + 0.5) * TS - cam.x, (cj + dj + 0.5) * TS - cam.z);
      if (d > R + TS) continue;
      const key = `${ci + di}:${cj + dj}`;
      wanted.add(key);
      if (!this.grass.has(key)) todo.push({ key, i: ci + di, j: cj + dj, d });
    }
    for (const [k, m] of this.grass) if (!wanted.has(k)) { this.scene.remove(m); m.geometry.dispose(); this.grass.delete(k); }
    todo.sort((a, b) => a.d - b.d);
    let made = 0;
    const cap = this.frameCount < 3 ? 30 : this.profile.grassTilesPerFrame;
    for (const t of todo) {
      if (made >= cap || performance.now() - t0 > (this.frameCount < 3 ? 200 : 7)) break;
      const mesh = this.buildGrassTile(t.i, t.j, TS);
      if (mesh) { this.scene.add(mesh); this.grass.set(t.key, mesh); } else this.grass.set(t.key, new Mesh());
      made++;
    }
  }

  private buildGrassTile(ti: number, tj: number, TS: number): Mesh | null {
    const x0 = ti * TS, z0 = tj * TS;
    const G = 9, hs = TS / (G - 1);
    const hgrid = new Float32Array(G * G);
    let maxH = -1e9, minH = 1e9;
    for (let b = 0; b < G; b++) for (let a = 0; a < G; a++) { const h = heightAt(x0 + a * hs, z0 + b * hs); hgrid[b * G + a] = h; maxH = Math.max(maxH, h); minH = Math.min(minH, h); }
    if (maxH < 0.5) return null;
    const rng = mulberry32(((ti * 2654435761) ^ (tj * 40503)) >>> 0);
    const target = Math.round(TS * TS * this.profile.grassDensity);
    const forest = forestDensity(x0 + TS / 2, z0 + TS / 2);
    const keepForest = 1 - forest * 0.55;
    const off = new Float32Array(target * 3), par = new Float32Array(target * 4);
    let c = 0;
    for (let i = 0; i < target; i++) {
      const fx = rng(), fz = rng();
      const gx = fx * (G - 1), gz = fz * (G - 1);
      const ax = Math.min(G - 2, Math.floor(gx)), az = Math.min(G - 2, Math.floor(gz));
      const tx = gx - ax, tz = gz - az;
      const h = lerp(lerp(hgrid[az * G + ax]!, hgrid[az * G + ax + 1]!, tx), lerp(hgrid[(az + 1) * G + ax]!, hgrid[(az + 1) * G + ax + 1]!, tx), tz);
      const dens = smoothstep(0.55, 1.5, h) * keepForest;
      if (rng() > dens) continue;
      off[c * 3] = x0 + fx * TS; off[c * 3 + 1] = h - 0.03; off[c * 3 + 2] = z0 + fz * TS;
      par[c * 4] = rng() * 6.2832; par[c * 4 + 1] = 0.5 + rng() * 0.55; par[c * 4 + 2] = 0.05 + rng() * 0.03; par[c * 4 + 3] = rng();
      c++;
    }
    if (!c) return null;
    const g = new InstancedBufferGeometry();
    g.index = this.bladeGeo.index;
    g.setAttribute('position', this.bladeGeo.attributes['position']!);
    g.setAttribute('aOffset', new InstancedBufferAttribute(off.subarray(0, c * 3), 3));
    g.setAttribute('aParams', new InstancedBufferAttribute(par.subarray(0, c * 4), 4));
    g.instanceCount = c;
    g.boundingSphere = new Sphere(v3(x0 + TS / 2, (minH + maxH) / 2, z0 + TS / 2), TS * 0.75 + (maxH - minH));
    const m = new Mesh(g, this.grassMat);
    return m;
  }

  // ---------------------------------------------------------------------------------------------- draw
  private draw() {
    const r = this.renderer;
    const U = this.U;
    this.skyMesh.material = this.skyMat;
    this.skyMesh.position.copy(this.camera.position);
    this.skyMesh.scale.setScalar(9500);
    this.skyMesh.updateMatrixWorld();
    let calls = 0, tris = 0;
    const count = () => { calls += r.info.render.calls; tris += r.info.render.triangles; };

    // 1) planar reflection of the sky (and optionally the terrain) for the lake
    this.reflecting = this.profile.reflection !== 'none' && this.waterNear && this.camera.position.y > 1;
    if (this.reflecting) {
      const S = new Matrix4().makeScale(1, -1, 1);
      this.reflCam.matrixWorld.copy(S).multiply(this.camera.matrixWorld);
      this.reflCam.matrixWorldInverse.copy(this.reflCam.matrixWorld).invert();
      this.reflCam.projectionMatrix.copy(this.camera.projectionMatrix);
      this.reflCam.matrixWorldAutoUpdate = false;
      this.reflCam.layers.set(this.profile.reflection === 'terrain' ? 1 : 2);
      const sunDisc = this.skyMat.uniforms['uSunDisc'] as IUniform<number>;
      sunDisc.value = 0;
      const pr = this.starMat.uniforms['uPixelRatio'] as IUniform<number>;
      const pr0 = pr.value; pr.value = Math.max(1, pr0 * this.profile.reflectionScale * 1.4);
      U.uClipY.value = 0.0;
      r.setRenderTarget(this.reflRT);
      r.clear();
      this.skyMesh.position.set(this.reflCam.matrixWorld.elements[12]!, this.reflCam.matrixWorld.elements[13]!, this.reflCam.matrixWorld.elements[14]!);
      this.skyMesh.updateMatrixWorld();
      r.info.reset();
      r.render(this.scene, this.reflCam);
      count();
      sunDisc.value = 1;
      pr.value = pr0;
      U.uClipY.value = -1e5;
      this.skyMesh.position.copy(this.camera.position);
      this.skyMesh.updateMatrixWorld();
    }

    // 2) main scene → HDR target
    r.setRenderTarget(this.sceneRT);
    r.clear();
    r.info.reset();
    r.render(this.scene, this.camera);
    count();

    // 3) composite: water, exposure, tone mapping
    const cu = this.composite.uniforms;
    cu['tScene']!.value = this.sceneRT.texture;
    cu['tDepth']!.value = this.sceneRT.depthTexture;
    cu['tRefl']!.value = this.reflRT.texture;
    (cu['uInvProj']!.value as Matrix4).copy(this.camera.projectionMatrixInverse);
    (cu['uCamWorld']!.value as Matrix4).copy(this.camera.matrixWorld);
    r.setRenderTarget(null);
    r.clear();
    r.render(this.quad, this.quadCam);
    this.stats.drawCalls = calls; this.stats.triangles = tris;
  }
}
export type { Object3D };
