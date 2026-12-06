/** GLSL shared by every material. Output is display-referred (tone-mapped, gamma-encoded). */

export const COMMON = /* glsl */ `
precision highp float;
uniform vec3 uCamPos;
uniform vec3 uOrigin;
uniform float uTime;
uniform sampler2D uSkyLut;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uMoonDir;
uniform vec3 uMoonColor;
uniform vec3 uAmbientUp;
uniform vec3 uAmbientDown;
uniform float uExposure;
uniform float uNight;
uniform float uHaze;
uniform float uRange;
uniform float uReflect;
uniform vec2 uWind;
uniform float uWindStrength;
uniform float uCoverage;
uniform vec2 uCloudWind;
const float PI = 3.14159265359;

float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3){ p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float vnoise3(vec3 p){
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3. - 2. * f);
  return mix(mix(mix(hash13(i), hash13(i + vec3(1,0,0)), u.x), mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), u.x), u.y),
             mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), u.x), mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), u.x), u.y), u.z);
}
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++){ s += a * vnoise(p); p = p * 2.03 + 17.1; a *= .5; } return s / .96875; }
float fbm3(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 3; i++){ s += a * vnoise(p); p = p * 2.03 + 17.1; a *= .5; } return s / .875; }

vec2 lutUv(vec3 d){
  float az = atan(d.x, -d.z);
  float el = asin(clamp(d.y, -1., 1.));
  return vec2(az / (2. * PI) + .5, .5 + .5 * sign(el) * sqrt(abs(el) / (PI * .5)));
}
vec3 skyLut(vec3 d){ return texture2D(uSkyLut, lutUv(d)).rgb; }

float luma(vec3 c){ return dot(c, vec3(.2126, .7152, .0722)); }

#ifndef VERTEX_STAGE
vec3 finalizeColor(vec3 c){
  c *= uExposure;
  float l = luma(c);
  c = mix(c, vec3(l) * vec3(.62, .8, 1.15), uNight * .6);
  c = clamp((c * (2.51 * c + .03)) / (c * (2.43 * c + .59) + .14), 0., 1.);
  c = pow(c, vec3(1. / 2.2));
  c += (hash12(gl_FragCoord.xy + fract(uTime) * 97.) - .5) / 255.;
  return c;
}
#endif

// Aerial perspective: extinction toward the haze, in-scattering from the sky at the horizon.
vec3 applyFog(vec3 col, float dist, vec3 V){
  float f = 1. - exp(-dist * uHaze);
  f = max(f, smoothstep(.62 * uRange, uRange, dist));
  vec3 fc = skyLut(normalize(vec3(V.x, .05, V.z)));
  return mix(col, fc, clamp(f, 0., 1.));
}

// Grass/ground colour shared by terrain, grass tufts and distant hills so they blend seamlessly.
vec3 grassAlbedo(vec2 ap, float dist){
  float broad = fbm3(ap * .0035);
  mat2 rot = mat2(.8, .6, -.6, .8);
  float mid = vnoise(rot * ap * .045) * .55 + vnoise(rot * rot * ap * .11) * .3 + vnoise(ap * .27) * .15;
  float fine = vnoise(ap * 1.3) * .6 + vnoise(ap * 4.1) * .4;
  vec3 lush = vec3(.048, .09, .022);
  vec3 dry = vec3(.165, .145, .048);
  vec3 deep = vec3(.03, .062, .024);
  vec3 c = mix(lush, dry, smoothstep(.5, .78, broad));
  c = mix(c, deep, smoothstep(.4, .75, mid) * .5);
  float detail = mix(.8 + .4 * fine, 1., smoothstep(30., 180., dist));
  return c * detail;
}

float cloudDensity(vec2 p){
  float c = fbm(p) * .82 + vnoise(p * 4.7 + 11.3) * .18;
  float t = 1. - uCoverage;
  return smoothstep(t, t + .2, c);
}
// Soft shadow of the cloud layer on the ground.
float cloudShadow(vec2 ap){
  if (uSunDir.y < .06) return 1.;
  vec2 p = (ap + uSunDir.xz / uSunDir.y * 1900.) * .00055 + uCloudWind * uTime;
  float c = fbm3(p) * .82 + vnoise(p * 4.7 + 11.3) * .18;
  float t = 1. - uCoverage;
  return 1. - .5 * smoothstep(t, t + .2, c) * smoothstep(.06, .3, uSunDir.y);
}
vec3 lightSurface(vec3 alb, vec3 N, float ao, float shadow){
  float ns = max(dot(N, uSunDir), 0.);
  float nm = max(dot(N, uMoonDir), 0.);
  vec3 amb = mix(uAmbientDown, uAmbientUp, N.y * .5 + .5) * ao;
  return alb * (uSunColor * ns * shadow + uMoonColor * nm + amb);
}
`;

