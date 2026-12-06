import { describe, expect, it } from 'vitest';
import { buildStars, dirToFacePixel, facePixelToDir, galactic } from './stars';

describe('star field', () => {
  it('has the bright stars at their real positions', () => {
    const stars = buildStars();
    const sirius = stars.find((s) => s.mag < -1.4)!;
    // Sirius: RA 101.287°, Dec −16.716°
    expect((Math.atan2(sirius.v[1], sirius.v[0]) * (180 / Math.PI) + 360) % 360).toBeCloseTo(101.29, 1);
    expect(Math.asin(sirius.v[2]) * (180 / Math.PI)).toBeCloseTo(-16.72, 1);
    const polaris = stars.find((s) => Math.abs(s.mag - 1.98) < 0.001 && s.v[2] > 0.99)!;
    expect(polaris).toBeTruthy();
  });
  it('follows a realistic magnitude distribution', () => {
    const stars = buildStars();
    const n = (m: number) => stars.filter((s) => s.mag < m).length;
    expect(n(2.5)).toBeGreaterThan(40);
    expect(n(2.5)).toBeLessThan(120);
    expect(n(6.5)).toBeGreaterThan(4000);
    expect(n(6.5)).toBeLessThan(9000);
    expect(n(5)).toBeGreaterThan(n(4) * 1.8); // each magnitude has ~3× more stars
  });
  it('concentrates faint stars toward the galactic plane', () => {
    const faint = buildStars().filter((s) => s.mag > 4.5);
    const nearPlane = faint.filter((s) => Math.abs(galactic(s.v).b) < 0.35).length / faint.length;
    expect(nearPlane).toBeGreaterThan(0.4); // 0.35 rad band is ~34 % of the sky area
  });
  it('maps cube faces consistently in both directions', () => {
    for (let f = 0; f < 6; f++) {
      for (const [x, y] of [[10.5, 20.5], [128.5, 128.5], [200.5, 33.5]]) {
        const d = facePixelToDir(f, x, y, 256);
        const back = dirToFacePixel(d, 256);
        expect(back.face).toBe(f);
        expect(back.x).toBeCloseTo(x, 3);
        expect(back.y).toBeCloseTo(y, 3);
      }
    }
  });
  it('places the galactic centre where Sagittarius is', () => {
    const gc: [number, number, number] = [-0.0548755604, -0.8734370902, -0.4838350155];
    const g = galactic(gc);
    expect(g.l).toBeCloseTo(0, 3);
    expect(g.b).toBeCloseTo(0, 3);
  });
});
