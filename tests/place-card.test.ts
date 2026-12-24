import { describe, expect, it } from 'vitest';
import { forecastText } from '../src/ui/forecast';
import { verdict } from '../src/ui/local';
import type { Ladder } from '../src/engine/network/ladder';

const ladder = (eligible: number, feasible: number, met?: number | null) =>
  ({ eligible, feasible, local: met === undefined ? null : { met } }) as unknown as Ladder;

describe('the place card answers in words', () => {
  it('never claims service: it says what the model can and cannot tell', () => {
    expect(verdict(null)).toBe('Reading the sky…');
    expect(verdict(ladder(0, 0))).toBe('No satellite in view right now');
    expect(verdict(ladder(38, 0, 0))).toBe('In view · service unknown here');
    expect(verdict(ladder(60, 60))).toBe('In view, with a route to the ground');
    expect(verdict(ladder(60, 60, null))).toBe('In view, with a route to the ground');
    expect(verdict(ladder(60, 60, 1))).toBe('Can be served · demand met');
    expect(verdict(ladder(60, 60, 0.075))).toBe('Can be served · congested');
    expect(verdict(ladder(60, 60, 0))).toBe('In view · no capacity this slot');
  });
});

describe('the ten-minute forecast line', () => {
  const run = (switches: number, longest: number, met: number) => ({ switches, longest, met }) as never;
  it('reports handovers and gaps once, and the demand effect as the share met', () => {
    expect(forecastText(run(6, 0, 0.079), run(6, 0, 0.026))).toBe(
      'Next 10 min · 6 handovers · no gaps\n3× local demand · demand met 7.9% → 2.6%',
    );
    expect(forecastText(run(1, 30, 1), run(9, 0, 1))).toBe(
      'Next 10 min · 1 handover · longest gap 30 s\n3× local demand · still fully met',
    );
  });
});
