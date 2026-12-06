/**
 * Low-precision astronomy for the environment: Sun (Meeus ch. 25), Moon (Meeus ch. 47,
 * principal terms), sidereal time, horizontal coordinates, phase, rise/set.
 * Accuracy is well under 0.1° for the Sun and ~0.05° for the Moon — far beyond what a
 * rendered sky needs. Angles in degrees unless a name says otherwise.
 */
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const norm360 = (x: number) => ((x % 360) + 360) % 360;

export const julianDay = (d: Date) => d.getTime() / 86400000 + 2440587.5;
const centuries = (jd: number) => (jd - 2451545) / 36525;

export interface Equatorial {
  ra: number;
  dec: number;
}
export interface Horizontal {
  alt: number;
  /** Azimuth measured from north, clockwise (east = 90°). */
  az: number;
}

function obliquity(T: number) {
  return 23.439291 - 0.0130042 * T;
}
function eclipticToEquatorial(lonDeg: number, latDeg: number, T: number): Equatorial {
  const e = obliquity(T) * RAD;
  const l = lonDeg * RAD;
  const b = latDeg * RAD;
  const ra = Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l));
  const dec = Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l));
  return { ra: norm360(ra * DEG), dec: dec * DEG };
}

export function sunPosition(jd: number) {
  const T = centuries(jd);
  const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
  const M = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
  const Mr = M * RAD;
  const C = (1.914602 - 0.004817 * T) * Math.sin(Mr) + 0.019993 * Math.sin(2 * Mr) + 0.000289 * Math.sin(3 * Mr);
  const trueLon = L0 + C;
  const omega = 125.04 - 1934.136 * T;
  const apparentLon = trueLon - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  const eps = obliquity(T) + 0.00256 * Math.cos(omega * RAD);
  const lam = apparentLon * RAD;
  const ra = Math.atan2(Math.cos(eps * RAD) * Math.sin(lam), Math.cos(lam));
  const dec = Math.asin(Math.sin(eps * RAD) * Math.sin(lam));
  const distAU = 1.000001018 * (1 - 0.016708634 ** 2) / (1 + 0.016708634 * Math.cos((M + C) * RAD));
  return { ra: norm360(ra * DEG), dec: dec * DEG, lon: norm360(apparentLon), distKm: distAU * 149597870.7 };
}

