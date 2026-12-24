import { describe, expect, it } from 'vitest';
import { cellArea, latLngToCell } from 'h3-js';
import { homeCellRings, HOME_CELL_RES } from '../src/scene/home-cell';

describe("the place's cell", () => {
  it('is the res-5 hexagon containing the place, about 252 km², with two rings of neighbours (18)', () => {
    const h = homeCellRings(37.4937, -121.9441); // Fremont, CA
    expect(h.id).toBe(latLngToCell(37.4937, -121.9441, HOME_CELL_RES));
    expect(h.own).toHaveLength(6);
    expect(h.ring).toHaveLength(18);
    const km2 = cellArea(h.id, 'km2');
    expect(km2).toBeGreaterThan(150); // res-5 cells range around the 252 km² average
    expect(km2).toBeLessThan(400);
  });
});
