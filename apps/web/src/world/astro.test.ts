import { describe, expect, it } from 'vitest';
import { computeSky, julianDay, moonPhaseAt, moonPosition, nextNight, nextRiseSet, placeFromTimezone, sunPosition } from './astro';

const near = (a: number, b: number, tol: number, msg = '') => expect(Math.abs(a - b), `${msg} ${a} vs ${b}`).toBeLessThanOrEqual(tol);

describe('astronomy', () => {
  it('Sun: Meeus example 25.a (1992-10-13 0h TD)', () => {
    const jd = 2448908.5;
    const s = sunPosition(jd);
    near(s.ra, 198.38083, 0.02, 'RA');
    near(s.dec, -7.78507, 0.02, 'Dec');
  });
  it('Moon: Meeus example 47.a (1992-04-12 0h TD)', () => {
    const m = moonPosition(2448724.5);
    near(m.lon, 133.162655, 0.05, 'λ');
    near(m.lat, -3.229126, 0.03, 'β');
    near(m.distKm, 368409.7, 150, 'Δ');
    near(m.ra, 134.68847, 0.05, 'α');
    near(m.dec, 13.768368, 0.05, 'δ');
  });
  it('Moon phase: known full and new moons', () => {
    expect(moonPhaseAt(julianDay(new Date('2025-01-13T22:27:00Z'))).illumination).toBeGreaterThan(0.995);
    expect(moonPhaseAt(julianDay(new Date('2025-01-29T12:36:00Z'))).illumination).toBeLessThan(0.01);
    const fq = moonPhaseAt(julianDay(new Date('2025-01-06T23:56:00Z')));
    near(fq.illumination, 0.5, 0.03, 'first quarter');
    expect(fq.waxing).toBe(true);
    expect(moonPhaseAt(julianDay(new Date('2025-01-21T20:31:00Z'))).waxing).toBe(false);
  });
  it('Sun is overhead at the equator on the equinox', () => {
    const sky = computeSky(new Date('2025-03-20T12:07:00Z'), { lat: 0, lon: 0 });
    near(sky.sun.alt, 90, 0.7);
  });
  it('London solstice sunrise and sunset (±6 min)', () => {
    const place = { lat: 51.5074, lon: -0.1278 };
    const rs = nextRiseSet('sun', new Date('2024-06-20T00:00:00Z'), place);
    near(rs.rise!.getTime(), Date.parse('2024-06-20T03:43:00Z'), 6 * 60_000, 'sunrise');
    near(rs.set!.getTime(), Date.parse('2024-06-20T20:21:00Z'), 6 * 60_000, 'sunset');
  });
  it('labels the day phase', () => {
    const place = { lat: 51.5, lon: 0 };
    expect(computeSky(new Date('2024-06-20T06:00:00Z'), place).label).toBe('morning');
    expect(computeSky(new Date('2024-06-20T12:00:00Z'), place).label).toBe('day');
    expect(computeSky(new Date('2024-06-20T19:30:00Z'), place).label).toBe('evening');
    expect(computeSky(new Date('2024-12-20T23:00:00Z'), place).label).toBe('night');
  });
  it('nextNight returns a moment when the sun is well below the horizon', () => {
    const place = { lat: 40.7, lon: -74 };
    const t = nextNight(new Date('2025-04-10T15:00:00Z'), place);
    expect(computeSky(t, place).sun.alt).toBeLessThan(-15);
  });
  it('falls back to a timezone place', () => {
    expect(placeFromTimezone('Europe/Berlin').lat).toBeCloseTo(52.5, 1);
    expect(placeFromTimezone('Mars/Olympus').source).toBe('timezone');
    expect(placeFromTimezone('Australia/Nowhere').lat).toBeLessThan(0);
  });
});
