/** Orbital shells from the live elements: satellites grouped
 * by inclination, with the altitude distribution of each group from the mean motion. Nothing here comes from a
 * filing; the census is what the elements say today, so raising and lowering satellites show up as the tails. */
import type { Fleet } from './fleet/format';

const MU = 398600.4418; // km³/s²
const R_E = 6378.137;

export interface Shell {
  /** inclination rounded to 0.1° */
  inclDeg: number;
  count: number;
  altMedianKm: number;
  altP10Km: number;
  altP90Km: number;
  /** satellites more than 40 km below the median: raising, or lowering, or decaying */
  belowBand: number;
  indices: number[];
}

/** Mean altitude from the mean motion (rad/min, as stored): a = (μ / n²)^(1/3) − R⊕. */
export function altitudeFromMeanMotion(noKozaiRadPerMin: number): number {
  const n = noKozaiRadPerMin / 60; // rad/s
  return Math.cbrt(MU / (n * n)) - R_E;
}

export function shellsOf(fleet: Fleet, minCount = 20): Shell[] {
  const groups = new Map<number, number[]>();
  for (let i = 0; i < fleet.count; i++) {
    const incl = Math.round(((fleet.inclo[i]! * 180) / Math.PI) * 10) / 10;
    (groups.get(incl) ?? groups.set(incl, []).get(incl)!).push(i);
  }
  const shells: Shell[] = [];
  for (const [inclDeg, indices] of groups) {
    if (indices.length < minCount) continue;
    const alts = indices.map((i) => altitudeFromMeanMotion(fleet.noKozai[i]!)).sort((a, b) => a - b);
    const q = (p: number) => alts[Math.min(alts.length - 1, Math.floor(p * alts.length))]!;
    const median = q(0.5);
    shells.push({
      inclDeg,
      count: indices.length,
      altMedianKm: Math.round(median),
      altP10Km: Math.round(q(0.1)),
      altP90Km: Math.round(q(0.9)),
      belowBand: alts.filter((a) => a < median - 40).length,
      indices,
    });
  }
  return shells.sort((a, b) => b.count - a.count);
}
