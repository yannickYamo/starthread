/** Illustrative residential and office load at local solar time, sampled every 15 minutes. */
export const INTERVAL = 900000;
export type Mix = { residential: number; enterprise: number; maritime: number; aviation: number };
export function totalLoad(m: Mix): number {
  return m.residential + m.enterprise + m.maritime + m.aviation;
}
export const quarter = (ms: number) => Math.floor(ms / INTERVAL) * INTERVAL;

export function fixedLoad(peak: number, lon: number, ms: number): Mix {
  const h = (((quarter(ms) / 3600000 + lon / 15) % 24) + 24) % 24;
  const peakAt = (hour: number) => 0.5 + 0.5 * Math.cos(((h - hour) * Math.PI) / 12);
  return {
    residential: peak * 0.8 * (0.15 + 0.85 * peakAt(20) ** 2),
    enterprise: peak * 0.2 * (0.2 + 0.8 * peakAt(13) ** 3),
    maritime: 0,
    aviation: 0,
  };
}
