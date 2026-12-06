import { describe, expect, it } from 'vitest';
import { geoFromTimezone, moonPhase, moonPosition, riseSet, sunPosition, equatorialToWorldMatrix, altAzToWorld } from './astro';

describe('sun', () => {
  it('declination at the June solstice is ≈ +23.44°', () => {
    const p = sunPosition(new Date('2024-06-20T20:51:00Z'), { lat: 0, lon: 0 });
    expect(p.dec).toBeGreaterThan(23.3);
    expect(p.dec).toBeLessThan(23.5);
  });
  it('culminates at 90° − lat + dec at London on the solstice', () => {
    const p = sunPosition(new Date('2024-06-21T12:01:00Z'), { lat: 51.5, lon: -0.12 });
    expect(p.alt).toBeGreaterThan(61.5);
    expect(p.alt).toBeLessThan(62.2);
    expect(Math.abs(p.az - 180)).toBeLessThan(3);
  });
  it('is below the horizon at local midnight', () => {
    expect(sunPosition(new Date('2024-03-20T00:00:00Z'), { lat: 51.5, lon: 0 }).alt).toBeLessThan(-30);
  });
});

describe('moon', () => {
  it('matches Meeus example 47.a (1992-04-12 00:00 TD)', () => {
    const p = moonPosition(new Date(Date.UTC(1992, 3, 12, 0, 0, 0) - 59000), { lat: 0, lon: 0 });
    expect(Math.abs(p.eclipticLon - 133.162655)).toBeLessThan(0.1);
    expect(Math.abs(p.eclipticLat - -3.229126)).toBeLessThan(0.1);
    expect(Math.abs(p.ra - 134.68847)).toBeLessThan(0.15);
    expect(Math.abs(p.dec - 13.768368)).toBeLessThan(0.1);
    expect(Math.abs(p.distanceKm - 368409.7)).toBeLessThan(400);
  });
  it('is full at the 2025-01-13 22:27 UTC full moon', () => {
    const m = moonPhase(new Date('2025-01-13T22:27:00Z'));
    expect(m.illumination).toBeGreaterThan(0.995);
    expect(m.name).toBe('Full Moon');
  });
  it('is new at the 2024-04-08 18:21 UTC new moon', () => {
    const m = moonPhase(new Date('2024-04-08T18:21:00Z'));
    expect(m.illumination).toBeLessThan(0.005);
    expect(m.name).toBe('New Moon');
  });
  it('is waxing a few days after new moon and waning after full', () => {
    expect(moonPhase(new Date('2024-04-12T00:00:00Z')).waxing).toBe(true);
    expect(moonPhase(new Date('2025-01-17T00:00:00Z')).waxing).toBe(false);
  });
  it('rises and sets once per day at mid latitudes', () => {
    const rs = riseSet('moon', new Date('2025-01-13T12:00:00Z'), { lat: 51.5, lon: 0 });
    expect(rs.rise).not.toBeNull();
    expect(rs.set).not.toBeNull();
  });
});

describe('sun rise/set', () => {
  it('London equinox day length is ≈ 12h', () => {
    const rs = riseSet('sun', new Date('2024-03-20T00:00:00Z'), { lat: 51.5, lon: 0 });
    const hours = ((rs.set as Date).getTime() - (rs.rise as Date).getTime()) / 3600000;
    expect(hours).toBeGreaterThan(11.9);
    expect(hours).toBeLessThan(12.4);
  });
});

describe('location fallback', () => {
  it('uses the timezone city table', () => {
    expect(geoFromTimezone('Europe/London', 0).lat).toBeCloseTo(51.5, 0);
  });
  it('falls back to region latitude with offset longitude', () => {
    const g = geoFromTimezone('Australia/Hobart', 600);
    expect(g.lat).toBeLessThan(0);
    expect(g.lon).toBeCloseTo(150, 0);
  });
});

describe('sky orientation', () => {
  it('maps a sun alt/az direction consistently with the equatorial matrix', () => {
    const date = new Date('2024-06-21T09:00:00Z');
    const geo = { lat: 51.5, lon: -0.12 };
    const s = sunPosition(date, geo);
    const heading = 120;
    const d = altAzToWorld(s.alt, s.az, heading);
    const lst = ((new Date(date).getTime() / 86400000 + 2440587.5 - 2451545) * 360.98564736629 + 280.46061837 + geo.lon) % 360;
    const M = equatorialToWorldMatrix(lst, geo.lat, heading);
    const ra = (s.ra * Math.PI) / 180, dec = (s.dec * Math.PI) / 180;
    const eq = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
    const w = [0, 1, 2].map((r) => (M[r * 3] as number) * (eq[0] as number) + (M[r * 3 + 1] as number) * (eq[1] as number) + (M[r * 3 + 2] as number) * (eq[2] as number));
    expect(w[0]).toBeCloseTo(d[0], 2);
    expect(w[1]).toBeCloseTo(d[1], 2);
    expect(w[2]).toBeCloseTo(d[2], 2);
  });
});
