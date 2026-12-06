import * as THREE from 'three';
import { COMMON, SKY_FN } from './glsl';

export interface SharedUniforms {
  [k: string]: THREE.IUniform;
}

export function makeUniforms(): SharedUniforms {
  const U = (value: any): THREE.IUniform => ({ value });
  return {
    uCamPos: U(new THREE.Vector3()), uOrigin: U(new THREE.Vector3()), uTime: U(0), uSkyLut: U(null),
    uSunDir: U(new THREE.Vector3(0, 1, 0)), uSunColor: U(new THREE.Vector3()), uMoonDir: U(new THREE.Vector3(0, -1, 0)),
    uMoonColor: U(new THREE.Vector3()), uAmbientUp: U(new THREE.Vector3()), uAmbientDown: U(new THREE.Vector3()),
    uExposure: U(1), uNight: U(0), uHaze: U(0.00035), uRange: U(1800), uReflect: U(0),
    uWind: U(new THREE.Vector2(0.8, 0.45)), uWindStrength: U(1), uCoverage: U(0.42), uCloudWind: U(new THREE.Vector2(0.00012, 0.00005)),
    uStars: U(null), uMilky: U(null), uStarRot: U(new THREE.Matrix3()), uStarGain: U(0.05), uMilkyGain: U(0.012),
    uMoonTex: U(null), uMoonRight: U(new THREE.Vector3(1, 0, 0)), uMoonUp: U(new THREE.Vector3(0, 1, 0)), uMoonRadius: U(0.019),
    uMoonLight: U(new THREE.Vector3(0, 0, 1)), uMoonIllum: U(1), uMoonDisc: U(new THREE.Vector3()), uSunDisc: U(new THREE.Vector3()),
    uSunRadius: U(0.0074),
    uRefl: U(null), uReflMatrix: U(new THREE.Matrix4()), uReflOn: U(0),
    uDrone: U(new THREE.Vector2()), uDroneStrength: U(1), uGrassFarV: U(110), uBladeScaleV: U(1),
  };
}

const mat = (U: SharedUniforms, vertexShader: string, fragmentShader: string, extra: Partial<THREE.ShaderMaterialParameters> = {}) =>
  new THREE.ShaderMaterial({ uniforms: U, vertexShader, fragmentShader, ...extra });

// ------------------------------------------------------------------ sky
export function skyMaterial(U: SharedUniforms) {
  return mat(
    U,
    /* glsl */ `
    varying vec3 vDir;
    void main(){
      vec4 p = vec4(position.xy, 1., 1.);
      mat4 inv = inverse(projectionMatrix * viewMatrix);
      vec4 w = inv * p;
      vDir = w.xyz / w.w - cameraPosition;
      gl_Position = p;
    }`,
    /* glsl */ `${COMMON}${SKY_FN}
    varying vec3 vDir;
    void main(){
      vec3 d = normalize(vDir);
      vec3 c = skyRadiance(d);
      if (d.y < 0.) c = mix(c, skyLut(normalize(vec3(d.x, .0, d.z))), (1. - smoothstep(-.08, 0., d.y))) ;
      gl_FragColor = vec4(finalizeColor(c), 1.);
    }`,
    { depthTest: false, depthWrite: false },
  );
}

