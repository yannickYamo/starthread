import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import * as THREE from 'three';
import { starDirection } from '../src/scene/sky';
import { planetPositions, heliocentric, skyRotation } from '../src/scene/ephemeris';
import { sunDirectionEcef } from '../src/engine/orbital/sun';

const rotation = (jd: number) => skyRotation(jd, new THREE.Quaternion(), new THREE.Quaternion());

it('plots the bright star catalogue in equatorial coordinates', () => {
  const records = JSON.parse(readFileSync('public/data/bright-stars.json', 'utf8')) as [number, number, number][];
  expect(records.length).toBe(5080);
  const sirius = records.sort((a, b) => a[2] - b[2])[0]!;
  expect(sirius).toEqual([101287, -16716, -146]);
  expect(starDirection(sirius).z).toBeCloseTo(-0.288, 3);
  expect(records.every((entry) => Math.abs(starDirection(entry).length() - 1) < 1e-10)).toBe(true);
});

it('rotates westward and returns after a sidereal day', () => {
  const at = (jd: number) => new THREE.Vector3(1, 0, 0).applyQuaternion(rotation(jd));
  const start = at(2451545);
  expect(start.clone().cross(at(2451545 + 0.25)).z).toBeLessThan(-0.999);
  expect(start.distanceTo(at(2451545 + 0.99726957))).toBeLessThan(0.00001);
});

it('aligns the planetary frame with independent solar lighting in all seasons', () => {
  for (const month of [0, 3, 6, 9]) {
    const date = new Date(Date.UTC(2026, month, 1));
    const jd = date.getTime() / 86400000 + 2440587.5;
    const direction = heliocentric('EarthMoon', jd).negate().applyQuaternion(rotation(jd));
    expect(direction.angleTo(new THREE.Vector3(...sunDirectionEcef(date)))).toBeLessThan(0.001);
  }
});

it('computes geocentric planet positions and changes them with time', () => {
  const positions = planetPositions(2451545);
  expect(positions.length).toBe(7);
  expect(positions[1]!.length()).toBeCloseTo(1.138, 2);
  expect(positions[2]!.angleTo(planetPositions(2451575)[2]!)).toBeGreaterThan(0.1);
});