/** Sky dome: LUT scattering + clouds + stars + Milky Way + moon + sun. */
export const SKY_FN = /* glsl */ `
uniform samplerCube uStars;
uniform samplerCube uMilky;
uniform mat3 uStarRot;
uniform float uStarGain;
uniform float uMilkyGain;
uniform sampler2D uMoonTex;
uniform vec3 uMoonRight;
uniform vec3 uMoonUp;
uniform float uMoonRadius;
uniform vec3 uMoonLight;
uniform float uMoonIllum;
uniform vec3 uMoonDisc;
uniform vec3 uSunDisc;
uniform float uSunRadius;

vec4 cloudLayer(vec3 d){
  if (d.y <= .0) return vec4(0.);
  vec2 cam = uOrigin.xz + uCamPos.xz;
  float t = 1900. / max(d.y, .012);
  vec2 p = (cam + d.xz * t) * .00055 + uCloudWind * uTime;
  float dens = cloudDensity(p);
  vec2 sl = normalize(uSunDir.xz + 1e-4) * .011;
  float dens2 = cloudDensity(p + sl);
  float lit = clamp(.62 + (dens - dens2) * 2.4, .12, 1.);
  float silver = pow(1. - dens, 2.2) * smoothstep(.0, .6, dens2 + dens) * 1.1;
  vec3 col = uSunColor * .62 * (lit + silver * lit) * 1.0 + uAmbientUp * 1.05 + uMoonColor * .8;
  float a = dens * smoothstep(.0, .13, d.y);
  // thin high cirrus
  float t2 = 8500. / max(d.y, .03);
  vec2 q = (cam + d.xz * t2) * vec2(.00011, .0003) + uCloudWind * uTime * .5;
  float ci = smoothstep(.52, .95, fbm(q * 3.)) * .32 * smoothstep(.02, .2, d.y);
  vec3 ccol = uSunColor * .5 + uAmbientUp * 1.1 + uMoonColor * .7;
  col = mix(col, ccol, ci / max(a + ci, 1e-3));
  a = clamp(a + ci * (1. - a), 0., 1.);
  return vec4(col, a);
}

vec3 skyRadiance(vec3 d){
  vec3 col = skyLut(d);
  float ext = smoothstep(-.02, .16, d.y);
  vec3 e = uStarRot * d;
  vec3 st = textureCube(uStars, e).rgb; st = st * st * 4.;
  vec3 mw = textureCube(uMilky, e).rgb;
  mw = mw * mw;
  float tw = 1. + .22 * (vnoise3(d * 420. + vec3(uTime * 2.3, uTime * 1.7, 0.)) - .5) * (1.2 - d.y);
  col += (st * uStarGain * tw + mw * uMilkyGain) * ext;

  float md = dot(d, uMoonDir);
  if (md > .95 && uMoonDir.y > -.05) {
    vec3 pr = d - uMoonDir * md;
    vec2 q = vec2(dot(pr, uMoonRight), dot(pr, uMoonUp)) / uMoonRadius;
    float r2 = dot(q, q);
    float nzs = sqrt(max(1. - r2, 0.));
    vec3 n = vec3(q, nzs);
    float nl = max(dot(n, uMoonLight), 0.);
    float lit = nl / (nl + nzs * .6 + .02) * 1.9;
    vec3 alb = texture2D(uMoonTex, vec2(q.x * .5 + .5, .5 - q.y * .5)).rgb;
    float earth = .018 * (1. - uMoonIllum);
    vec3 mc = uMoonDisc * alb * (lit + earth);
    float edge = 1. - smoothstep(.9, 1., r2);
    col = col * (1. - edge) + mc * edge;
    col += uMoonDisc * (.014 * uMoonIllum * smoothstep(.9994, 1., md) + .004 * uMoonIllum * smoothstep(.998, 1., md));
  }
  float sd = dot(d, uSunDir);
  float cr = cos(uSunRadius);
  if (sd > cos(uSunRadius * 4.)) {
    float disc = smoothstep(cr - .00002, cr + .00003, sd);
    col += uSunDisc * (disc + .08 * pow(smoothstep(cos(uSunRadius * 4.), 1., sd), 2.));
  }
  vec4 cl = cloudLayer(d);
  return mix(col, cl.rgb, cl.a);
}
`;
