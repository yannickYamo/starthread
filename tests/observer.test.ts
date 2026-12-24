import { expect, it, vi } from 'vitest';
import { observerTicks } from '../src/app/fleet';
it('requests a new sky immediately and drops in-flight answers at the old place', () => {
  const send = vi.fn(),
    clock = observerTicks(send);
  clock.changed();
  expect(send).toHaveBeenCalledTimes(1);
  clock.tick();
  clock.changed();
  clock.changed();
  expect(send).toHaveBeenCalledTimes(1);
  expect(clock.accept()).toBe(false);
  expect(send).toHaveBeenCalledTimes(2);
  expect(clock.accept()).toBe(true);
  clock.tick();
  expect(send).toHaveBeenCalledTimes(3);
});
