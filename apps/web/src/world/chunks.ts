import * as THREE from 'three';
import { PERIOD, hash2, lakeSdf, terrainHeight, treeSuitability } from './terrain';

export const CHUNK = 256;

export interface QualityPreset {
  name: 'high' | 'balanced' | 'performance' | 'minimal';
  dpr: number;
  msaa: boolean;
  /** Terrain ring radius in chunks. */
  ring: number;
  lodRes: [number, number, number, number];
  treeRing: number;
  treeCandidates: number;
  grassRadius: number;
  grassDensity: number;
  reflection: number; // render-target scale, 0 = analytic sky reflection only
  reflectionEvery: number;
  fps: number;
  stars: number;
}

export const PRESETS: Record<QualityPreset['name'], QualityPreset> = {
  high: { name: 'high', dpr: 2, msaa: true, ring: 7, lodRes: [96, 48, 24, 12], treeRing: 6, treeCandidates: 110, grassRadius: 130, grassDensity: 2.2, reflection: 0.75, reflectionEvery: 1, fps: 60, stars: 1536 },
  balanced: { name: 'balanced', dpr: 1.5, msaa: true, ring: 6, lodRes: [64, 32, 16, 8], treeRing: 4, treeCandidates: 70, grassRadius: 85, grassDensity: 1.5, reflection: 0.5, reflectionEvery: 2, fps: 60, stars: 1024 },
  performance: { name: 'performance', dpr: 1, msaa: false, ring: 5, lodRes: [48, 24, 12, 8], treeRing: 2, treeCandidates: 40, grassRadius: 48, grassDensity: 0.7, reflection: 0, reflectionEvery: 1, fps: 45, stars: 768 },
  minimal: { name: 'minimal', dpr: 0.75, msaa: false, ring: 4, lodRes: [24, 16, 10, 6], treeRing: 0, treeCandidates: 0, grassRadius: 0, grassDensity: 0, reflection: 0, reflectionEvery: 1, fps: 30, stars: 512 },
};

function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CELLS = PERIOD / CHUNK;
const wrapCell = (c: number) => ((c % CELLS) + CELLS) % CELLS;

export interface ChunkGeometry {
  geometry: THREE.BufferGeometry;
}

export function buildTerrainGeometry(cx: number, cz: number, res: number): THREE.BufferGeometry {
  const step = CHUNK / res;
  const x0 = cx * CHUNK, z0 = cz * CHUNK;
  const n = res + 1;
  const pad = res + 3;
  const H = new Float32Array(pad * pad);
  let lo = Infinity, hi = -Infinity;
  for (let j = -1; j <= res + 1; j++) for (let i = -1; i <= res + 1; i++) {
    const h = terrainHeight(x0 + i * step, z0 + j * step);
    H[(j + 1) * pad + (i + 1)] = h;
    if (j >= 0 && j <= res && i >= 0 && i <= res) { lo = Math.min(lo, h); hi = Math.max(hi, h); }
  }
  const skirt = 18;
  const edge: number[] = [];
  for (let i = 0; i < n; i++) edge.push(i); // top row j=0
  const vcount = n * n + 4 * res * 1 + 4; // skirt verts allocated below
  void vcount;
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= res; j++) for (let i = 0; i <= res; i++) {
    const h = H[(j + 1) * pad + (i + 1)];
    pos.push(i * step, h, j * step);
    const dx = (H[(j + 1) * pad + i] - H[(j + 1) * pad + i + 2]) / (2 * step);
    const dz = (H[j * pad + (i + 1)] - H[(j + 2) * pad + (i + 1)]) / (2 * step);
    const l = Math.hypot(dx, 1, dz);
    nor.push(dx / l, 1 / l, dz / l);
  }
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  // skirts hide the cracks between chunks of different detail
  const addSkirt = (ids: number[]) => {
    const base = pos.length / 3;
    for (const id of ids) { pos.push(pos[id * 3], pos[id * 3 + 1] - skirt, pos[id * 3 + 2]); nor.push(nor[id * 3], nor[id * 3 + 1], nor[id * 3 + 2]); }
    for (let k = 0; k < ids.length - 1; k++) idx.push(ids[k], base + k, ids[k + 1], ids[k + 1], base + k, base + k + 1);
  };
  const row = (j: number) => Array.from({ length: n }, (_, i) => j * n + i);
  const col = (i: number) => Array.from({ length: n }, (_, j) => j * n + i);
  addSkirt(row(0)); addSkirt(row(res)); addSkirt(col(0)); addSkirt(col(res));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  const mid = (lo + hi) / 2 - skirt / 2;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(CHUNK / 2, mid, CHUNK / 2), Math.hypot(CHUNK / 2 * 1.42, (hi - lo + skirt) / 2) + 2);
  return g;
}

