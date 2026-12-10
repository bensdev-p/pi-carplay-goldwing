/**
 * Offline sun position / sunrise-sunset from standard low-precision astronomical
 * formulas (accurate to a minute or two, which is plenty for dimming a display).
 */
const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
const J1970 = 2440588;
const J2000 = 2451545;
const OBLIQUITY = RAD * 23.4397;

const toDays = (ms: number) => ms / DAY_MS - 0.5 + J1970 - J2000;
const fromJulian = (j: number) => (j + 0.5 - J1970) * DAY_MS;
const meanAnomaly = (d: number) => RAD * (357.5291 + 0.98560028 * d);
const eclipticLongitude = (M: number) =>
  M + RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + RAD * 102.9372 + Math.PI;
const declination = (L: number) => Math.asin(Math.sin(OBLIQUITY) * Math.sin(L));
const rightAscension = (L: number) => Math.atan2(Math.sin(L) * Math.cos(OBLIQUITY), Math.cos(L));

/** Sun altitude above the horizon in degrees. */
export function sunAltitude(ms: number, lat: number, lon: number): number {
  const d = toDays(ms);
  const M = meanAnomaly(d);
  const L = eclipticLongitude(M);
  const dec = declination(L);
  const ra = rightAscension(L);
  const siderealTime = RAD * (280.16 + 360.9856235 * d) - RAD * -lon;
  const H = siderealTime - ra;
  const phi = RAD * lat;
  return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H)) / RAD;
}

export interface SunTimes {
  sunrise: number; // epoch ms (NaN during polar day/night)
  sunset: number;
  noon: number;
}

/** Sunrise/sunset (sun's upper limb at -0.833°) for the solar day nearest `ms`. */
export function sunTimes(ms: number, lat: number, lon: number, altitudeDeg = -0.833): SunTimes {
  const lw = RAD * -lon;
  const phi = RAD * lat;
  const d = toDays(ms);
  const n = Math.round(d - 0.0009 - lw / (2 * Math.PI));
  const ds = 0.0009 + lw / (2 * Math.PI) + n;
  const M = meanAnomaly(ds);
  const L = eclipticLongitude(M);
  const dec = declination(L);
  const jNoon = J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const cosW = (Math.sin(RAD * altitudeDeg) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
  const w = Math.acos(cosW); // NaN if never rises/sets
  const jSet = J2000 + (0.0009 + (w + lw) / (2 * Math.PI) + n) + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const jRise = jNoon - (jSet - jNoon);
  return { sunrise: fromJulian(jRise), sunset: fromJulian(jSet), noon: fromJulian(jNoon) };
}

/** True when the sun is far enough down that the display should be in night mode. */
export function isNight(ms: number, lat: number, lon: number, thresholdDeg = -2): boolean {
  return sunAltitude(ms, lat, lon) < thresholdDeg;
}
