import { GLSL_ATMOSPHERE } from './atmosphere';
import { EQ_TO_GALACTIC } from '@terrain/shared';

export const CLOUD_H = 2200;

/** Uniforms shared by reference between every material. */
export const COMMON_UNIFORMS = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir; uniform vec3 uMoonDir;
uniform vec3 uSunColor; uniform vec3 uMoonColor;
uniform vec3 uAmbSky; uniform vec3 uAmbGround;
uniform vec3 uFogColor; uniform vec3 uFogSun; uniform float uFogDensity;
uniform float uClipY;
uniform vec2 uWind;
uniform vec3 uDrone; uniform float uDroneStrength;
uniform float uCloudCover; uniform vec2 uCloudOffset; uniform vec2 uCamXZ;
`;

export const GLSL_NOISE = /* glsl */ `
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*f*(f*(f*6.0-15.0)+10.0);
  float a = hash12(i), b = hash12(i+vec2(1.0,0.0)), c = hash12(i+vec2(0.0,1.0)), d = hash12(i+vec2(1.0,1.0));
  return mix(mix(a,b,u.x), mix(c,d,u.x), u.y); }
float fbm3(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<3;i++){ s+=a*vnoise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return s; }
float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return s; }
`;

export const GLSL_CLOUDS = /* glsl */ `
const float CLOUD_H = ${CLOUD_H.toFixed(1)};
float cloudField(vec2 p){
  vec2 q = p * 0.00042 + uCloudOffset;
  float v = fbm(q) * 0.8 + fbm3(q * 3.1 + 11.0) * 0.2;
  float th = mix(0.70, 0.40, uCloudCover);
  return smoothstep(th, th + 0.15, v);
}
vec2 cloudPoint(vec3 dir){ float t = CLOUD_H / max(dir.y, 0.02); return dir.xz * t + uCamXZ * 0.04; }
`;

export const GLSL_FOG = /* glsl */ `
vec3 applyFog(vec3 col, float dist, vec3 viewDir){
  float f = 1.0 - exp(-pow(dist * uFogDensity, 1.35));
  float sunAmt = pow(clamp(dot(viewDir, uSunDir), 0.0, 1.0), 6.0);
  vec3 fc = mix(uFogColor, uFogSun, sunAmt);
  return mix(col, fc, clamp(f, 0.0, 1.0));
}
`;

export const GLSL_GROUND = /* glsl */ `
vec3 grassTone(vec2 p){
  float big = fbm(p * 0.0045);
  float patch2 = fbm3(p * 0.03 + 4.0);
  vec3 lush = vec3(0.046, 0.098, 0.020), dry = vec3(0.125, 0.122, 0.044);
  return mix(lush, dry, smoothstep(0.40, 0.70, big * 0.7 + patch2 * 0.3));
}
vec3 groundAlbedo(vec2 p, float forest, float h){
  vec3 a = grassTone(p);
  a = mix(a, vec3(0.020, 0.043, 0.017), forest * 0.85);
  float shore = smoothstep(1.7, 0.3, h);
  float n = fbm3(p * 0.05);
  vec3 bank = mix(vec3(0.070, 0.060, 0.040), vec3(0.30, 0.26, 0.19), smoothstep(0.35, 0.75, n));
  a = mix(a, bank, shore);
  a *= mix(1.0, 0.6, smoothstep(0.6, 0.0, h));
  return a;
}
float cloudShadow(vec3 wp){
  if (uSunDir.y < 0.02) return 1.0;
  vec2 p = wp.xz + uSunDir.xz / uSunDir.y * (CLOUD_H - wp.y) - uCamXZ * 0.96;
  return 1.0 - 0.62 * cloudField(p);
}
`;

// ---------------------------------------------------------------------------------------------- SKY
export const skyVertex = /* glsl */ `
varying vec3 vDir;
void main(){
  vDir = position;
  vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
  gl_Position = p.xyww; // always at the far plane
}`;

export const skyFragment = (skySteps: number, lightSteps: number) => /* glsl */ `
#define SKY_STEPS ${skySteps}
#define SKY_LIGHT_STEPS ${lightSteps}
precision highp float;
varying vec3 vDir;
${COMMON_UNIFORMS}
uniform float uNight; uniform vec3 uNightSky; uniform vec3 uMoonGlow;
uniform float uSunDisc; uniform vec3 uSunDiscColor;
uniform float uMoonRadius; uniform float uMoonBright; uniform vec3 uPole;
uniform mat3 uWorld2Eq;
uniform float uMilky;
${GLSL_NOISE}
${GLSL_ATMOSPHERE}
${GLSL_CLOUDS}
const mat3 EQ2GAL = mat3(${[0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => EQ_TO_GALACTIC[i]!.toFixed(10)).join(', ')});

