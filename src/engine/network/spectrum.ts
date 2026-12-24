/** Filed gateway spectrum (ADR-016 §5): how much Ka uplink (27.5–30.0 GHz, the gateway-to-satellite direction that
 * carries users' downlink traffic) a site's FCC filing lists, merged across overlapping ranges, optionally without
 * 27.5–28.35 GHz, where the US gives terrestrial 5G (UMFUS) priority and satellite earth stations are secondary. */
export interface FiledRange {
  direction: 'up' | 'down' | 'both';
  lowGHz: number;
  highGHz: number;
}

export const KA_UP_GHZ: [number, number] = [27.5, 30.0];
export const UMFUS_GHZ: [number, number] = [27.5, 28.35];

/** Filed Ka uplink in GHz, or undefined when the filing lists none (then the site is assumed to have the full plan). */
export function filedKaUplinkGHz(ranges: readonly FiledRange[] | undefined, withoutUmfus = false): number | undefined {
  const lo = withoutUmfus ? UMFUS_GHZ[1] : KA_UP_GHZ[0];
  const all = (ranges ?? [])
    .filter((r) => r.direction !== 'down' && r.highGHz > KA_UP_GHZ[0] && r.lowGHz < KA_UP_GHZ[1])
    .map((r) => [Math.max(r.lowGHz, KA_UP_GHZ[0]), Math.min(r.highGHz, KA_UP_GHZ[1])] as [number, number]);
  if (!all.length) return undefined;
  const clipped = all
    .map(([a, b]) => [Math.max(a, lo), b] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0,
    end = -Infinity;
  for (const [a, b] of clipped) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return Math.round(total * 1e6) / 1e6;
}
