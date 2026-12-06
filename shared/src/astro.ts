/**
 * Compact astronomy engine used by the world renderer and the UI.
 * Sun: NOAA / Meeus low-precision series (~0.01°).
 * Moon: Meeus ch.47 truncated series (~0.05°) + simple topocentric parallax.
 * All angles in degrees unless stated. Pure functions, no DOM.
 */
export interface GeoPoint { lat: number; lon: number }

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const norm360 = (a: number) => ((a % 360) + 360) % 360;
const sind = (a: number) => Math.sin(a * D2R);
const cosd = (a: number) => Math.cos(a * D2R);

export function julianDay(date: Date): number {
  return date.getTime() / 86400000 + 2440587.5;
}
const centuries = (jd: number) => (jd - 2451545) / 36525;

/** Greenwich mean sidereal time in degrees. */
export function gmst(date: Date): number {
  const jd = julianDay(date);
  const T = centuries(jd);
  return norm360(280.46061837 + 360.98564736629 * (jd - 2451545) + 0.000387933 * T * T - (T * T * T) / 38710000);
}
export const localSiderealTime = (date: Date, lon: number) => norm360(gmst(date) + lon);

function obliquity(T: number): number {
  return 23.439291 - 0.0130042 * T - 1.64e-7 * T * T + 5.04e-7 * T * T * T;
}

/** ecliptic (λ, β) → equatorial (α, δ) */
function eclToEq(lon: number, lat: number, eps: number) {
  const ra = Math.atan2(sind(lon) * cosd(eps) - Math.tan(lat * D2R) * sind(eps), cosd(lon)) * R2D;
  const dec = Math.asin(sind(lat) * cosd(eps) + cosd(lat) * sind(eps) * sind(lon)) * R2D;
  return { ra: norm360(ra), dec };
}

export interface Horizontal { alt: number; az: number; hourAngle: number }
/** Equatorial → horizontal. az measured from north, clockwise (east = 90). */
export function equatorialToHorizontal(ra: number, dec: number, date: Date, geo: GeoPoint): Horizontal {
  const H = norm360(localSiderealTime(date, geo.lon) - ra);
  const sinAlt = sind(geo.lat) * sind(dec) + cosd(geo.lat) * cosd(dec) * cosd(H);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * R2D;
  const azSouth = Math.atan2(sind(H), cosd(H) * sind(geo.lat) - Math.tan(dec * D2R) * cosd(geo.lat)) * R2D;
  return { alt, az: norm360(azSouth + 180), hourAngle: H };
}

export interface BodyPosition extends Horizontal {
  ra: number; dec: number; distanceKm: number; eclipticLon: number; eclipticLat: number;
  /** parallactic angle (deg): angle between celestial north and zenith, at the body */
  parallactic: number;
}

export function sunPosition(date: Date, geo: GeoPoint): BodyPosition {
  const T = centuries(julianDay(date));
  const L0 = norm360(280.46646 + 36000.76983 * T + 0.0003032 * T * T);
  const M = norm360(357.52911 + 35999.05029 * T - 0.0001537 * T * T);
  const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T;
  const C =
    (1.914602 - 0.004817 * T - 0.000014 * T * T) * sind(M) +
    (0.019993 - 0.000101 * T) * sind(2 * M) +
    0.000289 * sind(3 * M);
  const trueLon = L0 + C;
  const nu = M + C;
  const omega = 125.04 - 1934.136 * T;
  const lambda = trueLon - 0.00569 - 0.00478 * sind(omega);
  const eps = obliquity(T) + 0.00256 * cosd(omega);
  const { ra, dec } = eclToEq(lambda, 0, eps);
  const R = (1.000001018 * (1 - e * e)) / (1 + e * cosd(nu)); // AU
  const hz = equatorialToHorizontal(ra, dec, date, geo);
  return { ...hz, ra, dec, distanceKm: R * 149597870.7, eclipticLon: norm360(lambda), eclipticLat: 0, parallactic: parallacticAngle(hz.hourAngle, dec, geo.lat) };
}

