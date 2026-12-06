import { describe, expect, it } from 'vitest';
import { PERIOD, lakeSdf, terrainHeight, terrainNormal } from './terrain';

describe('terrain', () => {
  it('is periodic in z so the world can loop without a seam', () => {
    for (const [x, z] of [[0, -100], [123.4, -3333.3], [-800, -5000], [500, 7000.5]]) {
      expect(terrainHeight(x, z)).toBeCloseTo(terrainHeight(x, z - PERIOD), 6);
      expect(terrainHeight(x, z)).toBeCloseTo(terrainHeight(x, z + 3 * PERIOD), 6);
    }
  });
  it('is continuous (no cliffs between neighbouring samples)', () => {
    let max = 0;
    for (let z = -4000; z < 0; z += 3) max = Math.max(max, Math.abs(terrainHeight(40, z) - terrainHeight(40, z + 3)));
    expect(max).toBeLessThan(4);
  });
  it('puts a lake ahead of the drone: land at the start, water beyond ~400 m', () => {
    expect(terrainHeight(0, 0)).toBeGreaterThan(0.5);
    expect(lakeSdf(70, -1560)).toBeGreaterThan(300);
    expect(terrainHeight(70, -1560)).toBeLessThan(-5);
    // the first shore the drone meets along its path
    let shoreZ = 0;
    for (let z = 0; z > -2000; z -= 2) if (terrainHeight(0, z) < 0) { shoreZ = z; break; }
    expect(shoreZ).toBeLessThan(-250);
    expect(shoreZ).toBeGreaterThan(-700);
  });
  it('keeps the meadow gentle near the flight path and raises hills at the edges', () => {
    const n = terrainNormal(0, -60);
    expect(n[1]).toBeGreaterThan(0.95);
    let hi = 0;
    for (let z = -3000; z < 0; z += 40) hi = Math.max(hi, terrainHeight(2200, z));
    expect(hi).toBeGreaterThan(40);
  });
  it('has a shoreline of gentle slope (walkable bank)', () => {
    let steepest = 1;
    for (let z = -2000; z < -300; z += 1) {
      const a = terrainHeight(0, z), b = terrainHeight(0, z + 1);
      if (a * b < 0) steepest = Math.min(steepest, terrainNormal(0, z)[1]);
    }
    expect(steepest).toBeGreaterThan(0.9);
  });
});
