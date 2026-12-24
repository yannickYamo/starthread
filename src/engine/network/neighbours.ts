/** Exact nearest neighbours in ECEF. Once x separation exceeds the current
 * radius, every remaining point in that direction is farther away. Equal
 * distances retain problem order, including at the search boundary. */
export function neighbourSearch(positions: Float32Array, indices: number[], count: number, range: number) {
  const offsets = indices.map((i) => 6 * i);
  const x = offsets.map((k) => positions[k]!);
  const order = indices.map((_, i) => i).sort((a, b) => x[a]! - x[b]!);
  const rank = new Int32Array(order.length);
  order.forEach((v, i) => {
    rank[v] = i;
  });
  return (u: number) => {
    const best: { v: number; d2: number }[] = [];
    if (count <= 0) return best;
    const k = offsets[u]!,
      y = positions[k + 1]!,
      z = positions[k + 2]!;
    let radius2 = range * range;
    let left = rank[u]! - 1,
      right = left + 2;
    while (left >= 0 || right < order.length) {
      const dxLeft = left < 0 ? Infinity : x[u]! - x[order[left]!]!;
      const dxRight = right >= order.length ? Infinity : x[order[right]!]! - x[u]!;
      const dx = Math.min(dxLeft, dxRight);
      if (dx * dx > radius2) break;
      const v = order[dxLeft <= dxRight ? left-- : right++]!;
      const offset = offsets[v]!;
      const dy = positions[offset + 1]! - y,
        dz = positions[offset + 2]! - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > radius2) continue;
      best.push({ v, d2 });
      best.sort((a, b) => a.d2 - b.d2 || a.v - b.v);
      if (best.length > count) best.pop();
      if (best.length === count) radius2 = best[count - 1]!.d2;
    }
    return best;
  };
}
