/** How long each satellite stays above a place's elevation mask, in whole 15 s slots. The forecast and the live view
 * both read it, so they agree on which satellites are stable through a slot and which stable satellite stays longest. */
import { OMEGA_EARTH, lookAngles, type Vec3 } from '../orbital/frames';
import { SLOT_MS } from '../slot';

const MU = 398600.4418; // km³/s²
/** Ten minutes: a pass above 10° lasts about nine. */
export const STAY_HORIZON = 40;

function gravity(r: Vec3): Vec3 {
  const k = -MU / Math.hypot(r[0], r[1], r[2]) ** 3;
  return [k * r[0], k * r[1], k * r[2]];
}

/** One velocity-Verlet step of two-body motion in the inertial frame; error is metres per slot at LEO. */
function step(r: Vec3, v: Vec3, h: number): void {
  const a = gravity(r);
  for (let k = 0; k < 3; k++) r[k] = r[k]! + v[k]! * h + 0.5 * a[k]! * h * h;
  const b = gravity(r);
  for (let k = 0; k < 3; k++) v[k] = v[k]! + 0.5 * (a[k]! + b[k]!) * h;
}

/** Slots a satellite at Earth-fixed `r` (km) and `v` (km/s) stays at or above the mask; 0 when it sets within the next. */
function stay(place: { lat: number; lon: number }, maskDeg: number, r: Vec3, v: Vec3): number {
  // Inertial axes that coincide with the Earth-fixed ones now: the velocity regains ω × r.
  v[0] -= OMEGA_EARTH * r[1];
  v[1] += OMEGA_EARTH * r[0];
  const h = SLOT_MS / 1000;
  for (let n = 1; n <= STAY_HORIZON; n++) {
    step(r, v, h);
    const c = Math.cos(OMEGA_EARTH * n * h),
      s = Math.sin(OMEGA_EARTH * n * h);
    const fixed: Vec3 = [c * r[0] + s * r[1], -s * r[0] + c * r[1], r[2]];
    if (lookAngles(place.lat, place.lon, fixed).el < maskDeg) return n - 1;
  }
  return STAY_HORIZON;
}

/** Every satellite at or above the mask now, with the whole slots it stays there (capped at `STAY_HORIZON`).
 * `positions` holds six numbers per satellite: Earth-fixed position (km) and velocity (km/s). */
export function staySlots(
  positions: Float32Array,
  count: number,
  place: { lat: number; lon: number },
  maskDeg: number,
): Map<number, number> {
  const out = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const at = (k: number) => positions[i * 6 + k]!;
    const r: Vec3 = [at(0), at(1), at(2)];
    if (Number.isNaN(r[0]) || Number.isNaN(at(3))) continue;
    if (lookAngles(place.lat, place.lon, r).el < maskDeg) continue;
    out.set(i, stay(place, maskDeg, r, [at(3), at(4), at(5)]));
  }
  return out;
}