export function parallacticAngle(H: number, dec: number, lat: number): number {
  return Math.atan2(sind(H), Math.tan(lat * D2R) * cosd(dec) - sind(dec) * cosd(H)) * R2D;
}

// [D, M, M', F, Σl (1e-6 deg), Σr (1e-3 km)]
const MOON_LR: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [0,0,1,0,6288774,-20905355],[2,0,-1,0,1274027,-3699111],[2,0,0,0,658314,-2955968],[0,0,2,0,213618,-569925],
  [0,1,0,0,-185116,48888],[0,0,0,2,-114332,-3149],[2,0,-2,0,58793,246158],[2,-1,-1,0,57066,-152138],
  [2,0,1,0,53322,-170733],[2,-1,0,0,45758,-204586],[0,1,-1,0,-40923,-129620],[1,0,0,0,-34720,108743],
  [0,1,1,0,-30383,104755],[2,0,0,-2,15327,10321],[0,0,1,2,-12528,0],[0,0,1,-2,10980,79661],
  [4,0,-1,0,10675,-34782],[0,0,3,0,10034,-23210],[4,0,-2,0,8548,-21636],[2,1,-1,0,-7888,24208],
  [2,1,0,0,-6766,30824],[1,0,-1,0,-5163,-8379],[1,1,0,0,4987,-16675],[2,-1,1,0,4036,-12831],
  [2,0,2,0,3994,-10445],[4,0,0,0,3861,-11650],[2,0,-3,0,3665,14403],[0,1,-2,0,-2689,-7003],
  [2,0,-1,2,-2602,0],[2,-1,-2,0,2390,10056],[1,0,1,0,-2348,6322],[2,-2,0,0,2236,-9884],
  [0,1,2,0,-2120,5751],[0,2,0,0,-2069,0],[2,-2,-1,0,2048,-4950],[2,0,1,-2,-1773,4130],
  [2,0,0,2,-1595,0],[4,-1,-1,0,1215,-3958],[0,0,2,2,-1110,0],[3,0,-1,0,-892,3258],
  [2,1,1,0,-810,2616],[4,-1,-2,0,759,-1897],[0,2,-1,0,-713,-2117],[2,2,-1,0,-700,2354],
  [2,1,-2,0,691,0],[2,-1,0,-2,596,0],[4,0,1,0,549,-1423],[0,0,4,0,537,-1117],
  [4,-1,0,0,520,-1571],[1,0,-2,0,-487,-1739],
];
// [D, M, M', F, Σb (1e-6 deg)]
const MOON_B: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [0,0,0,1,5128122],[0,0,1,1,280602],[0,0,1,-1,277693],[2,0,0,-1,173237],[2,0,-1,1,55413],
  [2,0,-1,-1,46271],[2,0,0,1,32573],[0,0,2,1,17198],[2,0,1,-1,9266],[0,0,2,-1,8822],
  [2,-1,0,-1,8216],[2,0,-2,-1,4324],[2,0,1,1,4200],[2,1,0,-1,-3359],[2,-1,-1,1,2463],
  [2,-1,0,1,2211],[2,-1,-1,-1,2065],[0,1,-1,-1,-1870],[4,0,-1,-1,1828],[0,1,0,1,-1794],
  [0,0,0,3,-1749],[0,1,-1,1,-1565],[1,0,0,1,-1491],[0,1,1,1,-1475],[0,1,1,-1,-1410],
  [0,1,0,-1,-1344],[1,0,0,-1,-1335],[0,0,3,1,1107],[4,0,0,-1,1021],[4,0,-1,1,833],
];