// Meeus table 47.A / 47.B — [D, M, M', F, coefficient]
const LON_TERMS: [number, number, number, number, number][] = [
  [0, 0, 1, 0, 6288774], [2, 0, -1, 0, 1274027], [2, 0, 0, 0, 658314], [0, 0, 2, 0, 213618], [0, 1, 0, 0, -185116],
  [0, 0, 0, 2, -114332], [2, 0, -2, 0, 58793], [2, -1, -1, 0, 57066], [2, 0, 1, 0, 53322], [2, -1, 0, 0, 45758],
  [0, 1, -1, 0, -40923], [1, 0, 0, 0, -34720], [0, 1, 1, 0, -30383], [2, 0, 0, -2, 15327], [0, 0, 1, 2, -12528],
  [0, 0, 1, -2, 10980], [4, 0, -1, 0, 10675], [0, 0, 3, 0, 10034], [4, 0, -2, 0, 8548], [2, 1, -1, 0, -7888],
  [2, 1, 0, 0, -6766], [1, 0, -1, 0, -5163], [1, 1, 0, 0, 4987], [2, -1, 1, 0, 4036], [2, 0, 2, 0, 3994],
  [4, 0, 0, 0, 3861], [2, 0, -3, 0, 3665], [0, 1, -2, 0, -2689], [2, 0, -1, 2, -2602], [2, -1, -2, 0, 2390],
  [1, 0, 1, 0, -2348], [2, -2, 0, 0, 2236],
];
const DIST_TERMS: [number, number, number, number, number][] = [
  [0, 0, 1, 0, -20905355], [2, 0, -1, 0, -3699111], [2, 0, 0, 0, -2955968], [0, 0, 2, 0, -569925], [0, 1, 0, 0, 48888],
  [0, 0, 0, 2, -3149], [2, 0, -2, 0, 246158], [2, -1, -1, 0, -152138], [2, 0, 1, 0, -170733], [2, -1, 0, 0, -204586],
  [0, 1, -1, 0, -129620], [1, 0, 0, 0, 108743], [0, 1, 1, 0, 104755], [2, 0, 0, -2, 10321], [0, 0, 1, -2, 79661],
  [4, 0, -1, 0, -34782], [0, 0, 3, 0, -23210], [4, 0, -2, 0, -21636], [2, 1, -1, 0, 24208], [2, 1, 0, 0, 30824],
  [1, 0, -1, 0, -8379], [1, 1, 0, 0, -16675], [2, -1, 1, 0, -12831], [2, 0, 2, 0, -10445], [4, 0, 0, 0, -11650],
  [2, 0, -3, 0, 14403], [0, 1, -2, 0, -7003], [2, -1, -2, 0, 10056], [1, 0, 1, 0, 6322], [2, -2, 0, 0, -9884],
];
const LAT_TERMS: [number, number, number, number, number][] = [
  [0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693], [2, 0, 0, -1, 173237], [2, 0, -1, 1, 55413],
  [2, 0, -1, -1, 46271], [2, 0, 0, 1, 32573], [0, 0, 2, 1, 17198], [2, 0, 1, -1, 9266], [0, 0, 2, -1, 8822],
  [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324], [2, 0, 1, 1, 4200], [2, 1, 0, -1, -3359], [2, -1, -1, 1, 2463],
  [2, -1, 0, 1, 2211], [2, -1, -1, -1, 2065], [0, 1, -1, -1, -1870], [4, 0, -1, -1, 1828], [0, 1, 0, 1, -1794],
  [0, 0, 0, 3, -1749], [0, 1, -1, 1, -1565], [1, 0, 0, 1, -1491], [0, 1, 1, 1, -1475], [0, 1, 1, -1, -1410],
  [0, 1, 0, -1, -1344], [1, 0, 0, -1, -1335], [0, 0, 3, 1, 1107], [4, 0, 0, -1, 1021], [4, 0, -1, 1, 833],
];

export function moonPosition(jd: number) {
  const T = centuries(jd);
  const Lp = norm360(218.3164477 + 481267.88123421 * T - 0.0015786 * T * T);
  const D = norm360(297.8501921 + 445267.1114034 * T - 0.0018819 * T * T) * RAD;
  const M = norm360(357.5291092 + 35999.0502909 * T - 0.0001536 * T * T) * RAD;
  const Mp = norm360(134.9633964 + 477198.8675055 * T + 0.0087414 * T * T) * RAD;
  const F = norm360(93.272095 + 483202.0175233 * T - 0.0036539 * T * T) * RAD;
  const A1 = norm360(119.75 + 131.849 * T) * RAD;
  const A2 = norm360(53.09 + 479264.29 * T) * RAD;
  const A3 = norm360(313.45 + 481266.484 * T) * RAD;
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  const ef = (m: number) => (Math.abs(m) === 1 ? E : Math.abs(m) === 2 ? E * E : 1);
  let sl = 0, sr = 0, sb = 0;
  for (const [d, m, mp, f, c] of LON_TERMS) sl += c * ef(m) * Math.sin(d * D + m * M + mp * Mp + f * F);
  for (const [d, m, mp, f, c] of DIST_TERMS) sr += c * ef(m) * Math.cos(d * D + m * M + mp * Mp + f * F);
  for (const [d, m, mp, f, c] of LAT_TERMS) sb += c * ef(m) * Math.sin(d * D + m * M + mp * Mp + f * F);
  const Lr = Lp * RAD;
  sl += 3958 * Math.sin(A1) + 1962 * Math.sin(Lr - F) + 318 * Math.sin(A2);
  sb += -2235 * Math.sin(Lr) + 382 * Math.sin(A3) + 175 * Math.sin(A1 - F) + 175 * Math.sin(A1 + F) + 127 * Math.sin(Lr - Mp) - 115 * Math.sin(Lr + Mp);
  const lon = norm360(Lp + sl / 1e6);
  const lat = sb / 1e6;
  const distKm = 385000.56 + sr / 1000;
  return { ...eclipticToEquatorial(lon, lat, T), lon, lat, distKm };
}

