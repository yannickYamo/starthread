import { describe, it, expect } from 'vitest';
import { nextSlot, nextInLine, slotStart, msToNextSlot, SLOT_MS } from '../src/engine/slot';
import { classify, labelOf, parseCoords, localCities } from '../src/ui/geocode';
import { freshness, STALE_REFRESH_MIN } from '../src/app/freshness';
import { parseOptions } from '../src/app/options';
import { COPY } from '../src/ui/copy';
import type { Candidate } from '../src/engine/orbital/messages';

const cand = (i: number, el: number, stable = true): Candidate => ({ i, el, az: 0, range: 500, altKm: 480, stable });

describe('the modeled slot', () => {
  const t0 = 1_792_000_000_000; // a UTC instant; boundaries every 15 s
  it('starts on the highest candidate and keeps it within the slot even when the ranking changes', () => {
    const s0 = nextSlot(null, [cand(7, 80), cand(3, 60)], t0);
    expect(s0.active).toBe(7);
    expect(s0.since).toBe(slotStart(t0));
    const s1 = nextSlot(s0, [cand(3, 85), cand(7, 70)], t0 + 3000); // same slot, 3 overtook 7
    expect(s1.active).toBe(7);
  });
  it('retains the best candidate across boundaries until a better candidate appears', () => {
    const s0 = nextSlot(null, [cand(7, 80)], t0);
    const next = slotStart(t0) + SLOT_MS;
    expect(nextInLine(7, [cand(7, 82), cand(3, 60)])).toBe(3);
    const s1 = nextSlot(s0, [cand(7, 82), cand(3, 60)], next + 10);
    expect(s1.active).toBe(7);
    expect(s1.since).toBe(next);
    const s2 = nextSlot(s1, [cand(3, 85)], next + SLOT_MS + 10);
    expect(s2.active).toBe(3); // nobody else above the mask: it stays
    const s3 = nextSlot(s2, [cand(9, 40)], next + 2 * SLOT_MS + 10);
    expect(s3.active).toBe(9); // the active one set and only one other is up
    expect(nextInLine(9, [cand(9, 40)])).toBe(-1);
  });
  it('takes the best now when the active satellite drops below the mask mid-slot', () => {
    const s0 = nextSlot(null, [cand(7, 80), cand(3, 60)], t0);
    const s1 = nextSlot(s0, [cand(3, 60)], t0 + 2000);
    expect(s1.active).toBe(3);
    expect(nextSlot(s1, [], t0 + 4000).active).toBe(-1);
  });
  it('counts down to the next boundary', () => {
    expect(msToNextSlot(slotStart(t0) + 1000)).toBe(SLOT_MS - 1000);
  });
});

describe('geocoder classification and fallbacks', () => {
  it('classifies house, street and area, and builds a disambiguated label', () => {
    expect(classify({ housenumber: '12', street: 'Rue X', type: 'house' })).toBe('house');
    expect(classify({ type: 'street', osm_key: 'highway', name: 'Rue de Rivoli' })).toBe('street');
    expect(classify({ type: 'city', name: 'Paris' })).toBe('area');
    expect(
      labelOf({ name: 'Rue de Rivoli', locality: 'Les Halles', city: 'Paris', country: 'France', type: 'street' }),
    ).toBe('Rue de Rivoli, Les Halles, Paris, France');
    expect(labelOf({ housenumber: '12', street: 'Rue X', city: 'Lyon', country: 'France' })).toBe(
      '12 Rue X, Lyon, France',
    );
  });
  it('parses coordinates and rejects impossible ones', () => {
    expect(parseCoords('48.85, 2.35')).toMatchObject({ lat: 48.85, lon: 2.35, precision: 'point' });
    expect(parseCoords('-18.14 178.44')?.lon).toBeCloseTo(178.44);
    expect(parseCoords('95, 10')).toBeNull();
    expect(parseCoords('Paris')).toBeNull();
  });
  it('answers city prefixes instantly, accent-insensitive', () => {
    expect(localCities('tro')[0]?.label).toBe('Tromsø, Norway');
    expect(localCities('sao')[0]?.label).toBe('São Paulo, Brazil');
    expect(localCities('x')).toEqual([]);
  });
});

describe('the three clocks of freshness', () => {
  const meta = { buildMs: 1_000_000, epochAgeH: { median: 4.7 } };
  it('reports refresh age and element age separately and is live when both are recent', () => {
    const f = freshness(meta, 1_000_000 + 22 * 60000);
    expect(f.refreshedMin).toBe(22);
    expect(f.medianAgeH).toBeCloseTo(5.1, 1);
    expect(f.stale).toBe(false);
    expect(f.text).toBe('elements median 5.1 h · refreshed 22 min ago');
  });
  it('goes stale when the refresh is older than five hours, or the elements older than a day', () => {
    expect(freshness(meta, 1_000_000 + (STALE_REFRESH_MIN + 1) * 60000).stale).toBe(true);
    expect(freshness({ buildMs: 1_000_000, epochAgeH: { median: 23.9 } }, 1_000_000 + 10 * 60000).stale).toBe(true);
  });
});

describe('options and copy', () => {
  it('reads a visit from the URL and ignores a malformed one', () => {
    const o = parseOptions('?fly=48.85,2.35&q=Paris&p=area&skip=1', false);
    expect(o.place).toMatchObject({ lat: 48.85, lon: 2.35, label: 'Paris', precision: 'area' });
    expect(o.skip).toBe(true);
    expect(parseOptions('?fly=abc', true).place).toBeNull();
    expect(parseOptions('', true).reducedMotion).toBe(true);
  });
  it('restores the shared state: tab, mission and simulation time', () => {
    const o = parseOptions('?fly=48.85,2.35&tab=why&mission=clinic&t=-90', false);
    expect([o.tab, o.mission, o.timeOffsetMin]).toEqual(['why', 'clinic', -90]);
    const live = parseOptions('?t=soon', false);
    expect([live.tab, live.mission, live.timeOffsetMin]).toEqual([null, null, null]);
  });
});

describe('explaining the satellite counts', () => {
  it('identifies the larger drop: the elevation and downlink rules, or the route to the ground', () => {
    expect(COPY.whyLoss(30, 10, 8, 15)).toContain('20 excluded by the 15°');
    expect(COPY.whyLoss(30, 28, 4, 25)).toContain('24 without a route');
    expect(COPY.whyLoss(30, 30, 30, 25)).toContain('Every satellite overhead');
  });
  it('distinguishes an empty sky, a blocked route and an unused route', () => {
    expect(COPY.whySummary(0, 0, 0, 0)).toContain('No satellites');
    expect(COPY.whySummary(7, 0, 0, 0)).toContain('elevation');
    expect(COPY.whySummary(7, 2, 0, 0)).toContain('No modeled route');
    expect(COPY.whySummary(7, 2, 1, 0)).toContain('no capacity');
    expect(COPY.whySummary(7, 2, 1, 1)).toContain('1 of 7');
  });
});