vec3 moonDisc(vec3 dir, out float alpha){
  alpha = 0.0;
  vec3 m = uMoonDir;
  float cosA = dot(dir, m);
  if (cosA < 0.9) return vec3(0.0);
  vec3 toPix = dir - m * cosA;
  float rr = length(toPix) / uMoonRadius;
  if (rr > 1.02) return vec3(0.0);
  vec3 up = normalize(uPole - m * dot(uPole, m));
  vec3 right = cross(m, up);
  vec2 uv = vec2(dot(toPix, right), dot(toPix, up)) / uMoonRadius;
  float r2 = dot(uv, uv);
  float w = sqrt(max(1.0 - r2, 0.0));
  vec3 n = uv.x * right + uv.y * up - w * m;
  float ndl = dot(n, uSunDir);
  float lit = smoothstep(-0.015, 0.10, ndl);
  float mare = smoothstep(0.38, 0.62, fbm(uv * 1.7 + vec2(3.1, 7.7)));
  float crater = vnoise(uv * 18.0) * 0.5 + vnoise(uv * 40.0) * 0.25;
  vec3 albedo = mix(vec3(0.93, 0.91, 0.86), vec3(0.50, 0.50, 0.50), mare * 0.85) * (0.86 + 0.20 * crater);
  albedo *= 1.0 - 0.28 * r2 * r2;           // limb darkening
  vec3 earthshine = vec3(0.45, 0.55, 0.75) * 0.018;
  alpha = smoothstep(1.02, 0.97, sqrt(r2));
  return albedo * (lit + earthshine * (1.0 - lit)) * uMoonBright;
}