/** Greenwich mean sidereal time in degrees. */
export function gmst(jd: number) {
  const T = centuries(jd);
  return norm360(280.46061837 + 360.98564736629 * (jd - 2451545) + 0.000387933 * T * T);
}
export const localSiderealTime = (jd: number, lonDeg: number) => norm360(gmst(jd) + lonDeg);

export function toHorizontal(eq: Equatorial, latDeg: number, lonDeg: number, jd: number): Horizontal {
  const H = (localSiderealTime(jd, lonDeg) - eq.ra) * RAD;
  const lat = latDeg * RAD;
  const dec = eq.dec * RAD;
  const sinAlt = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H);
  const alt = Math.asin(sinAlt);
  const east = -Math.cos(dec) * Math.sin(H);
  const north = Math.sin(dec) * Math.cos(lat) - Math.cos(dec) * Math.sin(lat) * Math.cos(H);
  return { alt: alt * DEG, az: norm360(Math.atan2(east, north) * DEG) };
}

/** Sæmundsson refraction (degrees) for a true altitude in degrees. */
export function refraction(altDeg: number) {
  if (altDeg < -1.5) return 0;
  const a = Math.max(altDeg, -1);
  return (1.02 / Math.tan((a + 10.3 / (a + 5.11)) * RAD)) / 60;
}

export interface MoonPhase {
  /** 0..1 fraction of the disc that is lit. */
  illumination: number;
  /** 0 = new, 0.25 = first quarter, 0.5 = full, 0.75 = last quarter. */
  cycle: number;
  waxing: boolean;
  ageDays: number;
  name: string;
}

export function moonPhaseAt(jd: number): MoonPhase {
  const s = sunPosition(jd);
  const m = moonPosition(jd);
  const cosPsi = Math.sin(s.dec * RAD) * Math.sin(m.dec * RAD) + Math.cos(s.dec * RAD) * Math.cos(m.dec * RAD) * Math.cos((s.ra - m.ra) * RAD);
  const psi = Math.acos(Math.min(1, Math.max(-1, cosPsi)));
  const i = Math.atan2(s.distKm * Math.sin(psi), m.distKm - s.distKm * Math.cos(psi));
  const illumination = (1 + Math.cos(i)) / 2;
  const elong = norm360(m.lon - s.lon);
  const cycle = elong / 360;
  const names = ['New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous', 'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent'];
  return { illumination, cycle, waxing: elong < 180, ageDays: cycle * 29.530588, name: names[Math.round(cycle * 8) % 8] };
}

export interface Place {
  lat: number;
  lon: number;
  source: 'timezone' | 'approximate-location';
  label: string;
}

export interface Sky {
  jd: number;
  sun: Horizontal & { eq: Equatorial; apparentAlt: number };
  moon: Horizontal & { eq: Equatorial; apparentAlt: number; phase: MoonPhase };
  lst: number;
  label: DayPhase;
}
export type DayPhase = 'morning' | 'day' | 'evening' | 'night';

export function computeSky(date: Date, place: Pick<Place, 'lat' | 'lon'>): Sky {
  const jd = julianDay(date);
  const s = sunPosition(jd);
  const m = moonPosition(jd);
  const sh = toHorizontal(s, place.lat, place.lon, jd);
  const mh = toHorizontal(m, place.lat, place.lon, jd);
  // Topocentric parallax lowers the Moon by up to ~1°.
  const parallax = Math.asin(6378.14 / m.distKm) * DEG;
  mh.alt -= parallax * Math.cos(mh.alt * RAD);
  const sunApp = sh.alt + refraction(sh.alt);
  const moonApp = mh.alt + refraction(mh.alt);
  const sky: Sky = {
    jd,
    sun: { ...sh, eq: s, apparentAlt: sunApp },
    moon: { ...mh, eq: m, apparentAlt: moonApp, phase: moonPhaseAt(jd) },
    lst: localSiderealTime(jd, place.lon),
    label: 'day',
  };
  // Rising or setting: sign of the hour angle.
  const H = norm360(sky.lst - s.ra);
  const rising = H > 180;
  sky.label = sunApp < -6 ? 'night' : sunApp < 25 ? (rising ? 'morning' : 'evening') : 'day';
  return sky;
}

