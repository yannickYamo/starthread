/** Ballistic decay of a circular orbit (the Lowering's "decay time"). An exponential atmosphere in
 * layers (Vallado, Fundamentals of Astrodynamics, table 8-4, a mean solar condition) scaled by a solar-activity
 * factor, and da/dt = −ρ (C_D A / m) √(μ a). Absolute lifetimes depend on the ballistic coefficient and the Sun, both
 * assumptions; the ratio between two altitudes under the same assumptions is the robust number, and it is the one
 * checked against SpaceX's statement about the 2026 lowering. */

const MU = 398600.4418e9; // m³/s²
const R_E = 6378137; // m

/** [base altitude km, density kg/m³, scale height km] */
export const LAYERS: [number, number, number][] = [
  [150, 2.07e-9, 22.523],
  [180, 5.464e-10, 29.74],
  [200, 2.789e-10, 37.105],
  [250, 7.248e-11, 45.546],
  [300, 2.418e-11, 53.628],
  [350, 9.518e-12, 53.298],
  [400, 3.725e-12, 58.515],
  [450, 1.585e-12, 60.828],
  [500, 6.967e-13, 63.822],
  [600, 1.454e-13, 71.835],
  [700, 3.614e-14, 88.667],
];

const K_B = 1.380649e-23;
const AMU = 1.66053907e-27;

/** Above 300 km the thermosphere is close to isothermal at the exospheric temperature T∞ and atomic oxygen dominates,
 * so the scale height is H = k T∞ / (m_O g). T∞ is about 650 K near solar minimum and 1,000 K or more at mean and
 * high activity; the table's 500-600 km scale heights (64-72 km) correspond to roughly 1,000-1,100 K. */
export function thermosphereScaleHeightKm(exosphereK: number, altKm: number): number {
  const g = 9.80665 * (R_E / (R_E + altKm * 1000)) ** 2;
  return (K_B * exosphereK) / (16 * AMU * g) / 1000;
}

export function density(altKm: number, solarFactor = 1, exosphereK?: number): number {
  if (exosphereK !== undefined && altKm > 300) {
    // integrate the isothermal profile from the table's 300 km value
    const base = density(300, solarFactor);
    let ln = 0;
    for (let h = 300; h < altKm; h += 5) ln -= Math.min(5, altKm - h) / thermosphereScaleHeightKm(exosphereK, h + 2.5);
    return base * Math.exp(ln);
  }
  let layer = LAYERS[0]!;
  for (const l of LAYERS) if (altKm >= l[0]) layer = l;
  return solarFactor * layer[1] * Math.exp(-(altKm - layer[0]) / layer[2]);
}

export interface DecayAssumptions {
  /** C_D A / m in m²/kg */
  ballisticM2PerKg: number;
  /** multiplies the mean-condition density: about 0.3 near solar minimum, 2-4 near maximum at 500 km */
  solarFactor: number;
  /** when set, an isothermal thermosphere at this exospheric temperature (K) above 300 km instead of the table */
  exosphereK?: number;
}

/** Days for a circular orbit to fall from `fromKm` to `toKm` (default 150 km, where re-entry follows within days). */
export function decayDays(fromKm: number, a: DecayAssumptions, toKm = 150): number {
  let h = fromKm;
  let t = 0;
  while (h > toKm) {
    const r = R_E + h * 1000;
    const dadt = -density(h, a.solarFactor, a.exosphereK) * a.ballisticM2PerKg * Math.sqrt(MU * r); // m/s
    // step so that one step lowers the orbit by at most 1 km
    const dt = Math.min(86400 * 5, 1000 / Math.max(1e-12, -dadt));
    h += (dadt * dt) / 1000;
    t += dt;
    if (t > 86400 * 365 * 200) return Infinity;
  }
  return t / 86400;
}