// ------------------------------------------------------------------ trees
function merge(parts: { pos: number[]; nor: number[]; part: number[]; ao: number[]; idx: number[] }[]) {
  const pos: number[] = [], nor: number[] = [], part: number[] = [], ao: number[] = [], idx: number[] = [];
  for (const p of parts) {
    const base = pos.length / 3;
    pos.push(...p.pos); nor.push(...p.nor); part.push(...p.part); ao.push(...p.ao);
    for (const i of p.idx) idx.push(i + base);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute('aAO', new THREE.Float32BufferAttribute(ao, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

function fromGeo(geo: THREE.BufferGeometry, part: number, aoFn: (x: number, y: number, z: number) => number, xf?: (v: THREE.Vector3, n: THREE.Vector3) => void) {
  const g = geo.index ? geo : geo;
  const p = g.attributes.position, nn = g.attributes.normal;
  const pos: number[] = [], nor: number[] = [], ao: number[] = [], pt: number[] = [];
  const v = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); n.fromBufferAttribute(nn, i);
    xf?.(v, n);
    pos.push(v.x, v.y, v.z); nor.push(n.x, n.y, n.z); ao.push(aoFn(v.x, v.y, v.z)); pt.push(part);
  }
  const idx = g.index ? Array.from(g.index.array as ArrayLike<number>) : Array.from({ length: p.count }, (_, i) => i);
  return { pos, nor, part: pt, ao, idx };
}

export function makeBroadleafGeometry() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.014, 0.03, 0.42, 7, 3);
  trunk.translate(0, 0.21, 0);
  parts.push(fromGeo(trunk, 0, () => 1));
  const lobes: [number, number, number, number][] = [
    [0, 0.66, 0, 0.3], [0.17, 0.58, 0.05, 0.2], [-0.16, 0.6, -0.07, 0.21], [0.03, 0.8, 0.12, 0.2], [-0.05, 0.84, -0.1, 0.19], [0.08, 0.5, -0.16, 0.17], [-0.12, 0.52, 0.15, 0.17],
  ];
  const r = mulberry32(5);
  lobes.forEach(([x, y, z, rad], k) => {
    const ico = new THREE.IcosahedronGeometry(1, 3);
    parts.push(fromGeo(ico, 1, (vx, vy, vz) => Math.min(1, 0.32 + 0.68 * Math.max(0, (y + vy * rad - 0.38) / 0.55)) * (0.75 + 0.25 * Math.min(1, Math.hypot(x + vx * rad, z + vz * rad) / 0.3)), (v, n) => {
      const lump = 1 + 0.2 * Math.sin(v.x * 9 + k) * Math.sin(v.y * 8 + k * 2) * Math.sin(v.z * 7 + k * 3) + (r() - 0.5) * 0.05;
      v.multiplyScalar(rad * lump).add(new THREE.Vector3(x, y, z));
      n.normalize();
    }));
  });
  return merge(parts);
}