/** World-space unit vector: +x east, +y up, −z north. */
export function dirFromAltAz(altDeg: number, azDeg: number): [number, number, number] {
  const a = altDeg * RAD;
  const z = azDeg * RAD;
  return [Math.cos(a) * Math.sin(z), Math.sin(a), -Math.cos(a) * Math.cos(z)];
}

export interface RiseSet {
  rise?: Date;
  set?: Date;
}
/** Next rise and set of the Sun or Moon after `from`, scanning up to 30 hours in 4-minute steps. */
export function nextRiseSet(body: 'sun' | 'moon', from: Date, place: Pick<Place, 'lat' | 'lon'>): RiseSet {
  const h0 = body === 'sun' ? -0.833 : 0.125;
  const alt = (t: number) => {
    const jd = julianDay(new Date(t));
    const eq = body === 'sun' ? sunPosition(jd) : moonPosition(jd);
    let a = toHorizontal(eq, place.lat, place.lon, jd).alt;
    if (body === 'moon') a -= Math.asin(6378.14 / moonPosition(jd).distKm) * DEG * Math.cos(a * RAD);
    return a - h0;
  };
  const out: RiseSet = {};
  const step = 4 * 60_000;
  let prev = alt(from.getTime());
  for (let t = from.getTime() + step; t <= from.getTime() + 30 * 3600_000 && !(out.rise && out.set); t += step) {
    const cur = alt(t);
    if (prev < 0 && cur >= 0 && !out.rise) out.rise = new Date(t - (step * cur) / (cur - prev));
    if (prev >= 0 && cur < 0 && !out.set) out.set = new Date(t - (step * cur) / (cur - prev));
    prev = cur;
  }
  return out;
}

/**
 * The next moment of astronomical night (Sun below −15°) — preferring one where the Moon
 * is also up — used by the landing page to carry the scene toward night continuously.
 * Returns `from` itself if it is already night.
 */
export function nextNight(from: Date, place: Pick<Place, 'lat' | 'lon'>): Date {
  const step = 10 * 60_000;
  const t0 = from.getTime();
  let first: number | null = null;
  const isNight = (t: number) => computeSky(new Date(t), place).sun.alt < -15;
  if (isNight(t0)) {
    // Already night: stay if the Moon is up or there is no Moon to wait for within a few hours.
    if (computeSky(from, place).moon.apparentAlt > 5) return from;
    for (let t = t0; t <= t0 + 6 * 3600_000; t += step) {
      const s = computeSky(new Date(t), place);
      if (s.sun.alt < -15 && s.moon.apparentAlt > 12) return new Date(t);
      if (s.sun.alt >= -15) break;
    }
    return from;
  }
  let moonUp: number | null = null;
  for (let t = t0; t <= t0 + 30 * 3600_000; t += step) {
    const s = computeSky(new Date(t), place);
    if (s.sun.alt < -15) {
      if (first === null) first = t;
      if (s.moon.apparentAlt > 12) { moonUp = t; break; }
    }
    // Give up looking for a moonlit night after the first full night has passed.
    if (first !== null && t - first > 14 * 3600_000) break;
  }
  const pick = moonUp ?? (first !== null ? first + 2 * 3600_000 : t0);
  return new Date(pick);
}

