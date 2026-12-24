/** The Ku user downlink budget (ADR-017): what one beam carries on a link, from the satellite's elevation, its slant
 * range and the rain at the place, relative to the clear-sky beam overhead. It replaces "every beam carries its
 * ceiling" with the physics that decides the modulation:
 *
 *   EIRP      the filed constant power-flux density at the ground (−122 dBW/m²/MHz, FCC 2016), so the satellite
 *             transmits more for a longer path, up to 36.7 dBW per beam
 *   path      free-space loss at 11.7 GHz, plus gas and cloud (0.24 dB at zenith, by 1/sin el) and rain (ITU-R P.618)
 *   terminal  G/T 9.5 dB/K at boresight, losing 10·0.7·log10(sin el) to scan (fits the filed 33.2 → 30.6 dBi), and
 *             rain's own sky noise
 *   coding    the DVB-S2X ladder with a 1 dB implementation margin, on the measured 228.9 Msym/s per 240 MHz channel
 *
 * Calibrated on nothing else, the chain gives 704 Mbps per beam at zenith in clear sky, which is Puchol's 700 Mbps:
 * the ceiling is the clear-sky overhead case. A link's factor is its rate over that one, so the assumption set's beam
 * rate keeps its meaning. */

const RS_MSYM = 228.9;
const PFD_DBW_M2_MHZ = -122;
const BW_MHZ = 240;
const EIRP_MAX_DBW = 36.7;
const FREQ_GHZ = 11.7;
const GT0_DB = 9.5;
const SCAN_N = 0.7;
const T_SYS_K = 250;
const CLEAR_ZENITH_DB = 0.24;
const IMPL_DB = 1;
const BOLTZMANN_DB = -228.6;

/** DVB-S2/S2X (EN 302 307-1 Table 13, -2 Table 20a): spectral efficiency (bit/symbol) and ideal Es/N0 (dB). */
const MODCOD: [number, number][] = [
  [0.49, -2.35],
  [0.989, 1.0],
  [1.487, 4.03],
  [1.981, 6.62],
  [2.479, 9.35],
  [2.967, 10.21],
  [3.077, 10.65],
  [3.703, 12.73],
  [3.952, 13.64],
  [4.735, 15.87],
  [4.937, 16.55],
  [5.593, 18.59],
  [5.901, 19.57],
];

const log10 = Math.log10;
const DEG = Math.PI / 180;

/** Es/N0 (dB) of a beam at elevation el (degrees), slant range (km), with rain attenuation rainDb. */
export function esN0(elDeg: number, rangeKm: number, rainDb = 0): number {
  const s = Math.max(Math.sin(elDeg * DEG), 0.05);
  const spread = 10 * log10(4 * Math.PI * (rangeKm * 1e3) ** 2);
  const eirp = Math.min(EIRP_MAX_DBW, PFD_DBW_M2_MHZ + 10 * log10(BW_MHZ) + spread);
  const fspl = 20 * log10(rangeKm) + 20 * log10(FREQ_GHZ) + 92.45;
  const gt = GT0_DB + 10 * SCAN_N * log10(s);
  const skyNoise = 10 * log10((T_SYS_K + 275 * (1 - 10 ** (-rainDb / 10))) / T_SYS_K);
  const cn0 = eirp - fspl - CLEAR_ZENITH_DB / s - rainDb + gt - skyNoise - BOLTZMANN_DB;
  return cn0 - 10 * log10(RS_MSYM * 1e6);
}

/** Mbps one beam carries at that Es/N0: the highest code it closes with the margin, 0 below the lowest. */
export function beamMbps(es: number): number {
  let eta = 0;
  for (const [e, t] of MODCOD) if (es >= t + IMPL_DB) eta = e;
  return eta * RS_MSYM;
}

/** The clear-sky beam overhead at 550 km, the reference every factor divides by (704 Mbps). */
export const REFERENCE_MBPS = beamMbps(esN0(90, 550));

/** A link's rate over the clear-sky overhead rate, at most 1 (the assumption set's beam ceiling stays the ceiling). */
export function linkFactor(elDeg: number, rangeKm: number, rainDb = 0): number {
  return Math.min(1, beamMbps(esN0(elDeg, rangeKm, rainDb)) / REFERENCE_MBPS);
}

/** The rain grid (`rain-ku.json` + `rain-ku.bin`): attenuation exceeded for p % of the year by place and elevation. */
export interface RainGrid {
  lat0: number;
  lon0: number;
  stepDeg: number;
  rows: number;
  cols: number;
  pPercent: number[];
  elevationsDeg: number[];
  dbPerStep: number;
  data: Uint8Array;
}

/** Rain attenuation (dB) at a place and elevation, exceeded for p % of the year; 0 outside the grid or for another p. */
export function rainDb(g: RainGrid, p: number, lat: number, lon: number, elDeg: number): number {
  const pi = g.pPercent.indexOf(p);
  const row = Math.floor((lat - g.lat0) / g.stepDeg);
  if (pi < 0 || row < 0 || row >= g.rows) return 0;
  const col = (((Math.floor((lon - g.lon0) / g.stepDeg) % g.cols) + g.cols) % g.cols) | 0;
  const els = g.elevationsDeg;
  const at = (e: number) => g.data[((pi * els.length + e) * g.rows + row) * g.cols + col]! * g.dbPerStep;
  if (elDeg <= els[0]!) return at(0);
  for (let e = 1; e < els.length; e++)
    if (elDeg <= els[e]!) {
      const t = (elDeg - els[e - 1]!) / (els[e]! - els[e - 1]!);
      return at(e - 1) * (1 - t) + at(e) * t;
    }
  return at(els.length - 1);
}

/** The weather a run assumes: clear sky, or each place's rain exceeded for p % of the year (0.1 or 0.01). */
export interface Weather {
  rain: RainGrid | null;
  p: number | null;
}

/** A link's rate factor in a run, or 0 when the link does not close (the link is then dropped). */
export function linkRateFor(w: Weather, lat: number, lon: number, elDeg: number, rangeKm: number): number {
  const rain = w.rain && w.p !== null ? rainDb(w.rain, w.p, lat, lon, elDeg) : 0;
  return linkFactor(elDeg, rangeKm, rain);
}