// ------------------------------------------------------------------ terrain (+ the lake, shaded inside the same pass)
export function terrainMaterial(U: SharedUniforms) {
  return mat(
    U,
    /* glsl */ `
    varying vec3 vWorld; varying vec3 vNormal;
    void main(){
      vec4 w = modelMatrix * vec4(position, 1.);
      vWorld = w.xyz; vNormal = normal;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
    /* glsl */ `${COMMON}${SKY_FN}
    uniform sampler2D uRefl; uniform mat4 uReflMatrix; uniform float uReflOn;
    varying vec3 vWorld; varying vec3 vNormal;

    vec3 waveNormal(vec2 p, float dist){
      float fade = exp(-dist / 130.);
      float w = uWindStrength;
      vec2 s = vec2(0.);
      vec2 k1 = normalize(vec2(1., .35)), k2 = normalize(vec2(-.4, 1.)), k3 = normalize(vec2(.8, -.7)), k4 = normalize(vec2(-.9, -.3));
      float t = uTime;
      s += k1 * (cos(dot(k1, p) * .09 + t * .55) * .010);
      s += k2 * (cos(dot(k2, p) * .17 + t * .72) * .008);
      s += k3 * (cos(dot(k3, p) * .41 + t * 1.05) * .0065) * sqrt(fade);
      s += k4 * (cos(dot(k4, p) * .83 + t * 1.4) * .005) * fade;
      vec2 q = p * 2.1 + uWind * t * .35;
      s += (vec2(vnoise(q), vnoise(q + 31.7)) - .5) * .09 * w * fade;
      q = p * 5.3 - uWind * t * .5;
      s += (vec2(vnoise(q + 9.1), vnoise(q + 77.3)) - .5) * .045 * w * fade * fade;
      return normalize(vec3(-s.x * (.7 + .6 * w), 1., -s.y * (.7 + .6 * w)));
    }

    void main(){
      vec3 N = normalize(vNormal);
      vec3 toFrag = vWorld - uCamPos;
      float dist = length(toFrag);
      vec3 V = toFrag / dist;
      vec2 ap = vWorld.xz + uOrigin.xz;
      float h = vWorld.y;
      if (uReflect > .5 && h < -.05) discard;

      float slope = 1. - N.y;
      vec3 grass = grassAlbedo(ap, dist);
      vec3 rock = vec3(.2, .185, .155) * (.75 + .5 * vnoise(ap * .35));
      vec3 silt = vec3(.15, .125, .078) * (.8 + .4 * vnoise(ap * .9));
      vec3 alb = grass;
      float shoreBand = (1. - smoothstep(.45, 1.35, h + .35 * (vnoise(ap * .06) - .5)));
      alb = mix(alb, silt, shoreBand * (.5 + .45 * vnoise(ap * .2)));
      alb = mix(alb, rock, smoothstep(.3, .55, slope + .08 * vnoise(ap * .08)));
      // wet bank just above the waterline
      float wet = 1. - smoothstep(.0, .55, h);
      alb *= 1. - .5 * wet;

      // micro relief so lighting breathes across the meadow
      vec3 Nm = N;
      float near = 1. - smoothstep(40., 260., dist);
      Nm.xz += (vec2(vnoise(ap * .7), vnoise(ap * .7 + 19.)) - .5) * .35 * near;
      Nm = normalize(Nm);
      float cs = cloudShadow(ap);
      float ao = .78 + .22 * vnoise(ap * .12);
      vec3 col = lightSurface(alb, Nm, ao, cs);

      if (h < 0.) {
        // ---- water over this part of the bed
        float vy = min(V.y, -.0005);
        float tw = -uCamPos.y / vy;
        vec3 Pw = uCamPos + V * tw;
        float wdist = length(Pw - uCamPos);
        float depth = max(-h, 0.);
        float path = depth / max(-V.y, .08);
        vec3 absorb = vec3(.62, .11, .075);
        vec3 T = exp(-absorb * path);
        vec3 bed = lightSurface(mix(silt, vec3(.07, .06, .045), smoothstep(.0, 5., depth)), N, 1., cs) * T;
        // the body of the lake: scattered light from the water column
        vec3 lightMix = uSunColor * max(uSunDir.y, 0.) * cs * .35 + uAmbientUp * .9 + uMoonColor * max(uMoonDir.y, 0.) * .5;
        vec3 deepC = vec3(.008, .03, .028) * lightMix * 1.2;
        vec3 body = bed + deepC * (1. - exp(-path * .22));
        vec2 wp = Pw.xz + uOrigin.xz;
        vec3 Nw = waveNormal(wp, wdist);
        vec3 R = reflect(V, Nw); R.y = abs(R.y);
        float cosT = clamp(dot(Nw, -V), 0., 1.);
        float F = .02 + .98 * pow(1. - cosT, 5.);
        vec3 refl;
        if (uReflOn > .5) {
          vec4 rc = uReflMatrix * vec4(Pw, 1.);
          vec2 ruv = rc.xy / rc.w + Nw.xz * (.03 / (1. + wdist * .004));
          refl = texture2D(uRefl, clamp(ruv, .001, .999)).rgb;
        } else {
          refl = finalizeColor(skyRadiance(R));
        }
        vec3 bodyD = finalizeColor(applyFog(body, dist, V));
        vec3 outc = mix(bodyD, refl, F);
        // glitter from sun and moon on the ripples
        float sp = pow(max(dot(R, uSunDir), 0.), 1400.) * 1.6 + pow(max(dot(R, uSunDir), 0.), 160.) * .14;
        float mp = pow(max(dot(R, uMoonDir), 0.), 1400.) * 1.6 + pow(max(dot(R, uMoonDir), 0.), 160.) * .14;
        vec3 spec = uSunColor * sp * 14. * cs + uMoonColor * mp * 90.;
        outc += finalizeColor(spec) * smoothstep(.0, .2, max(uSunDir.y, uMoonDir.y) + .1);
        // foam where the water meets the bank
        float lap = .5 + .5 * sin(uTime * .9 + vnoise(ap * .5) * 8.);
        float foam = (1. - smoothstep(.0, .34 + .14 * lap, depth)) * (.55 + .45 * vnoise(ap * 3.1 + uTime * .2));
        outc = mix(outc, finalizeColor(vec3(.85, .88, .86) * lightMix * 1.2 + uSunColor * .3 * max(uSunDir.y,0.)), clamp(foam, 0., 1.) * .55);
        gl_FragColor = vec4(outc, 1.);
        return;
      }
      col = applyFog(col, dist, V);
      gl_FragColor = vec4(finalizeColor(col), 1.);
    }`,
    { side: THREE.DoubleSide },
  );
}

// ------------------------------------------------------------------ distant hills ring
export function hillsMaterial(U: SharedUniforms) {
  return mat(
    U,
    /* glsl */ `
    varying vec3 vWorld; varying vec3 vNormal;
    void main(){ vec4 w = modelMatrix * vec4(position, 1.); vWorld = w.xyz; vNormal = normal; gl_Position = projectionMatrix * viewMatrix * w; }`,
    /* glsl */ `${COMMON}
    varying vec3 vWorld; varying vec3 vNormal;
    void main(){
      if (uReflect > .5 && vWorld.y < -.05) discard;
      vec3 N = normalize(vNormal);
      vec3 toFrag = vWorld - uCamPos; float dist = length(toFrag); vec3 V = toFrag / dist;
      vec2 ap = vWorld.xz + uOrigin.xz;
      vec3 alb = grassAlbedo(ap, 4000.);
      float forest = smoothstep(.45, .7, fbm3(ap * .0016)) * (1. - smoothstep(.0, .25, N.y - .75));
      alb = mix(alb, vec3(.028, .058, .026), forest * .7);
      alb = mix(alb, vec3(.19, .175, .15), smoothstep(.3, .55, 1. - N.y));
      vec3 col = lightSurface(alb, N, .9, cloudShadow(ap));
      // distant terrain is always seen through a lot of air
      float f = 1. - exp(-dist * uHaze * 1.25);
      vec3 fc = skyLut(normalize(vec3(V.x, .05, V.z)));
      col = mix(col, fc, clamp(max(f, .5), 0., 1.));
      gl_FragColor = vec4(finalizeColor(col), 1.);
    }`,
    { side: THREE.DoubleSide },
  );
}

// ------------------------------------------------------------------ grass tufts
export function grassMaterial(U: SharedUniforms) {
  return mat(
    U,
    /* glsl */ `#define VERTEX_STAGE
${COMMON}
    attribute vec3 aOffset; attribute vec4 aRand;
    varying vec3 vCol; varying float vH; varying vec3 vWorld; varying vec3 vN; varying float vBack;
    void main(){
      float hf = position.y;
      float ang = aRand.x * 6.2831853;
      float ca = cos(ang), sa = sin(ang);
      vec3 base = (modelMatrix * vec4(aOffset, 1.)).xyz;
      float dist = length(base - uCamPos);
      float far = uGrassFarV;
      float keep = 1. - smoothstep(far * .55, far, dist);
      // distance thinning: instances drop out stochastically and the rest widen to fill the gap
      float thin = smoothstep(far * .2, far, dist);
      float alive = step(aRand.w, 1. - thin * .75) * keep;
      float widen = 1. + thin * 1.8;
      float height = (.5 + .75 * aRand.y) * uBladeScaleV;
      vec2 loc = vec2(ca * position.x - sa * position.z, sa * position.x + ca * position.z);
      vec3 p = vec3(loc.x * widen, position.y * height, loc.y * widen);
      vec2 ap = base.xz + uOrigin.xz;
      // environmental wind: broad gusts + small turbulence + per-tuft flutter
      float g1 = vnoise(ap * .04 - uWind * uTime * 1.2);
      float g2 = vnoise(ap * .21 - uWind * uTime * 2.6);
      vec2 push = uWind * (.2 + .8 * g1) * uWindStrength * .32 + (vec2(g2, vnoise(ap * .21 + 7.7 - uWind * uTime * 2.6)) - .5) * .16 * uWindStrength;
      push += vec2(sin(uTime * 2.7 + aRand.w * 40. + ap.x * .4), cos(uTime * 2.3 + aRand.z * 31. + ap.y * .4)) * .035;
      // the drone's downwash: radial push, a little swirl, blades flattened near the centre
      vec2 dd = base.xz - uDrone;
      float r = length(dd);
      float w = exp(-r * r / (2. * 15. * 15.)) * uDroneStrength;
      vec2 outv = dd / (r + .6);
      push += (outv * .85 + vec2(-outv.y, outv.x) * .55) * w * (.85 + .3 * sin(uTime * 5. + aRand.z * 20.));
      float bend = hf * hf;
      p.xz += push * bend * height;
      p.y -= length(push) * bend * height * .45;
      vec3 wp = base + p;
      vWorld = wp;
      vH = hf;
      vec3 up = normalize(vec3(push.x * bend * .8, 1., push.y * bend * .8));
      vN = normalize(mix(up, normalize(vec3(loc.x, .35, loc.y) + 1e-4), .35));
      vBack = aRand.z;
      vec3 alb = grassAlbedo(ap, dist);
      float tint = .85 + .3 * aRand.z;
      vCol = alb * tint * mix(.5, 1.5, hf) * mix(vec3(1.), vec3(1.25, 1.15, .65), hf * hf * (.2 + .5 * aRand.y));
      gl_Position = projectionMatrix * viewMatrix * vec4(wp * alive + base * (1. - alive) - vec3(0., 200. * (1. - alive), 0.), 1.);
    }`.replace('uniform float uWindStrength;', 'uniform float uWindStrength;\nuniform vec2 uDrone;\nuniform float uDroneStrength;\nuniform float uGrassFarV;\nuniform float uBladeScaleV;'),
    /* glsl */ `${COMMON}
    varying vec3 vCol; varying float vH; varying vec3 vWorld; varying vec3 vN; varying float vBack;
    void main(){
      vec3 toFrag = vWorld - uCamPos; float dist = length(toFrag); vec3 V = toFrag / dist;
      vec3 N = normalize(vN);
      vec2 ap = vWorld.xz + uOrigin.xz;
      float cs = cloudShadow(ap);
      float ao = mix(.35, 1., vH);
      vec3 col = lightSurface(vCol, N, ao, cs);
      // light shining through the blades when the sun is behind them
      float back = pow(max(dot(V, uSunDir), 0.), 3.) * vH;
      col += vCol * vec3(1., .9, .45) * uSunColor * back * .75 * cs;
      col = applyFog(col, dist, V);
      gl_FragColor = vec4(finalizeColor(col), 1.);
    }`,
    { side: THREE.DoubleSide },
  );
}

// ------------------------------------------------------------------ trees and shrubs
export function treeMaterial(U: SharedUniforms, kind: 0 | 1 | 2) {
  const m = mat(
    U,
    /* glsl */ `#define VERTEX_STAGE
${COMMON}
    attribute float aPart; attribute float aAO; attribute vec3 aTint;
    varying vec3 vWorld; varying vec3 vN; varying float vPart; varying float vAO; varying vec3 vTint; varying vec3 vLocal;
    void main(){
      vec4 lp = vec4(position, 1.);
      vec4 w = modelMatrix * instanceMatrix * lp;
      float sc = length(vec3(instanceMatrix[1]));
      vec2 ap = w.xz + uOrigin.xz;
      float sway = sin(uTime * 1.1 + ap.x * .09 + ap.y * .12) * .02 + sin(uTime * 2.3 + ap.x * .3) * .006;
      w.xz += uWind * sway * uWindStrength * position.y * position.y * sc;
      vWorld = w.xyz;
      vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
      vPart = aPart; vAO = aAO; vTint = aTint; vLocal = position;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
    /* glsl */ `${COMMON}
    uniform float uKind;
    varying vec3 vWorld; varying vec3 vN; varying float vPart; varying float vAO; varying vec3 vTint; varying vec3 vLocal;
    void main(){
      if (uReflect > .5 && vWorld.y < -.05) discard;
      vec3 toFrag = vWorld - uCamPos; float dist = length(toFrag); vec3 V = toFrag / dist;
      vec2 ap = vWorld.xz + uOrigin.xz;
      vec3 N = normalize(vN);
      N = normalize(N + (vec3(vnoise3(vWorld * 1.7), vnoise3(vWorld * 1.7 + 9.), vnoise3(vWorld * 1.7 + 21.)) - .5) * .7 * vPart);
      vec3 alb;
      if (vPart < .5) alb = vec3(.07, .052, .04) * (.8 + .4 * vnoise3(vWorld * 2.));
      else {
        float clump = vnoise3(vWorld * .55) * .6 + vnoise3(vWorld * 2.3) * .4;
        vec3 leaf = uKind > .5 && uKind < 1.5 ? vec3(.022, .06, .04) : vec3(.07, .15, .036);
        vec3 dryc = uKind > .5 && uKind < 1.5 ? vec3(.04, .075, .042) : vec3(.15, .17, .05);
        alb = mix(leaf, dryc, smoothstep(.35, .85, clump + vTint.z * .3 - .15)) * vTint.x * (.8 + .5 * clump);
      }
      float cs = cloudShadow(ap);
      float ao = vAO * (.55 + .45 * smoothstep(-.4, 1., N.y));
      vec3 col = lightSurface(alb, N, ao, cs);
      float back = pow(max(dot(V, uSunDir), 0.), 4.) * vPart * vAO;
      col += alb * vec3(1.1, 1., .35) * uSunColor * back * .9 * cs;
      col = applyFog(col, dist, V);
      gl_FragColor = vec4(finalizeColor(col), 1.);
    }`,
  );
  m.uniforms = { ...U, uKind: { value: kind } };
  return m;
}
