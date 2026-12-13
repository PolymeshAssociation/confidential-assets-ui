import { describe, expect, it } from 'vitest';
import { createSingleFlight } from '../singleFlight';

/** A promise and the function that settles it. */
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('createSingleFlight', () => {
  it('ignores a run while one is running', async () => {
    const flight = createSingleFlight();
    const gate = deferred();
    let calls = 0;
    const first = flight.run(async () => {
      calls += 1;
      await gate.promise;
    });
    expect(flight.busy()).toBe(true);
    await flight.run(async () => {
      calls += 1;
    });
    expect(calls).toBe(1);
    gate.resolve();
    await first;
    expect(flight.busy()).toBe(false);
    await flight.run(async () => {
      calls += 1;
    });
    expect(calls).toBe(2);
  });

  it('cancel aborts the running call, which stays busy until it ends', async () => {
    const flight = createSingleFlight();
    const gate = deferred();
    let signal: AbortSignal | undefined;
    const first = flight.run(async (s) => {
      signal = s;
      await gate.promise;
    });
    flight.cancel();
    expect(signal?.aborted).toBe(true);
    expect(flight.busy()).toBe(true);
    gate.resolve();
    await first;
    expect(flight.busy()).toBe(false);
  });

  it('cancel with release frees the slot at once; the old end frees nothing', async () => {
    const flight = createSingleFlight();
    const oldGate = deferred();
    const newGate = deferred();
    const first = flight.run(() => oldGate.promise);
    flight.cancel({ release: true });
    expect(flight.busy()).toBe(false);
    const second = flight.run(() => newGate.promise);
    oldGate.resolve();
    await first;
    expect(flight.busy()).toBe(true);
    newGate.resolve();
    await second;
    expect(flight.busy()).toBe(false);
  });

  it('frees the slot when the call throws, and rethrows', async () => {
    const flight = createSingleFlight();
    await expect(
      flight.run(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(flight.busy()).toBe(false);
  });

  it('cancel with nothing running does nothing', () => {
    const flight = createSingleFlight();
    flight.cancel();
    flight.cancel({ release: true });
    expect(flight.busy()).toBe(false);
  });
});