export function makeConiferGeometry() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.01, 0.022, 0.3, 6, 1);
  trunk.translate(0, 0.15, 0);
  parts.push(fromGeo(trunk, 0, () => 1));
  const tiers: [number, number, number][] = [[0.18, 0.34, 0.27], [0.34, 0.3, 0.22], [0.5, 0.26, 0.18], [0.66, 0.22, 0.13], [0.8, 0.2, 0.08]];
  tiers.forEach(([y, h, rad], k) => {
    const cone = new THREE.ConeGeometry(rad, h, 10, 2, true);
    parts.push(fromGeo(cone, 1, (_x, vy) => 0.3 + 0.7 * Math.min(1, (vy + h / 2) / h) * (0.6 + 0.4 * (y / 0.8)), (v) => {
      const j = 1 + 0.12 * Math.sin(Math.atan2(v.z, v.x) * 7 + k * 1.7);
      v.x *= j; v.z *= j; v.y += y + h * 0.2;
    }));
  });
  return merge(parts);
}

export interface TreeInstances {
  broadleaf: Float32Array; // 16 floats matrix + 3 tint per instance packed separately
  conifer: Float32Array;
  shrub: Float32Array;
  tints: { broadleaf: Float32Array; conifer: Float32Array; shrub: Float32Array };
  counts: { broadleaf: number; conifer: number; shrub: number };
}

export function generateTrees(cx: number, cz: number, candidates: number): TreeInstances | null {
  if (candidates <= 0) return null;
  const rand = mulberry32(Math.imul(wrapCell(cx) + 1, 73856093) ^ Math.imul(wrapCell(cz) + 1, 19349663));
  const x0 = cx * CHUNK, z0 = cz * CHUNK;
  const acc = { broadleaf: [] as number[], conifer: [] as number[], shrub: [] as number[] };
  const tints = { broadleaf: [] as number[], conifer: [] as number[], shrub: [] as number[] };
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const place = (kind: 'broadleaf' | 'conifer' | 'shrub', x: number, y: number, z: number, hgt: number, wide: number) => {
    q.setFromAxisAngle(up, rand() * Math.PI * 2);
    s.set(wide, hgt, wide); p.set(x - 0, y - 0.25, z);
    m.compose(p, q, s);
    acc[kind].push(...m.elements);
    tints[kind].push(0.85 + rand() * 0.35, 0, rand());
  };
  for (let k = 0; k < candidates; k++) {
    const lx = rand() * CHUNK, lz = rand() * CHUNK, pick = rand(), size = rand(), chance = rand();
    const x = x0 + lx, z = z0 + lz;
    const suit = treeSuitability(x, z);
    if (chance > suit * 0.9 + 0.025) continue;
    if (lakeSdf(x, z) > -22) continue;
    const h = terrainHeight(x, z);
    if (h < 1.9) continue;
    const slope = Math.abs(terrainHeight(x + 2, z) - h) + Math.abs(terrainHeight(x, z + 2) - h);
    if (slope > 2.4) continue;
    if (pick < 0.22 && h > 5) place('conifer', lx, h, lz, 11 + size * 9, 6 + size * 3.2);
    else place('broadleaf', lx, h, lz, 8 + size * 9, 7.5 + size * 5);
  }
  for (let k = 0; k < candidates * 0.7; k++) {
    const lx = rand() * CHUNK, lz = rand() * CHUNK, size = rand(), chance = rand();
    const x = x0 + lx, z = z0 + lz;
    if (chance > 0.14 + treeSuitability(x, z) * 0.3) continue;
    const sd = lakeSdf(x, z);
    if (sd > -4) continue;
    const h = terrainHeight(x, z);
    if (h < 1.3) continue;
    place('shrub', lx, h, lz, 0.9 + size * 1.5, 1.6 + size * 2);
  }
  const total = acc.broadleaf.length + acc.conifer.length + acc.shrub.length;
  if (!total) return null;
  return {
    broadleaf: new Float32Array(acc.broadleaf), conifer: new Float32Array(acc.conifer), shrub: new Float32Array(acc.shrub),
    tints: { broadleaf: new Float32Array(tints.broadleaf), conifer: new Float32Array(tints.conifer), shrub: new Float32Array(tints.shrub) },
    counts: { broadleaf: acc.broadleaf.length / 16, conifer: acc.conifer.length / 16, shrub: acc.shrub.length / 16 },
  };
}

