import type { QualityTier } from '@terrain/shared';

export type Tier = Exclude<QualityTier, 'auto'>;
export interface QualityProfile {
  tier: Tier;
  label: string;
  blurb: string;
  pixelRatioCap: number;
  resolutionScale: number;
  msaa: number;
  tierRadii: [number, number, number];
  grassRadius: number;
  grassDensity: number; // blades per m²
  grassTilesPerFrame: number;
  trees: boolean;
  treeShadows: boolean;
  reflection: 'terrain' | 'sky' | 'none';
  reflectionScale: number;
  skySteps: number;
  skyLightSteps: number;
  cloudShadows: boolean;
  fpsCap: number;
}

export const PROFILES: Record<Tier, QualityProfile> = {
  high: { tier: 'high', label: 'High', blurb: 'Maximum environment quality.', pixelRatioCap: 2, resolutionScale: 1, msaa: 4, tierRadii: [3, 2, 2], grassRadius: 95, grassDensity: 15, grassTilesPerFrame: 5, trees: true, treeShadows: true, reflection: 'terrain', reflectionScale: 0.6, skySteps: 16, skyLightSteps: 6, cloudShadows: true, fpsCap: 0 },
  balanced: { tier: 'balanced', label: 'Balanced', blurb: 'Recommended.', pixelRatioCap: 1.5, resolutionScale: 1, msaa: 0, tierRadii: [3, 2, 2], grassRadius: 64, grassDensity: 9, grassTilesPerFrame: 4, trees: true, treeShadows: true, reflection: 'terrain', reflectionScale: 0.45, skySteps: 12, skyLightSteps: 4, cloudShadows: true, fpsCap: 0 },
  performance: { tier: 'performance', label: 'Performance', blurb: 'Reduced environmental complexity.', pixelRatioCap: 1, resolutionScale: 0.8, msaa: 0, tierRadii: [2, 1, 1], grassRadius: 36, grassDensity: 5, grassTilesPerFrame: 3, trees: true, treeShadows: false, reflection: 'sky', reflectionScale: 0.3, skySteps: 8, skyLightSteps: 3, cloudShadows: false, fpsCap: 0 },
  minimal: { tier: 'minimal', label: 'Minimal', blurb: 'Reduced 3D effects for weaker devices.', pixelRatioCap: 1, resolutionScale: 0.55, msaa: 0, tierRadii: [1, 1, 1], grassRadius: 0, grassDensity: 0, grassTilesPerFrame: 0, trees: false, treeShadows: false, reflection: 'none', reflectionScale: 0.25, skySteps: 6, skyLightSteps: 2, cloudShadows: false, fpsCap: 30 },
};

export interface GpuInfo { renderer: string; software: boolean; mobile: boolean; cores: number; memoryGb: number | null }

export function gpuInfo(gl: WebGL2RenderingContext | WebGLRenderingContext): GpuInfo {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  const software = /swiftshader|llvmpipe|software|basic render|softpipe/i.test(renderer);
  const mobile = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
  const nav = navigator as Navigator & { deviceMemory?: number };
  return { renderer, software, mobile, cores: navigator.hardwareConcurrency ?? 4, memoryGb: nav.deviceMemory ?? null };
}

export function detectTier(info: GpuInfo): Tier {
  if (info.software) return 'minimal';
  if (info.mobile) return info.cores >= 8 && (info.memoryGb ?? 4) >= 6 ? 'performance' : 'minimal';
  if (info.cores <= 4 || (info.memoryGb !== null && info.memoryGb <= 4)) return 'performance';
  if (/nvidia|radeon rx|apple m|rtx|arc /i.test(info.renderer) && info.cores >= 8) return 'high';
  return 'balanced';
}

export function webgpuAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}
