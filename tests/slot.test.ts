import { describe, it, expect } from 'vitest';
import { incumbent, nextSlot, preferred, sampledLink, slotStart, SLOT_MS } from '../src/engine/slot';
import type { Candidate } from '../src/engine/orbital/messages';

const cand = (i: number, el: number, stable = true): Candidate => ({ i, el, az: 0, range: 500, altKm: 480, stable });
const t0 = slotStart(1_792_000_000_000);
const sky = [cand(1, 85), cand(2, 70), cand(3, 40, false)];

describe('the slot under a local allocation', () => {
  it('ranks stable allocated satellites and ignores stale or future allocations', () => {
    const cell = { time: t0, satellites: [9, 3, 2] }; // 9 is not in the sky, 3 is not stable
    expect(preferred(sky, t0, cell)).toBe(2);
    expect(preferred(sky, t0 + SLOT_MS, cell)).toBe(2);
    expect(preferred(sky, t0 + 2 * SLOT_MS, cell)).toBeUndefined();
    expect(preferred(sky, t0 - SLOT_MS, cell)).toBeUndefined();
  });

  it('takes its satellite from the allocation solved for that slot', () => {
    const first = nextSlot(null, sky, t0 + 400, { slot: t0, active: 2 });
    expect(first).toEqual({ active: 2, since: t0, local: true, settled: true });
    expect(nextSlot(first, [cand(1, 88)], t0 + 9000, { slot: t0, active: 2 })).toBe(first);
    // a re-solve in the same slot (a what-if) moves the link
    expect(nextSlot(first, sky, t0 + 9000, { slot: t0, active: 1 }).active).toBe(1);
  });

  it('holds the last answer across the boundary until the new allocation arrives', () => {
    const first = nextSlot(null, sky, t0, { slot: t0, active: 2 });
    const waiting = nextSlot(first, sky, t0 + SLOT_MS, { slot: t0, active: 2 });
    expect(waiting).toBe(first);
    const settled = nextSlot(waiting, sky, t0 + SLOT_MS + 1000, { slot: t0 + SLOT_MS, active: 1 });
    expect(settled).toEqual({ active: 1, since: t0 + SLOT_MS, local: true, settled: true });
  });

  it('shows the best candidate through an allocation gap without calling it a link', () => {
    const gap = nextSlot(null, sky, t0, { slot: t0, active: undefined });
    expect(gap).toEqual({ active: 1, since: t0, local: false, settled: true });
    expect(nextSlot(gap, [cand(2, 90), cand(1, 80)], t0 + 5000, { slot: t0, active: undefined })).toBe(gap);
    expect(sampledLink(gap, { slot: t0, active: undefined })).toBeNull();
  });

  it('falls back to geometry, unsettled, when the allocation is more than one slot old', () => {
    const first = nextSlot(null, sky, t0, { slot: t0, active: 2 });
    const stale = nextSlot(first, sky, t0 + 2 * SLOT_MS, { slot: t0, active: 2 });
    expect(stale).toEqual({ active: 1, since: t0 + 2 * SLOT_MS, local: false });
    expect(sampledLink(stale, { slot: t0, active: 2 })).toBeUndefined();
  });

  it('samples the allocated link, nothing before the first answer, and geometry where nothing is modeled', () => {
    const geometry = nextSlot(null, sky, t0);
    expect(geometry).toEqual({ active: 1, since: t0, local: false });
    expect(sampledLink(geometry, undefined)).toBeUndefined();
    expect(sampledLink(geometry, null)).toBe(1);
    expect(sampledLink(nextSlot(null, [], t0, null), null)).toBeNull();
    const assignment = { slot: t0, active: 2 };
    expect(sampledLink(nextSlot(geometry, sky, t0 + 1000, assignment), assignment)).toBe(2);
  });

  it('carries the incumbent into the same slot and the next one only', () => {
    const link = { active: 7, since: t0, local: true, settled: true };
    expect(incumbent(link, t0)).toBe(7);
    expect(incumbent(link, t0 + SLOT_MS)).toBe(7);
    expect(incumbent(link, t0 + 2 * SLOT_MS)).toBeUndefined();
    expect(incumbent(link, t0 - SLOT_MS)).toBeUndefined();
    expect(incumbent({ ...link, local: false }, t0 + SLOT_MS)).toBeUndefined();
    expect(incumbent({ ...link, active: -1 }, t0 + SLOT_MS)).toBeUndefined();
    expect(incumbent(null, t0)).toBeUndefined();
  });
});
