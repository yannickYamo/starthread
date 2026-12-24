/** A bigger or smaller fleet for a country run (Puchol's open question: would more satellites fix the places that
 * run out?). Thinning keeps a deterministic, evenly spread subset. Growing adds, for some satellites, a twin on the
 * same orbit at another phase: same altitude, inclination and plane, so the fleet's density by latitude is kept and
 * only its count changes. The twin's phase comes from a golden-ratio sequence, so twins do not bunch up.
 *
 * Positions and velocities are ECEF (km, km/s), six floats per satellite, NaN rows skipped. The rotation happens in
 * the inertial frame (velocity plus Earth's rotation), the only frame where the orbit is a fixed plane. */
import { OMEGA_EARTH } from '../orbital/frames';

const PHI = (Math.sqrt(5) - 1) / 2;
const frac = (x: number) => x - Math.floor(x);

/** Whether satellite i is kept (factor < 1) or twinned (the fractional part above 1). */
const pick = (i: number, f: number) => frac((i + 1) * PHI) < f;

/** Rotate (r, v) by angle t about the orbit normal; writes six floats at out[o]. */
function rotateInPlane(p: Float32Array, k: number, t: number, out: Float32Array, o: number): void {
  const rx = p[k]!,
    ry = p[k + 1]!,
    rz = p[k + 2]!;
  // inertial velocity: ECEF velocity plus ω × r
  const vx = p[k + 3]! - OMEGA_EARTH * ry,
    vy = p[k + 4]! + OMEGA_EARTH * rx,
    vz = p[k + 5]!;
  let hx = ry * vz - rz * vy,
    hy = rz * vx - rx * vz,
    hz = rx * vy - ry * vx;
  const hn = Math.hypot(hx, hy, hz);
  hx /= hn;
  hy /= hn;
  hz /= hn;
  const c = Math.cos(t),
    s = Math.sin(t);
  // Rodrigues about a unit axis perpendicular to both vectors: v' = v cos t + (h × v) sin t
  const rot = (x: number, y: number, z: number): [number, number, number] => [
    x * c + (hy * z - hz * y) * s,
    y * c + (hz * x - hx * z) * s,
    z * c + (hx * y - hy * x) * s,
  ];
  const [ax, ay, az] = rot(rx, ry, rz);
  const [bx, by, bz] = rot(vx, vy, vz);
  out.set([ax, ay, az, bx + OMEGA_EARTH * ay, by - OMEGA_EARTH * ax, bz], o);
}

/** The fleet at `factor` times its size (0 < factor ≤ 2): the satellites kept, then the twins. */
export function scaleFleet(
  positions: Float32Array,
  count: number,
  factor: number,
): { positions: Float32Array; count: number } {
  if (factor === 1) return { positions, count };
  const keep: number[] = [],
    twin: number[] = [];
  for (let i = 0; i < count; i++) {
    if (Number.isNaN(positions[i * 6]!)) continue;
    if (factor >= 1 || pick(i, factor)) keep.push(i);
    if (factor > 1 && pick(i, factor - 1)) twin.push(i);
  }
  const out = new Float32Array((keep.length + twin.length) * 6);
  keep.forEach((i, j) => out.set(positions.subarray(i * 6, i * 6 + 6), j * 6));
  twin.forEach((i, j) => {
    // a phase between 30° and 330° from the original, so a twin never sits on top of it
    const t = ((30 + 300 * frac((i + 1) * PHI * PHI)) * Math.PI) / 180;
    rotateInPlane(positions, i * 6, t, out, (keep.length + j) * 6);
  });
  return { positions: out, count: keep.length + twin.length };
}
