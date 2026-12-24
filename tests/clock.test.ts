import { describe, it, expect, vi } from 'vitest';
import { SimClock, SCRUB_LIMIT_MS } from '../src/engine/clock';

describe('the simulation clock', () => {
  it('is live by default, scrubs within three days, and clamps beyond', () => {
    const c = new SimClock();
    expect(c.isLive).toBe(true);
    c.setOffset(2 * 3600_000);
    expect(c.isLive).toBe(false);
    expect(c.offset).toBeGreaterThan(2 * 3600_000 - 50);
    c.setOffset(10 * SCRUB_LIMIT_MS);
    expect(c.offset).toBeLessThanOrEqual(SCRUB_LIMIT_MS + 50);
    c.live();
    expect(c.isLive).toBe(true);
  });
  it('pauses and runs fast without jumping', () => {
    vi.useFakeTimers();
    const c = new SimClock();
    c.setRate(0);
    const t0 = c.now();
    vi.advanceTimersByTime(5000);
    expect(c.now()).toBe(t0);
    c.setRate(30);
    vi.advanceTimersByTime(1000);
    expect(c.now() - t0).toBeCloseTo(30_000, -2);
    vi.useRealTimers();
  });
});