// ------------------------------------------------------------------ grass
export const GRASS_PATCH = 32;

export function makeTuftGeometry(): THREE.InstancedBufferGeometry {
  const r = mulberry32(99);
  const pos: number[] = [], idx: number[] = [];
  const blades = 6, rows = 4;
  for (let b = 0; b < blades; b++) {
    const ox = (r() - 0.5) * 0.2, oz = (r() - 0.5) * 0.2;
    const lean = r() * Math.PI * 2, bendAmt = 0.15 + r() * 0.3, hscale = 0.7 + r() * 0.55, w = 0.026 + r() * 0.014;
    const base = pos.length / 3;
    const rot = r() * Math.PI;
    for (let k = 0; k <= rows; k++) {
      const t = k / rows;
      const half = w * (1 - Math.pow(t, 1.6)) * (k === rows ? 0.0 : 1);
      const lx = Math.cos(rot) * half, lz = Math.sin(rot) * half;
      const bx = Math.cos(lean) * bendAmt * t * t * hscale, bz = Math.sin(lean) * bendAmt * t * t * hscale;
      pos.push(ox + bx - lx, t * hscale, oz + bz - lz, ox + bx + lx, t * hscale, oz + bz + lz);
    }
    for (let k = 0; k < rows; k++) {
      const a = base + k * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

export function generateGrassPatch(px: number, pz: number, density: number): { offset: Float32Array; rand: Float32Array; count: number } | null {
  const rnd = mulberry32(Math.imul(px + 7919, 2654435761) ^ Math.imul(wrapCell(Math.floor((pz * GRASS_PATCH) / CHUNK)) * 97 + pz + 104729, 40503));
  const n = Math.floor(GRASS_PATCH * GRASS_PATCH * density);
  const off = new Float32Array(n * 3), rr = new Float32Array(n * 4);
  const x0 = px * GRASS_PATCH, z0 = pz * GRASS_PATCH;
  let c = 0;
  for (let i = 0; i < n; i++) {
    const lx = rnd() * GRASS_PATCH, lz = rnd() * GRASS_PATCH;
    const a = rnd(), b = rnd(), d = rnd(), e = rnd();
    const x = x0 + lx, z = z0 + lz;
    const h = terrainHeight(x, z);
    if (h < 1.25) continue;
    const slope = Math.abs(terrainHeight(x + 1.5, z) - h) + Math.abs(terrainHeight(x, z + 1.5) - h);
    if (slope > 1.7) continue;
    off[c * 3] = lx; off[c * 3 + 1] = h - 0.03; off[c * 3 + 2] = lz;
    rr[c * 4] = a; rr[c * 4 + 1] = b; rr[c * 4 + 2] = d; rr[c * 4 + 3] = e;
    c++;
  }
  if (!c) return null;
  return { offset: off.slice(0, c * 3), rand: rr.slice(0, c * 4), count: c };
}

// ------------------------------------------------------------------ distant hills (polar mesh around the camera)
export function buildHillsGeometry(camX: number, camZ: number, inner: number): THREE.BufferGeometry {
  const A = 180, Rn = 34, outer = 16000;
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const h = (x: number, z: number) => terrainHeight(x, z);
  for (let r = 0; r <= Rn; r++) {
    const t = r / Rn;
    const rad = inner * 0.9 + (outer - inner * 0.9) * t * t;
    for (let a = 0; a <= A; a++) {
      const ang = (a / A) * Math.PI * 2;
      const x = Math.sin(ang) * rad, z = -Math.cos(ang) * rad;
      pos.push(x, h(camX + x, camZ + z) - 2, z);
      nor.push(0, 1, 0);
    }
  }
  const W = A + 1;
  for (let r = 0; r < Rn; r++) for (let a = 0; a < A; a++) {
    const i = r * W + a;
    idx.push(i, i + 1, i + W, i + 1, i + W + 1, i + W);
  }
  // normals from the mesh itself
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), outer * 1.2);
  return g;
}

export { hash2 };
