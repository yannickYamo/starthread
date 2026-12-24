import { site } from './geometry';

// Compare the projection on local up with sin(mask) × range. No azimuth or inverse trig is needed.
export function feederLinks(
  gateways: { lat: number; lon: number }[],
  indices: number[],
  positions: Float32Array,
  mask: number,
) {
  const sites = gateways.map((g) => site(g.lat, g.lon));
  const limit = Math.sin((mask * Math.PI) / 180);
  const links = new Uint8Array(indices.length * sites.length);
  indices.forEach((index, s) => {
    const offset = index * 6,
      x = positions[offset]!,
      y = positions[offset + 1]!,
      z = positions[offset + 2]!;
    for (let g = 0; g < sites.length; g++) {
      const { o, up } = sites[g]!;
      const dx = x - o[0],
        dy = y - o[1],
        dz = z - o[2];
      const vertical = dx * up[0] + dy * up[1] + dz * up[2];
      if (vertical < 0 && limit >= 0) continue;
      const range = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (range > 0 && vertical >= limit * range) links[s * sites.length + g] = 1;
    }
  });
  return links;
}