void main(){
  vec3 dir = normalize(vDir);
  vec3 d = normalize(vec3(dir.x, max(dir.y, 0.004), dir.z));
  vec3 col = skyRadiance(d, uSunDir);
  float horizon = pow(1.0 - clamp(dir.y, 0.0, 1.0), 4.0);
  col += uNightSky * (0.55 + 1.0 * horizon) * uNight;
  float mu = max(dot(dir, uMoonDir), 0.0);
  col += uMoonGlow * (pow(mu, 28.0) * 0.9 + pow(mu, 4.0) * 0.05);

  // Milky Way: galactic latitude concentration, mottled with dust lanes
  if (uMilky > 0.001) {
    vec3 g = EQ2GAL * (uWorld2Eq * dir);
    float b = asin(clamp(g.z, -1.0, 1.0));
    float l = atan(g.y, g.x);
    float band = exp(-pow(b / 0.16, 2.0));
    float core = 1.0 + 1.6 * exp(-pow(l / 0.85, 2.0));
    float mott = 0.6 + 0.8 * fbm(vec2(l * 3.0, b * 9.0));
    float dust = smoothstep(0.38, 0.62, fbm(vec2(l * 5.0 + 3.0, b * 18.0))) * exp(-pow(b / 0.08, 2.0));
    vec3 mw = vec3(0.60, 0.64, 0.78) * band * core * mott * (1.0 - 0.7 * dust) * 0.011;
    col += mw * uMilky * smoothstep(-0.02, 0.12, dir.y);
  }

  float ma;
  vec3 moon = moonDisc(dir, ma);
  col = mix(col, moon, ma * step(0.0, uMoonDir.y + 0.02));

  float sd = dot(dir, uSunDir);
  float disc = smoothstep(cos(0.0092), cos(0.0074), sd);
  col += uSunDiscColor * disc * uSunDisc;

  // clouds
  if (dir.y > 0.0) {
    vec2 cp = cloudPoint(dir);
    float c = cloudField(cp);
    float hf = smoothstep(0.0, 0.16, dir.y);
    float dl = cloudField(cp + uSunDir.xz / max(uSunDir.y, 0.15) * 260.0);
    float sunSide = pow(max(dot(dir, uSunDir), 0.0), 6.0);
    float lit = exp(-dl * 1.3) * (0.55 + 0.45 * (1.0 - c * 0.6));
    float up = clamp(uSunDir.y, 0.0, 1.0);
    vec3 sunLight = uSunColor * (0.40 + 0.60 * lit) * (0.55 + 0.45 * up);
    vec3 moonLight = uMoonColor * 1.2 * (0.55 + 0.45 * lit);
    vec3 amb = uAmbSky * 1.3;
    vec3 cloudCol = vec3(0.92, 0.93, 0.95) * (sunLight + moonLight + amb) * (1.0 - 0.28 * c);
    cloudCol += uSunColor * sunSide * (1.0 - c) * 0.35;           // silver lining
    // duotone: warm soft dark gray in shadow -> soft yellow-white in light, blended over the physical lighting
    float cl = dot(cloudCol, vec3(0.299, 0.587, 0.114));
    float dt = smoothstep(0.02, 0.85, cl + 0.12 * lit);
    vec3 duo = mix(vec3(0.20, 0.195, 0.165), vec3(1.0, 0.94, 0.74), dt) * (0.35 + 0.9 * cl);
    cloudCol = mix(cloudCol, duo, 0.78);
    cloudCol = mix(col, cloudCol, 0.92);
    col = mix(col, cloudCol, c * hf);
  }
  col = mix(col, uFogColor, smoothstep(0.0, -0.05, dir.y) * 0.85);
  gl_FragColor = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------------------------------------- STARS
export const starVertex = /* glsl */ `
attribute vec3 aDir; attribute float aMag; attribute vec3 aColor;
uniform mat3 uEq2World; uniform float uStarVis; uniform float uPixelRatio; uniform float uStarGain;
${COMMON_UNIFORMS}
${GLSL_NOISE}
${GLSL_CLOUDS}
varying vec3 vCol;
void main(){
  vec3 dir = normalize(uEq2World * aDir);
  float fade = smoothstep(-0.01, 0.05, dir.y);
  float airmass = 1.0 / (max(dir.y, 0.0) + 0.14);
  float ext = exp(-0.20 * (airmass - 1.0));
  float flux = pow(10.0, -0.4 * (aMag - 2.0));
  float cl = 0.0;
  if (dir.y > 0.0) cl = cloudField(cloudPoint(dir)) * smoothstep(0.0, 0.16, dir.y);
  float tw = 1.0 + 0.10 * sin(uTime * (2.5 + 5.0 * fract(aMag * 91.7)) + aMag * 40.0) * (1.0 - dir.y);
  float intensity = min(pow(flux, 0.62), 4.0) * ext * fade * uStarVis * tw * (1.0 - cl * 0.98);
  vCol = aColor * intensity * uStarGain;
  gl_PointSize = clamp(1.0 + 1.5 * sqrt(flux), 1.0, 3.8) * uPixelRatio;
  vec4 p = projectionMatrix * viewMatrix * vec4(cameraPosition + dir * 9000.0, 1.0);
  gl_Position = p;
}`;
export const starFragment = /* glsl */ `
precision highp float;
varying vec3 vCol;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = dot(c, c) * 4.0;
  float a = exp(-d * 1.7);
  gl_FragColor = vec4(vCol * a, 1.0);
}`;

// ---------------------------------------------------------------------------------------------- TERRAIN
export const terrainVertex = /* glsl */ `
attribute float aForest;
varying vec3 vWorld; varying vec3 vN; varying float vForest;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz; vN = normal; vForest = aForest;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const terrainFragment = (cloudShadows: boolean) => /* glsl */ `
precision highp float;
varying vec3 vWorld; varying vec3 vN; varying float vForest;
${COMMON_UNIFORMS}
${GLSL_NOISE}
${GLSL_CLOUDS}
${GLSL_GROUND}
${GLSL_FOG}
void main(){
  if (vWorld.y < uClipY) discard;
  vec3 toFrag = vWorld - cameraPosition;
  float dist = length(toFrag);
  vec3 V = toFrag / dist;
  vec3 N = normalize(vN);
  float micro = 1.0 - smoothstep(60.0, 320.0, dist);
  vec2 q = vWorld.xz * 0.9;
  vec2 g = vec2(vnoise(q + 1.7) - vnoise(q - 1.7), vnoise(q + vec2(5.0, 1.0)) - vnoise(q - vec2(5.0, 1.0)));
  N = normalize(N + vec3(g.x, 0.0, g.y) * 0.22 * micro);
  vec3 albedo = groundAlbedo(vWorld.xz, vForest, vWorld.y);
  albedo *= 0.92 + 0.16 * vnoise(vWorld.xz * 2.6) * (0.4 + 0.6 * micro) + 0.06 * (vnoise(vWorld.xz * 11.0) - 0.5) * micro;
  float gust = fbm3(vWorld.xz * 0.032 - uWind * uTime * 0.11);
  albedo *= 1.0 + (gust - 0.5) * 0.42 * (1.0 - smoothstep(40.0, 900.0, dist)) * step(0.0, vWorld.y);
  float sunVis = ${cloudShadows ? 'cloudShadow(vWorld)' : '1.0'};
  vec3 light = uSunColor * max(dot(N, uSunDir), 0.0) * sunVis
             + uMoonColor * max(dot(N, uMoonDir), 0.0)
             + mix(uAmbGround, uAmbSky, N.y * 0.5 + 0.5);
  vec3 col = albedo * light;
  col = applyFog(col, dist, V);
  gl_FragColor = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------------------------------------- GRASS
export const grassVertex = /* glsl */ `
attribute vec3 aOffset; attribute vec4 aParams;
uniform float uGrassRadius;
${COMMON_UNIFORMS}
${GLSL_NOISE}
varying float vH; varying vec3 vFace; varying vec3 vWorld; varying float vRand; varying float vGust; varying float vBlade;
void main(){
  float h = position.y;
  vec2 dxz = aOffset.xz - cameraPosition.xz;
  float dist = length(dxz);
  float keepP = 1.0 / (1.0 + max(dist - 14.0, 0.0) * 0.05);
  float rnd = fract(aParams.w * 7.31);
  float keep = step(rnd, keepP);
  float widen = 1.0 / pow(keepP, 0.55);
  float fadeH = 1.0 - smoothstep(uGrassRadius * 0.72, uGrassRadius, dist);
  float height = aParams.y * fadeH * keep;
  float width = aParams.z * widen;
  vec3 local = vec3(position.x * width, h * height, 0.0);
  float yaw = aParams.x;
  float cy = cos(yaw), sy = sin(yaw);
  local.xz = vec2(local.x * cy - local.z * sy, local.x * sy + local.z * cy);
  vFace = vec3(-sy, 0.0, cy);

  vec2 wd = normalize(uWind + vec2(0.0001, 0.0));
  float wspeed = length(uWind);
  float gust = fbm3(aOffset.xz * 0.045 - uWind * uTime * 0.14);
  float flutter = sin(uTime * 2.1 + aParams.w * 6.2831 + aOffset.x * 0.35) * 0.5 + 0.5;
  float bend = (0.10 + 0.55 * gust * (0.5 + 0.12 * wspeed) + 0.10 * flutter) * h * h * aParams.y;
  vec2 disp = wd * bend;
  // drone downdraft: blades lean away from the point below the drone with a little swirl
  vec2 away = aOffset.xz - uDrone.xz;
  float d2 = dot(away, away);
  float push = uDroneStrength * exp(-d2 / 1800.0) * h * h * aParams.y * 0.8;
  float ang = 0.9 * sin(uTime * 1.7 + aParams.w * 20.0);
  vec2 nd = normalize(away + vec2(0.0001));
  nd = vec2(nd.x * cos(ang) - nd.y * sin(ang), nd.x * sin(ang) + nd.y * cos(ang));
  disp += nd * push;
  local.xz += disp;
  local.y -= dot(disp, disp) * 0.25 * h;
  vec3 wp = aOffset + local;
  vWorld = wp; vH = h; vRand = aParams.w; vGust = gust; vBlade = height;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;

export const grassFragment = (cloudShadows: boolean) => /* glsl */ `
precision highp float;
varying float vH; varying vec3 vFace; varying vec3 vWorld; varying float vRand; varying float vGust; varying float vBlade;
${COMMON_UNIFORMS}
${GLSL_NOISE}
${GLSL_CLOUDS}
${GLSL_GROUND}
${GLSL_FOG}
void main(){
  if (vBlade < 0.02) discard;
  vec3 toFrag = vWorld - cameraPosition;
  float dist = length(toFrag);
  vec3 V = toFrag / dist;
  vec3 tone = grassTone(vWorld.xz);
  float v = fract(vRand * 13.7);
  tone *= 0.8 + 0.45 * v;
  tone = mix(tone, tone * vec3(1.25, 1.05, 0.55), smoothstep(0.82, 1.0, fract(vRand * 5.3)) * 0.8);
  vec3 root = tone * 0.42;
  vec3 tip = tone * 1.55 + vec3(0.012, 0.020, 0.0);
  vec3 albedo = mix(root, tip, pow(vH, 1.25));
  vec3 faceN = gl_FrontFacing ? vFace : -vFace;
  vec3 N = normalize(vec3(0.0, 1.0, 0.0) * 0.8 + faceN * 0.45);
  float sunVis = ${cloudShadows ? 'cloudShadow(vWorld)' : '1.0'};
  float ndl = max(dot(N, uSunDir), 0.0);
  float trans = pow(clamp(dot(V, -uSunDir), 0.0, 1.0), 3.0) * vH * 0.9;
  vec3 light = uSunColor * (ndl * 0.85 + trans) * sunVis
             + uMoonColor * max(dot(N, uMoonDir), 0.0)
             + mix(uAmbGround, uAmbSky, 0.65) * (0.35 + 0.65 * vH);
  vec3 col = albedo * light;
  col *= 1.0 + (vGust - 0.5) * 0.34;
  col = applyFog(col, dist, V);
  gl_FragColor = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------------------------------------- TREES
export const treeVertex = /* glsl */ `
attribute vec3 aOffset; attribute vec4 aParams; attribute float aLeaf; attribute vec3 color;
${COMMON_UNIFORMS}
${GLSL_NOISE}
varying vec3 vWorld; varying vec3 vN; varying vec3 vCol; varying float vLeaf; varying float vH; varying float vRand; varying vec3 vLocal;
void main(){
  vec3 p = position;
  float n = vnoise(p.xz * 3.1 + p.y * 2.3 + aParams.w * 40.0) - 0.5;
  p += normal * n * 0.5 * aLeaf;
  float height = aParams.y, width = aParams.z;
  vec3 local = vec3(p.x * width, p.y * height, p.z * width);
  float cy = cos(aParams.x), sy = sin(aParams.x);
  local.xz = vec2(local.x * cy - local.z * sy, local.x * sy + local.z * cy);
  float sway = (sin(uTime * 1.2 + aParams.w * 30.0 + aOffset.x * 0.05) * 0.5 + fbm3(aOffset.xz * 0.02 - uWind * uTime * 0.1)) * 0.012 * length(uWind + 1.0);
  vec2 wd = normalize(uWind + vec2(0.0001));
  local.xz += wd * sway * local.y * local.y * 0.25;
  vec4 wp = vec4(aOffset + local, 1.0);
  vWorld = wp.xyz;
  vec3 nn = normal; nn.xz = vec2(nn.x * cy - nn.z * sy, nn.x * sy + nn.z * cy);
  vN = nn; vCol = color; vLeaf = aLeaf; vH = clamp(p.y, 0.0, 1.5); vRand = aParams.w; vLocal = p;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
export const treeFragment = /* glsl */ `
precision highp float;
varying vec3 vWorld; varying vec3 vN; varying vec3 vCol; varying float vLeaf; varying float vH; varying float vRand; varying vec3 vLocal;
${COMMON_UNIFORMS}
${GLSL_NOISE}
${GLSL_FOG}
void main(){
  if (vWorld.y < uClipY) discard;
  vec3 toFrag = vWorld - cameraPosition;
  float dist = length(toFrag);
  vec3 V = toFrag / dist;
  float speck = vnoise(vLocal.xz * 7.0 + vLocal.y * 5.0 + vRand * 30.0);
  float tintV = fract(vRand * 9.17);
  vec3 leaf = mix(vec3(0.030, 0.075, 0.020), vec3(0.075, 0.115, 0.028), speck);
  leaf = mix(leaf, leaf * vec3(1.5, 1.2, 0.5), smoothstep(0.7, 1.0, tintV) * 0.7);
  vec3 albedo = mix(vCol, leaf, vLeaf);
  vec3 N = normalize(vN);
  float ao = mix(0.35, 1.0, smoothstep(0.0, 1.1, vH)) * (0.65 + 0.35 * speck);
  float trans = pow(clamp(dot(V, -uSunDir), 0.0, 1.0), 2.0) * vLeaf * 0.6;
  vec3 light = uSunColor * (max(dot(N, uSunDir), 0.0) * 0.9 + trans * vec3(1.0, 1.1, 0.5)) * ao
             + uMoonColor * max(dot(N, uMoonDir), 0.0)
             + mix(uAmbGround, uAmbSky, N.y * 0.5 + 0.5) * ao;
  vec3 col = applyFog(albedo * light, dist, V);
  gl_FragColor = vec4(col, 1.0);
}`;

export const treeShadowVertex = /* glsl */ `
attribute vec3 aOffset; attribute vec4 aParams;
uniform float uShadowLen;
${COMMON_UNIFORMS}
varying vec2 vUv;
void main(){
  vUv = position.xz * 2.0;
  float h = aParams.y, w = aParams.z;
  vec2 dir = normalize(-uSunDir.xz + vec2(0.0001));
  float len = clamp(h * 0.9 * uShadowLen, 0.0, h * 4.5);
  vec2 c = aOffset.xz + dir * len * 0.55;
  vec2 along = dir, across = vec2(-dir.y, dir.x);
  vec2 xz = c + across * position.x * w * 5.2 + along * position.z * (len + w * 2.6) * 1.1;
  gl_Position = projectionMatrix * viewMatrix * vec4(xz.x, aOffset.y + 0.18, xz.y, 1.0);
}`;
export const treeShadowFragment = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uShadowStrength;
void main(){
  float a = smoothstep(1.0, 0.25, dot(vUv, vUv)) * uShadowStrength;
  if (a < 0.01) discard;
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
}`;

// ---------------------------------------------------------------------------------------------- COMPOSITE (water + tone mapping)
export const fullscreenVertex = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export const compositeFragment = (reflMode: 'rt' | 'none') => /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene; uniform sampler2D tDepth; uniform sampler2D tRefl;
uniform mat4 uInvProj; uniform mat4 uCamWorld;
uniform vec2 uRes; uniform float uGrain; uniform float uExposure; uniform float uVignette;
uniform float uWaterHeight;
uniform vec3 uSunSpec; uniform vec3 uMoonSpec; uniform vec3 uSkyZenith; uniform vec3 uSkyHorizon;
${COMMON_UNIFORMS}
${GLSL_NOISE}
${GLSL_FOG}

vec2 waveGrad(vec2 p, float dist){
  float t = uTime;
  vec2 g = vec2(0.0);
  float wsp = 0.6 + 0.12 * length(uWind);
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float a = 0.7 + fi * 1.13 + 0.3 * sin(fi * 3.1);
    vec2 d = vec2(cos(a), sin(a));
    float f = 0.16 * pow(1.7, fi);
    float amp = 0.011 / pow(1.55, fi) * wsp;
    float ph = dot(d, p) * f + t * (0.5 + 0.18 * fi) * 1.1;
    g += d * cos(ph) * amp * f * 6.0;
  }
  vec2 q = p * 0.35 + vec2(t * 0.05, -t * 0.03);
  g += vec2(vnoise(q + 0.3) - vnoise(q - 0.3), vnoise(q + vec2(4.2, 1.1)) - vnoise(q - vec2(4.2, 1.1))) * 0.20;
  g *= 1.0 / (1.0 + dist * 0.0032);
  return g;
}

vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

void main(){
  vec3 sceneCol = texture2D(tScene, vUv).rgb;
  float depth = texture2D(tDepth, vUv).x;
  vec4 far4 = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 vdir = normalize(far4.xyz / far4.w);
  vec3 rd = normalize((uCamWorld * vec4(vdir, 0.0)).xyz);
  vec3 camPos = (uCamWorld * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float sceneDist = 1e9;
  if (depth < 1.0) {
    vec4 vp = uInvProj * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    sceneDist = length(vp.xyz / vp.w);
  }
  vec3 col = sceneCol;
  float h0 = camPos.y - uWaterHeight;
  if (rd.y < -0.0002 && h0 > 0.0) {
    float tW = h0 / -rd.y;
    float limit = min(sceneDist, 7000.0);
    if (tW < limit) {
      vec3 wp = camPos + rd * tW;
      float thick = (sceneDist >= 1e8) ? 60.0 : max(sceneDist - tW, 0.0);
      vec2 g = waveGrad(wp.xz, tW);
      vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
      vec3 R = reflect(rd, n);
      R.y = abs(R.y);
      float cosT = clamp(dot(-rd, n), 0.0, 1.0);
      float F = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
      ${reflMode === 'rt'
        ? `vec2 ruv = vUv + vec2(g.x, -g.y) * 0.05 / (1.0 + tW * 0.004);
      ruv = clamp(ruv, vec2(0.002), vec2(0.998));
      vec3 refl = texture2D(tRefl, ruv).rgb;`
        : `vec3 refl = mix(uSkyHorizon, uSkyZenith, smoothstep(0.0, 0.6, R.y));`}
      vec3 absorb = exp(-thick * vec3(0.42, 0.115, 0.075));
      vec3 deepCol = vec3(0.012, 0.045, 0.050) * (0.03 + 1.3 * dot(uAmbSky, vec3(0.33)));
      vec3 bed = (sceneDist >= 1e8) ? deepCol : sceneCol;
      vec3 under = bed * absorb + deepCol * (1.0 - absorb);
      float sunSpec = pow(max(dot(R, uSunDir), 0.0), 900.0) * 4.0 + pow(max(dot(R, uSunDir), 0.0), 60.0) * 0.05;
      float moonSpec = pow(max(dot(R, uMoonDir), 0.0), 700.0) * 2.0;
      vec3 water = mix(under, refl, F) + uSunSpec * sunSpec * F * 25.0 + uMoonSpec * moonSpec * F * 6.0;
      float foam = smoothstep(0.45, 0.0, thick) * (0.5 + 0.5 * vnoise(wp.xz * 1.8 + uTime * 0.4)) * 0.22;
      water += foam * (uSunColor * 0.08 + uAmbSky * 0.6);
      water = applyFog(water, tW, rd);
      float edge = smoothstep(0.0, 0.10, thick);
      col = mix(sceneCol, water, edge);
    }
  }
  col *= uExposure;
  vec2 c = vUv - 0.5;
  col *= 1.0 - uVignette * dot(c, c) * 1.1;
  col = aces(col);
  col = pow(col, vec3(1.0 / 2.2));
  col += (hash12(gl_FragCoord.xy + fract(uTime) * 91.0) - 0.5) * (1.0 / 255.0) * (1.0 + uGrain);
  gl_FragColor = vec4(col, 1.0);
}`;