export function moonPosition(date: Date, geo: GeoPoint): BodyPosition {
  const T = centuries(julianDay(date));
  const Lp = norm360(218.3164477 + 481267.88123421 * T - 0.0015786 * T * T);
  const D = norm360(297.8501921 + 445267.1114034 * T - 0.0018819 * T * T);
  const M = norm360(357.5291092 + 35999.0502909 * T - 0.0001536 * T * T);
  const Mp = norm360(134.9633964 + 477198.8675055 * T + 0.0087414 * T * T);
  const F = norm360(93.272095 + 483202.0175233 * T - 0.0036539 * T * T);
  const A1 = norm360(119.75 + 131.849 * T);
  const A2 = norm360(53.09 + 479264.29 * T);
  const A3 = norm360(313.45 + 481266.484 * T);
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  const eFactor = (m: number) => (Math.abs(m) === 1 ? E : Math.abs(m) === 2 ? E * E : 1);

  let sl = 0, sr = 0, sb = 0;
  for (const [d, m, mp, f, l, r] of MOON_LR) {
    const arg = d * D + m * M + mp * Mp + f * F;
    const ef = eFactor(m);
    sl += l * ef * sind(arg);
    sr += r * ef * cosd(arg);
  }
  for (const [d, m, mp, f, b] of MOON_B) {
    sb += b * eFactor(m) * sind(d * D + m * M + mp * Mp + f * F);
  }
  sl += 3958 * sind(A1) + 1962 * sind(Lp - F) + 318 * sind(A2);
  sb += -2235 * sind(Lp) + 382 * sind(A3) + 175 * sind(A1 - F) + 175 * sind(A1 + F) + 127 * sind(Lp - Mp) - 115 * sind(Lp + Mp);

  const lon = norm360(Lp + sl / 1e6);
  const lat = sb / 1e6;
  const distanceKm = 385000.56 + sr / 1000;
  const eps = obliquity(T);
  const { ra, dec } = eclToEq(lon, lat, eps);
  const hz = equatorialToHorizontal(ra, dec, date, geo);
  // topocentric parallax (altitude only; adequate for rise/set and framing)
  const parallax = Math.asin(6378.14 / distanceKm) * R2D;
  const alt = hz.alt - parallax * cosd(hz.alt);
  return { ...hz, alt, ra, dec, distanceKm, eclipticLon: lon, eclipticLat: lat, parallactic: parallacticAngle(hz.hourAngle, dec, geo.lat) };
}

export interface MoonPhase {
  /** 0 = new, 0.25 = first quarter, 0.5 = full, 0.75 = last quarter */
  phase: number;
  /** illuminated fraction 0..1 */
  illumination: number;
  /** days since new moon (approx) */
  ageDays: number;
  waxing: boolean;
  name: string;
  /** position angle of the bright limb, degrees from celestial north through east */
  brightLimbAngle: number;
}

export function moonPhase(date: Date): MoonPhase {
  const geo = { lat: 0, lon: 0 };
  const sun = sunPosition(date, geo);
  const moon = moonPosition(date, geo);
  const cosPsi = sind(sun.dec) * sind(moon.dec) + cosd(sun.dec) * cosd(moon.dec) * cosd(sun.ra - moon.ra);
  const psi = Math.acos(Math.max(-1, Math.min(1, cosPsi))) * R2D;
  const i = Math.atan2(sun.distanceKm * sind(psi), moon.distanceKm - sun.distanceKm * cosd(psi)) * R2D;
  const illumination = (1 + cosd(i)) / 2;
  const elong = norm360(moon.eclipticLon - sun.eclipticLon); // 0..360
  const waxing = elong < 180;
  const phase = elong / 360;
  const ageDays = phase * 29.530588;
  const chi = Math.atan2(cosd(sun.dec) * sind(sun.ra - moon.ra), sind(sun.dec) * cosd(moon.dec) - cosd(sun.dec) * sind(moon.dec) * cosd(sun.ra - moon.ra)) * R2D;
  const names = ['New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous', 'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent'];
  const name = names[Math.floor(((phase * 8 + 0.5) % 8))] ?? 'New Moon';
  return { phase, illumination, ageDays, waxing, name, brightLimbAngle: norm360(chi) };
}

