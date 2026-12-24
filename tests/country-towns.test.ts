import { describe, expect, it, vi } from 'vitest';
import { cellToParent, getResolution, latLngToCell } from 'h3-js';
import { areasNear, decodeTowns, poll, townParts, townPeople } from '../src/app/country-towns';

describe('town-scale parts', () => {
  // two areas: the first with parts at positions 3 and 40, the second with none
  const buf = Uint8Array.from([2, 3, 64, 40, 96, 0]).buffer;
  const h3 = [latLngToCell(51.5, -0.1, 5), latLngToCell(52.5, -1.9, 5)];
  it('decodes per area, in the file’s order', () => {
    const t = decodeTowns(buf, 2);
    expect(Array.from(t.start)).toEqual([0, 2, 2]);
    expect(Array.from(t.pos)).toEqual([3, 40]);
    expect(townPeople(t.q[0]!)).toBeCloseTo(99, 0); // 32 · log10(100) = 64
  });
  it('turns positions into resolution-7 children of their area', () => {
    const { parts, area } = townParts({ h3 }, decodeTowns(buf, 2), [0, 1]);
    expect(parts).toHaveLength(2);
    expect(area).toEqual([0, 0]);
    for (const p of parts) expect(p.boundary.length).toBeGreaterThanOrEqual(5);
    const centre = parts[0]!.boundary.reduce((a, [la, lo]) => [a[0] + la / 6, a[1] + lo / 6], [0, 0]);
    const cell = latLngToCell(centre[0], centre[1], 7);
    expect(getResolution(cell)).toBe(7);
    expect(cellToParent(cell, 5)).toBe(h3[0]);
  });
  it('finds the areas within a radius of the view', () => {
    const cells = { lat: [51.5, 52.5, 48.9], lon: [-0.1, -1.9, 2.35] };
    expect(areasNear(cells, 51.5, -0.1, 50)).toEqual([0]);
    expect(areasNear(cells, 51.5, -0.1, 200)).toEqual([0, 1]);
    expect(areasNear(cells, 51.5, -0.1, 400)).toEqual([0, 1, 2]);
  });
});

it('polls only between start and stop, with one timer however often it is started', () => {
  vi.useFakeTimers();
  try {
    const task = vi.fn();
    const p = poll(task, 500);
    vi.advanceTimersByTime(2000);
    expect(task).toHaveBeenCalledTimes(0);
    p.start();
    p.start();
    vi.advanceTimersByTime(1600);
    expect(task).toHaveBeenCalledTimes(3);
    p.stop();
    vi.advanceTimersByTime(5000);
    expect(task).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
