/** Cross-check the headline comparison on every fleet refresh. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { replayFrance } from '../scripts/france';

it('keeps French demand and selection fixed when neighbours compete', () => {
  const replay = replayFrance();
  const { shared, alone } = replay;
  const reference = JSON.parse(readFileSync('docs/evidence/france-2026-12-23.json', 'utf8')) as typeof replay;
  if (replay.fleetSha256 === reference.fleetSha256) {
    expect(replay.utc).toBe(reference.utc);
    for (const name of ['shared', 'alone'] as const) {
      const observed = replay[name],
        expected = reference[name];
      expect(observed.servedFraction).toBeCloseTo(expected.servedFraction, 10);
      expect(observed.capacityUsedMbps).toBeCloseTo(expected.capacityUsedMbps, 5);
      expect(observed.demandMbps).toBeCloseTo(expected.demandMbps, 5);
      for (const metric of ['full', 'partial', 'none', 'candidateCells', 'eligibleCells'] as const)
        expect(observed[metric]).toBe(expected[metric]);
      for (const area of ['mainland', 'corsica', 'overseas'] as const) {
        const { full, partial, areas, servedMbps, demandMbps } = expected.geography[area];
        expect(observed.geography[area]).toMatchObject({ full, partial, areas });
        expect(observed.geography[area].servedMbps).toBeCloseTo(servedMbps, 5);
        expect(observed.geography[area].demandMbps).toBeCloseTo(demandMbps, 5);
      }
    }
  }
  for (const run of [shared, alone]) {
    const groups = Object.values(run.geography);
    expect(groups.reduce((n, g) => n + g.areas, 0)).toBe(run.candidateCells);
    expect(groups.reduce((n, g) => n + g.full, 0)).toBe(run.full);
    expect(groups.reduce((n, g) => n + g.servedMbps, 0)).toBeCloseTo(run.capacityUsedMbps, 5);
  }
  expect(shared.demandMbps).toBeGreaterThan(0);
  expect(shared.demandMbps).toBe(alone.demandMbps);
  expect(shared.candidateCells).toBe(alone.candidateCells);
  expect(shared.neighbours).toBe(true);
  expect(alone.neighbours).toBe(false);
}, 120000);
