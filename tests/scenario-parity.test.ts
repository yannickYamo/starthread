/** Regression guard for the formulation (ADR-016): every committed scenario export, re-solved by today's browser
 * greedy, reproduces the objective the browser recorded when it was exported, and its allocation passes the checker.
 * The exports were produced by the dense cell × satellite model; the link model must give the same numbers. */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { problemFromScenario, type ScenarioFile } from '../src/engine/network/scenario';
import { solveGreedy } from '../src/engine/network/greedy';
import { checkConservation, objective } from '../src/engine/network/model';

const DIRS = [
  resolve(__dirname, '../pipeline/scenarios'),
  // two exports from the dense model (schema 2), kept so the link formulation stays checked against them
  resolve(__dirname, '../pipeline/tests/fixtures/scenarios'),
];
const files = DIRS.flatMap((d) =>
  readdirSync(d)
    .filter((f) => f.endsWith('.json'))
    .map((f) => resolve(d, f)),
);

describe('committed scenarios re-solve to their recorded greedy objective', () => {
  it('has scenarios to check, the dense-model ones included', () => {
    expect(files.length).toBeGreaterThanOrEqual(7);
    expect(files.filter((f) => f.includes('schema2-')).length).toBe(2);
  });
  for (const f of files)
    it(
      f.split('/').slice(-2).join('/'),
      () => {
        const file = JSON.parse(readFileSync(f, 'utf8')) as ScenarioFile;
        const p = problemFromScenario(file.problem);
        const { allocation } = solveGreedy(p);
        const recorded = file.browserResults['greedy']!.objective;
        expect(objective(p, allocation)).toBeCloseTo(recorded, 6);
        expect(checkConservation(p, allocation)).toEqual([]);
      },
      120_000,
    ); // a country with its surround is 8,000+ cells
});
