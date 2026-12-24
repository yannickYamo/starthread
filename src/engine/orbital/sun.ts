/** Low-precision solar position (about 1°), enough for a truthful terminator. Returns a unit vector in ECEF. */
import { gmst } from './frames';

export function sunDirectionEcef(date: Date): [number, number, number] {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (((280.46 + 0.9856474 * n) % 360) + 360) % 360; // mean longitude, deg
  const g = (((((357.528 + 0.9856003 * n) % 360) + 360) % 360) * Math.PI) / 180; // mean anomaly
  const lambda = ((L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * Math.PI) / 180; // ecliptic longitude
  const eps = ((23.439 - 0.0000004 * n) * Math.PI) / 180; // obliquity
  const x = Math.cos(lambda),
    y = Math.cos(eps) * Math.sin(lambda),
    z = Math.sin(eps) * Math.sin(lambda); // ECI unit vector
  const theta = gmst(jd);
  const c = Math.cos(theta),
    s = Math.sin(theta);
  return [c * x + s * y, -s * x + c * y, z];
}
