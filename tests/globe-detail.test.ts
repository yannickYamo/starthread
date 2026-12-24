import { describe, it, expect } from 'vitest';
import { detailAlpha, DETAIL_START_KM, DETAIL_FULL_KM } from '../src/app/globe-detail';

describe('detail when zooming in', () => {
  it('is the painted globe far out, the map close in, and a linear blend between', () => {
    expect(detailAlpha(20000)).toBe(0);
    expect(detailAlpha(DETAIL_START_KM)).toBe(0);
    expect(detailAlpha((DETAIL_START_KM + DETAIL_FULL_KM) / 2)).toBeCloseTo(0.5, 9);
    expect(detailAlpha(DETAIL_FULL_KM)).toBe(1);
    expect(detailAlpha(3)).toBe(1);
  });
});
