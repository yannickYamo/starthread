import { it, expect, vi } from 'vitest';
import { SimClock } from '../src/engine/clock';
import { observerEcef, lookAngles, type Vec3 } from '../src/engine/orbital/frames';
import { feederLinks } from '../src/engine/network/feeder-links';
import { preferred } from '../src/engine/slot';

it('matches full look angles for reordered satellites across the date line and poles', () => {
  const sites = [
    { lat: 89, lon: 179 },
    { lat: 0, lon: -179 },
    { lat: -50, lon: 20 },
  ];
  const positions = new Float32Array(6 * 36);
  for (let i = 0; i < 36; i++) positions.set(observerEcef(85 - 5 * i, 180 - 10 * i, 550), i * 6);
  const indices = Array.from({ length: 36 }, (_, i) => 35 - i);
  for (const mask of [0, 10, 25, 45]) {
    const expected = indices.flatMap((i) =>
      sites.map((g) =>
        Number(lookAngles(g.lat, g.lon, Array.from(positions.slice(6 * i, 6 * i + 3)) as Vec3).el >= mask),
      ),
    );
    expect(Array.from(feederLinks(sites, indices, positions, mask))).toEqual(expected);
  }
});

it('uses the replay timeline after reset and never identifies it as live', () => {
  vi.useFakeTimers();
  try {
    const clock = new SimClock(),
      start = Date.UTC(2026, 9, 14);
    vi.setSystemTime(start + 70 * 86400000);
    clock.useReplay(start);
    clock.setOffset(3600000);
    expect(clock.now()).toBe(start + 3600000);
    vi.advanceTimersByTime(1000);
    clock.live();
    expect(clock.now()).toBe(start + 1000);
    expect(clock.isLive).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it('allows an allocated satellite beyond the first 32 to win', () => {
  const sky = Array.from({ length: 60 }, (_, i) => ({ i, stable: true }));
  expect(preferred(sky, 0, { time: 0, satellites: [57] })).toBe(57);
});
