import { it, expect } from 'vitest';
import { neighbourSearch } from '../src/engine/network/neighbours';

it('matches exhaustive ECEF neighbours with ties, shuffled indices and inclusive range', () => {
  const positions = new Float32Array(6 * 90);
  const indices = Array.from({ length: 90 }, (_, i) => (17 * i) % 90);
  indices.forEach((k, i) => positions.set([i % 5, i % 9, Math.floor(i / 9)], k * 6));
  for (const n of [0, 1, 4, 20]) {
    const nearest = neighbourSearch(positions, indices, n, 3);
    indices.forEach((k, u) => {
      const points = indices.map((other, v) => {
        const d2 = [0, 1, 2].reduce((sum, j) => sum + (positions[k * 6 + j]! - positions[other * 6 + j]!) ** 2, 0);
        return { v, d2 };
      });
      expect(nearest(u)).toEqual(
        points
          .filter((p) => p.v !== u && p.d2 <= 9)
          .sort((a, b) => a.d2 - b.d2)
          .slice(0, n),
      );
    });
  }
});
