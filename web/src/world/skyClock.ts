import { altAzToWorld, coarsenGeo, dayPeriod, equatorialToWorldMatrix, geoFromTimezone, localSiderealTime, moonPhase, moonPosition, sunPosition, type DayPeriod, type GeoPoint, type MoonPhase } from '@terrain/shared';

export interface SkyState {
  date: Date;
  geo: GeoPoint;
  headingDeg: number;
  sunAlt: number; sunAz: number;
  moonAlt: number; moonAz: number;
  moon: MoonPhase;
  period: DayPeriod;
  sunDir: [number, number, number];
  moonDir: [number, number, number];
  poleDir: [number, number, number];
  eq2world: number[];
  lst: number;
}

export interface LocationInfo { geo: GeoPoint; source: 'device-approximate' | 'timezone-city' | 'timezone-region' | 'offset-only' | 'saved' }

export function resolveTimezoneLocation(now = new Date()): LocationInfo {
  const tz = typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined;
  const e = geoFromTimezone(tz, -now.getTimezoneOffset());
  return { geo: { lat: e.lat, lon: e.lon }, source: e.source };
}

/** Request approximate (low-accuracy, coarsened) location. Resolves null if denied; never required. */
export function requestApproximateLocation(): Promise<GeoPoint | null> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(coarsenGeo({ lat: p.coords.latitude, lon: p.coords.longitude })),
      () => resolve(null),
      { enableHighAccuracy: false, maximumAge: 6 * 3600_000, timeout: 8000 },
    );
  });
}

export function chooseHeading(now: Date, geo: GeoPoint): number {
  const s = sunPosition(now, geo);
  if (s.alt > -18) return (s.az + 35) % 360;
  const m = moonPosition(now, geo);
  if (m.alt > 5) return (m.az - 28 + 360) % 360;
  return 0;
}

/** Hours to add to `now` so the sun is well below the horizon (the story ends at night). */
export function hoursUntilNight(now: Date, geo: GeoPoint): number {
  if (sunPosition(now, geo).alt < -14) return 0;
  for (let h = 0.25; h <= 30; h += 0.25) {
    if (sunPosition(new Date(now.getTime() + h * 3600_000), geo).alt < -14) return h;
  }
  return 0;
}

export function computeSky(date: Date, geo: GeoPoint, headingDeg: number): SkyState {
  const sun = sunPosition(date, geo);
  const moon = moonPosition(date, geo);
  const phase = moonPhase(date);
  const lst = localSiderealTime(date, geo.lon);
  const pole = altAzToWorld(geo.lat, 0, headingDeg);
  // "rising" ⇔ before local solar noon: hour angle in (180°, 360°)
  const rising = sun.hourAngle > 180;
  return {
    date, geo, headingDeg,
    sunAlt: sun.alt, sunAz: sun.az, moonAlt: moon.alt, moonAz: moon.az, moon: phase,
    period: dayPeriod(sun.alt, rising),
    sunDir: altAzToWorld(sun.alt, sun.az, headingDeg),
    moonDir: altAzToWorld(moon.alt, moon.az, headingDeg),
    poleDir: pole,
    eq2world: equatorialToWorldMatrix(lst, geo.lat, headingDeg),
    lst,
  };
}
