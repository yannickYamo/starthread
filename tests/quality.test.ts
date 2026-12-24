import { describe, it, expect } from 'vitest';
import { Governor, initialTier, parseTier, SETTINGS } from '../src/app/quality';

const hints = (renderer: string, cores?: number, memoryGb?: number) => ({
  renderer,
  cores,
  memoryGb,
  devicePixelRatio: 2,
});

/** Feed `seconds` of frames at `ms` each; return the tiers the governor moved to. */
function run(g: Governor, ms: number, seconds: number, t0 = 0): { changes: string[]; t: number } {
  const changes: string[] = [];
  let t = t0;
  while (t < t0 + seconds * 1000) {
    t += ms;
    const c = g.sample(ms, t);
    if (c) changes.push(c);
  }
  return { changes, t };
}

describe('performance scaling', () => {
  it('starts low on a software renderer or a small machine, medium on a mid machine, high otherwise', () => {
    expect(initialTier(hints('Google SwiftShader'))).toBe('low');
    expect(initialTier(hints('llvmpipe (LLVM 15)'))).toBe('low');
    expect(initialTier(hints('Intel Iris Xe', 2, 8))).toBe('low');
    expect(initialTier(hints('Adreno 610', 8, 2))).toBe('low');
    expect(initialTier(hints('Intel UHD', 4, 8))).toBe('medium');
    expect(initialTier(hints('Apple M2', 8, 8))).toBe('high');
    expect(initialTier(hints('Apple M2'))).toBe('high'); // browsers that report nothing are not punished
  });
  it('steps down after two slow windows, not one, and waits out its cooldown before stepping again', () => {
    const g = new Governor('high');
    expect(run(g, 50, 2.1).changes).toEqual([]); // one slow window
    const r = run(g, 50, 2.1, 2100);
    expect(r.changes).toEqual(['medium']);
    expect(run(g, 50, 5, r.t).changes).toEqual([]); // cooldown
    expect(run(g, 50, 6, r.t + 5000).changes).toEqual(['low']);
  });
  it('steps up only after a sustained fast run, and never past high', () => {
    const g = new Governor('low');
    expect(run(g, 10, 8).changes).toEqual([]); // four fast windows are not enough
    const r = run(g, 10, 3, 8000);
    expect(r.changes).toEqual(['medium']);
    expect(run(g, 10, 30, r.t).changes).toEqual(['high']);
    expect(new Governor('high').sample(10, 1)).toBeNull();
  });
  it('treats a machine whose every frame is long as slow, but not a hidden tab', () => {
    expect(run(new Governor('high'), 600, 6).changes).toEqual(['medium']);
  });
  it('ignores hidden-tab gaps, holds steady between the thresholds, and obeys a pin', () => {
    const g = new Governor('high');
    let t = 0;
    for (let k = 0; k < 20; k++) expect(g.sample(5000, (t += 5000))).toBeNull(); // a hidden tab is not slowness
    expect(run(g, 30, 20, t).changes).toEqual([]); // 33 fps: neither slow nor fast
    expect(run(new Governor('high', true), 80, 20).changes).toEqual([]);
    expect(parseTier('low')).toBe('low');
    expect(parseTier('ultra')).toBeNull();
  });
  it('each tier draws fewer pixels than the one above', () => {
    expect(SETTINGS.low.pixelRatio).toBeLessThan(SETTINGS.medium.pixelRatio);
    expect(SETTINGS.medium.pixelRatio).toBeLessThan(SETTINGS.high.pixelRatio);
  });
});
