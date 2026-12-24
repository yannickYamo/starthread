import { describe, it, expect } from 'vitest';
import { slotLine, projectedLabel, windowLine, routeLine } from '../src/app/mission-runs';

describe('mission summaries', () => {
  it('says when results belong to an earlier slot', () => {
    expect(slotLine(0, 15000)).toBe('slot 00:00:15 UTC');
    expect(slotLine(15000, 30000)).toContain('the live slot has moved on');
  });
  it('marks anything that is not the live network as projected, and nothing else', () => {
    expect(projectedLabel(false, false, false, [])).toBeNull();
    expect(projectedLabel(false, true, false, ['demand ×4'])).toBe('demand ×4');
    expect(projectedLabel(false, false, true, [])).toBe('diagnosis relaxations');
    expect(projectedLabel(true, false, false, [])).toContain('route');
  });
  it('summarises a window by mean and range, and a route by share of time with a path', () => {
    const o = (served: number) => ({ served, allocated: 1, feasible: 1, eligible: 1, visible: 1 });
    const w = windowLine([
      { tMs: 0, baseline: o(0.1), scenario: o(0.2) },
      { tMs: 1, baseline: o(0.1), scenario: o(0.4) },
    ])!;
    expect(w).toContain('over 2 slots');
    expect(w).toContain('30.0% (20.0–40.0)');
    const r = routeLine([
      { tMs: 0, lat: 50, lon: -30, feasible: 0, allocated: 0, hops: null, gateway: null, nearestGatewayKm: 2000 },
      { tMs: 1, lat: 51, lon: -10, feasible: 2, allocated: 1, hops: 1, gateway: 'G', nearestGatewayKm: 900 },
    ])!;
    expect(r).toContain('1 of 2 samples');
    expect(r).toContain('no path at 50° -30°');
  });
});
