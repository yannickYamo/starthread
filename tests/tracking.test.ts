import { describe, it, expect } from 'vitest';
import { trackHeading } from '../src/app/selection';
import { parseOptions } from '../src/app/options';
import { observerEcef, lookAngles } from '../src/engine/orbital/frames';

describe('satellite tracks', () => {
  it('reads the ground-track heading from an Earth-fixed velocity', () => {
    // at the equator on the Greenwich meridian, +y is east and +z is north
    expect(trackHeading(0, 0, [0, 7.5, 0])).toBeCloseTo(90, 6);
    expect(trackHeading(0, 0, [0, 0, 7.5])).toBeCloseTo(0, 6);
    expect(trackHeading(0, 0, [0, -5, 5])).toBeCloseTo(-45, 6);
  });
});

describe('selection in the URL', () => {
  it('reads &sat=NORAD and ignores junk', () => {
    expect(parseOptions('?sat=48650', false).sat).toBe(48650);
    expect(parseOptions('?sat=abc', false).sat).toBeNull();
    expect(parseOptions('', false).sat).toBeNull();
  });
});

describe('geometric line of sight from a ground node', () => {
  it('a satellite straight above a node is above any mask; one over the far side of Earth is not', () => {
    const node = { lat: 45, lon: 10 };
    const above = observerEcef(45, 10, 480);
    expect(lookAngles(node.lat, node.lon, above).el).toBeCloseTo(90, 3);
    const far = observerEcef(-45, -170, 480);
    expect(lookAngles(node.lat, node.lon, far).el).toBeLessThan(0);
  });
});
