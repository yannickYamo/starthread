import { expect, it } from 'vitest';
import { localOutcome, share } from '../src/ui/coverage';

it('distinguishes missing demand, congestion and zero allocation', () => {
  expect(localOutcome(null)).toContain('No modeled traffic');
  expect(localOutcome(0)).toContain('No capacity');
  expect(localOutcome(0.039)).toContain('96.1%');
  expect(localOutcome(1)).toContain('All local');
  expect(share(0.00001)).toBe('<0.1%');
});