// ------------------------------------------------------------------ location
/** Approximate city-scale coordinates for common IANA zones. Never more precise than a city. */
const ZONES: Record<string, [number, number]> = {
  'America/New_York': [40.7, -74.0], 'America/Chicago': [41.9, -87.6], 'America/Denver': [39.7, -105.0], 'America/Los_Angeles': [34.1, -118.2],
  'America/Phoenix': [33.4, -112.1], 'America/Anchorage': [61.2, -149.9], 'Pacific/Honolulu': [21.3, -157.9], 'America/Toronto': [43.7, -79.4],
  'America/Vancouver': [49.3, -123.1], 'America/Mexico_City': [19.4, -99.1], 'America/Bogota': [4.7, -74.1], 'America/Lima': [-12.0, -77.0],
  'America/Santiago': [-33.4, -70.7], 'America/Sao_Paulo': [-23.5, -46.6], 'America/Argentina/Buenos_Aires': [-34.6, -58.4], 'America/Halifax': [44.6, -63.6],
  'Europe/London': [51.5, -0.1], 'Europe/Dublin': [53.3, -6.3], 'Europe/Lisbon': [38.7, -9.1], 'Europe/Paris': [48.9, 2.4], 'Europe/Madrid': [40.4, -3.7],
  'Europe/Berlin': [52.5, 13.4], 'Europe/Amsterdam': [52.4, 4.9], 'Europe/Brussels': [50.8, 4.4], 'Europe/Rome': [41.9, 12.5], 'Europe/Zurich': [47.4, 8.5],
  'Europe/Vienna': [48.2, 16.4], 'Europe/Warsaw': [52.2, 21.0], 'Europe/Prague': [50.1, 14.4], 'Europe/Stockholm': [59.3, 18.1], 'Europe/Oslo': [59.9, 10.8],
  'Europe/Copenhagen': [55.7, 12.6], 'Europe/Helsinki': [60.2, 24.9], 'Europe/Athens': [38.0, 23.7], 'Europe/Istanbul': [41.0, 29.0], 'Europe/Kiev': [50.5, 30.5],
  'Europe/Kyiv': [50.5, 30.5], 'Europe/Moscow': [55.8, 37.6], 'Africa/Cairo': [30.0, 31.2], 'Africa/Lagos': [6.5, 3.4], 'Africa/Nairobi': [-1.3, 36.8],
  'Africa/Johannesburg': [-26.2, 28.0], 'Africa/Casablanca': [33.6, -7.6], 'Asia/Dubai': [25.2, 55.3], 'Asia/Jerusalem': [31.8, 35.2], 'Asia/Tehran': [35.7, 51.4],
  'Asia/Karachi': [24.9, 67.0], 'Asia/Kolkata': [19.1, 72.9], 'Asia/Calcutta': [19.1, 72.9], 'Asia/Dhaka': [23.8, 90.4], 'Asia/Bangkok': [13.8, 100.5],
  'Asia/Jakarta': [-6.2, 106.8], 'Asia/Singapore': [1.35, 103.8], 'Asia/Kuala_Lumpur': [3.1, 101.7], 'Asia/Manila': [14.6, 121.0], 'Asia/Hong_Kong': [22.3, 114.2],
  'Asia/Shanghai': [31.2, 121.5], 'Asia/Taipei': [25.0, 121.5], 'Asia/Seoul': [37.6, 127.0], 'Asia/Tokyo': [35.7, 139.7], 'Australia/Perth': [-31.95, 115.9],
  'Australia/Adelaide': [-34.9, 138.6], 'Australia/Melbourne': [-37.8, 145.0], 'Australia/Sydney': [-33.9, 151.2], 'Australia/Brisbane': [-27.5, 153.0],
  'Pacific/Auckland': [-36.9, 174.8], 'Pacific/Fiji': [-18.1, 178.4],
};

/** Timezone-only fallback: no permission needed, accurate to the zone's principal city. */
export function placeFromTimezone(tz = Intl.DateTimeFormat().resolvedOptions().timeZone, now = new Date()): Place {
  const hit = ZONES[tz];
  if (hit) return { lat: hit[0], lon: hit[1], source: 'timezone', label: tz.replace(/_/g, ' ') };
  // Unknown zone: longitude from the UTC offset, a temperate northern latitude.
  const lon = Math.max(-180, Math.min(180, (-now.getTimezoneOffset() / 60) * 15));
  const southern = /^(Australia|Antarctica|Indian)\b/.test(tz);
  return { lat: southern ? -33 : 40, lon, source: 'timezone', label: tz || 'UTC' };
}

/** Round to 0.5° (~55 km) so a precise fix never leaves the pipeline. */
export const coarsen = (v: number) => Math.round(v * 2) / 2;
