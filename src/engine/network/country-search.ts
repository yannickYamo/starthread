/** The footprint search of a country run: candidate places bucketed on a 2° grid, and the buckets a satellite can see. */
const DEG = Math.PI / 180;
const R = 6371.0088;
const BUCKET_DEG = 2;

/** The candidate cells bucketed on a 2° grid for the footprint search. */
export function bucketCells(lat: number[], lon: number[]): Map<number, number[]> {
  const grid = new Map<number, number[]>();
  lat.forEach((la, c) => {
    const key = Math.floor((la + 90) / BUCKET_DEG) * 1000 + Math.floor((lon[c]! + 180) / BUCKET_DEG);
    let b = grid.get(key);
    if (!b) grid.set(key, (b = []));
    b.push(c);
  });
  return grid;
}

/** Visit the cells possibly under a satellite: the buckets within its footprint's central angle (plus one bucket of margin). */
export function cellsNear(
  grid: Map<number, number[]>,
  r: Float32Array,
  k: number,
  maskDeg: number,
  visit: (c: number) => void,
): void {
  const x = r[k]!,
    y = r[k + 1]!,
    z = r[k + 2]!;
  const rs = Math.hypot(x, y, z);
  const lat = Math.asin(z / rs) / DEG,
    lon = Math.atan2(y, x) / DEG;
  const m = maskDeg * DEG;
  const lambda = (Math.acos((R * Math.cos(m)) / rs) - m) / DEG + BUCKET_DEG;
  const r0 = Math.floor((Math.max(-90, lat - lambda) + 90) / BUCKET_DEG),
    r1 = Math.floor((Math.min(89.999, lat + lambda) + 90) / BUCKET_DEG);
  const polar = Math.abs(lat) + lambda >= 89;
  const dLon = polar ? 180 : lambda / Math.cos(lat * DEG);
  const nCols = 360 / BUCKET_DEG;
  for (let row = r0; row <= r1; row++) {
    const c0 = Math.floor((lon - dLon + 180) / BUCKET_DEG),
      c1 = Math.floor((lon + dLon + 180) / BUCKET_DEG);
    const span = Math.min(c1 - c0, nCols - 1);
    for (let j = 0; j <= span; j++) {
      const col = (((c0 + j) % nCols) + nCols) % nCols;
      const b = grid.get(row * 1000 + col);
      if (b) for (const c of b) visit(c);
    }
  }
}