export interface RiseSet { rise: Date | null; set: Date | null }
/** Rise/set within [from, from+24h) by sampling altitude and refining by bisection. */
export function riseSet(body: 'sun' | 'moon', from: Date, geo: GeoPoint): RiseSet {
  const threshold = -0.833;
  const altAt = (t: number) => (body === 'sun' ? sunPosition(new Date(t), geo).alt : moonPosition(new Date(t), geo).alt) - threshold;
  const start = from.getTime();
  const step = 10 * 60000;
  let rise: Date | null = null, set: Date | null = null;
  let prev = altAt(start);
  for (let t = start + step; t <= start + 86400000; t += step) {
    const cur = altAt(t);
    if ((prev < 0) !== (cur < 0)) {
      let lo = t - step, hi = t;
      for (let k = 0; k < 20; k++) {
        const mid = (lo + hi) / 2;
        if ((altAt(mid) < 0) === (prev < 0)) lo = mid; else hi = mid;
      }
      const when = new Date((lo + hi) / 2);
      if (prev < 0 && !rise) rise = when;
      if (prev >= 0 && !set) set = when;
    }
    prev = cur;
  }
  return { rise, set };
}

export type DayPeriod = 'night' | 'morning' | 'day' | 'evening';
/** Classify using sun altitude and whether the sun is rising (before local solar noon). */
export function dayPeriod(sunAlt: number, rising: boolean): DayPeriod {
  if (sunAlt < -6) return 'night';
  if (sunAlt > 25) return 'day';
  return rising ? 'morning' : 'evening';
}

// --- location fallback ---------------------------------------------------
const TZ_CITIES: Record<string, [number, number]> = {
  'America/New_York': [40.7, -74], 'America/Chicago': [41.9, -87.6], 'America/Denver': [39.7, -105], 'America/Los_Angeles': [34, -118.2],
  'America/Phoenix': [33.4, -112], 'America/Anchorage': [61.2, -149.9], 'America/Toronto': [43.7, -79.4], 'America/Vancouver': [49.3, -123.1],
  'America/Mexico_City': [19.4, -99.1], 'America/Bogota': [4.7, -74.1], 'America/Lima': [-12, -77], 'America/Santiago': [-33.4, -70.6],
  'America/Sao_Paulo': [-23.5, -46.6], 'America/Argentina/Buenos_Aires': [-34.6, -58.4], 'America/Halifax': [44.6, -63.6],
  'Europe/London': [51.5, -0.1], 'Europe/Dublin': [53.3, -6.3], 'Europe/Lisbon': [38.7, -9.1], 'Europe/Paris': [48.9, 2.3], 'Europe/Berlin': [52.5, 13.4],
  'Europe/Madrid': [40.4, -3.7], 'Europe/Rome': [41.9, 12.5], 'Europe/Amsterdam': [52.4, 4.9], 'Europe/Stockholm': [59.3, 18.1], 'Europe/Oslo': [59.9, 10.8],
  'Europe/Helsinki': [60.2, 24.9], 'Europe/Warsaw': [52.2, 21], 'Europe/Athens': [38, 23.7], 'Europe/Istanbul': [41, 29], 'Europe/Moscow': [55.8, 37.6],
  'Europe/Kiev': [50.5, 30.5], 'Europe/Kyiv': [50.5, 30.5], 'Europe/Zurich': [47.4, 8.5], 'Europe/Vienna': [48.2, 16.4], 'Europe/Prague': [50.1, 14.4],
  'Africa/Cairo': [30, 31.2], 'Africa/Lagos': [6.5, 3.4], 'Africa/Nairobi': [-1.3, 36.8], 'Africa/Johannesburg': [-26.2, 28], 'Africa/Casablanca': [33.6, -7.6],
  'Asia/Dubai': [25.2, 55.3], 'Asia/Tehran': [35.7, 51.4], 'Asia/Karachi': [24.9, 67], 'Asia/Kolkata': [22.6, 88.4], 'Asia/Calcutta': [22.6, 88.4],
  'Asia/Dhaka': [23.8, 90.4], 'Asia/Bangkok': [13.8, 100.5], 'Asia/Jakarta': [-6.2, 106.8], 'Asia/Singapore': [1.35, 103.8], 'Asia/Hong_Kong': [22.3, 114.2],
  'Asia/Shanghai': [31.2, 121.5], 'Asia/Taipei': [25, 121.5], 'Asia/Seoul': [37.6, 127], 'Asia/Tokyo': [35.7, 139.7], 'Asia/Manila': [14.6, 121],
  'Asia/Jerusalem': [31.8, 35.2], 'Asia/Riyadh': [24.7, 46.7], 'Asia/Kathmandu': [27.7, 85.3],
  'Australia/Sydney': [-33.9, 151.2], 'Australia/Melbourne': [-37.8, 145], 'Australia/Brisbane': [-27.5, 153], 'Australia/Perth': [-31.95, 115.9],
  'Australia/Adelaide': [-34.9, 138.6], 'Pacific/Auckland': [-36.8, 174.8], 'Pacific/Honolulu': [21.3, -157.9],
};
const REGION_LAT: Record<string, number> = {
  America: 35, Europe: 50, Asia: 30, Africa: 5, Australia: -30, Pacific: -10, Atlantic: 35, Indian: -10, Antarctica: -75, Arctic: 75,
};
export interface GeoEstimate extends GeoPoint { source: 'timezone-city' | 'timezone-region' | 'offset-only' }
/** Rough location from the IANA timezone — used only when the user has not granted location. */
export function geoFromTimezone(timeZone: string | undefined, utcOffsetMinutes: number): GeoEstimate {
  const city = timeZone ? TZ_CITIES[timeZone] : undefined;
  if (city) return { lat: city[0], lon: city[1], source: 'timezone-city' };
  const lonFromOffset = Math.max(-180, Math.min(180, (utcOffsetMinutes / 60) * 15));
  const region = timeZone?.split('/')[0];
  const lat = region ? REGION_LAT[region] : undefined;
  if (lat !== undefined) return { lat, lon: lonFromOffset, source: 'timezone-region' };
  return { lat: 40, lon: lonFromOffset, source: 'offset-only' };
}

/** Round coordinates to ~11 km so stored/derived approximate locations are not precise. */
export const coarsenGeo = (g: GeoPoint): GeoPoint => ({ lat: Math.round(g.lat * 10) / 10, lon: Math.round(g.lon * 10) / 10 });

// --- sky orientation -------------------------------------------------------
/**
 * Column-major 3x3 matrix (as 9 numbers, row-major order of rows listed) mapping an equatorial unit vector
 * to the render world (x=east-ish, y=up, -z = direction of flight) given heading ψ (azimuth faced, degrees).
 * Returned row-major: world = M * eq.
 */
export function equatorialToWorldMatrix(lst: number, lat: number, headingDeg: number): number[] {
  // eq → (E,U,S):  E = y', U = x' cosφ + z' sinφ, S = x' sinφ − z' cosφ  with x' = x cosLST + y sinLST, y' = −x sinLST + y cosLST
  const cl = cosd(lst), sl = sind(lst), cp = cosd(lat), sp = sind(lat);
  // x' = [cl, sl, 0]; y' = [-sl, cl, 0]; z' = [0,0,1]
  const E = [-sl, cl, 0];
  const U = [cp * cl, cp * sl, sp];
  const S = [sp * cl, sp * sl, -cp];
  // rotate about Y by ψ:  x2 = x cosψ + z sinψ ; z2 = −x sinψ + z cosψ
  const c = cosd(headingDeg), s = sind(headingDeg);
  const X = E.map((e, i) => e * c + (S[i] as number) * s);
  const Z = E.map((e, i) => -e * s + (S[i] as number) * c);
  return [...X, ...U, ...Z];
}

/** Direction vector in the render world for an alt/az (degrees) given heading. */
export function altAzToWorld(alt: number, az: number, headingDeg: number): [number, number, number] {
  const a = (az - headingDeg) * D2R;
  const h = alt * D2R;
  // az' = 0 → −z (forward), az' = 90 → +x (right)
  return [Math.sin(a) * Math.cos(h), Math.sin(h), -Math.cos(a) * Math.cos(h)];
}

/** J2000 equatorial → galactic rotation matrix rows (galactic xyz = M * eq xyz). */
export const EQ_TO_GALACTIC: readonly number[] = [
  -0.0548755604, -0.8734370902, -0.4838350155,
  0.4941094279, -0.4448296300, 0.7469822445,
  -0.8676661490, -0.1980763734, 0.4559837762,
];
