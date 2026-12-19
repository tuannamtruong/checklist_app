// S-19's cadence: a refresh that arrives during a cycle is answered by that cycle.

import { describe, expect, it } from 'vitest';
import { SyncCadence } from './sync-cadence';

describe('SyncCadence', () => {
  it('runs one cycle for a focus and a visibilitychange arriving together', async () => {
    let runs = 0;
    let finish = () => {};
    const cadence = new SyncCadence(
      () =>
        new Promise<void>((resolve) => {
          runs++;
          finish = resolve;
        }),
    );
    cadence.refresh();
    cadence.refresh();
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(runs).toBe(1);

    cadence.refresh();
    expect(runs).toBe(2);
    cadence.stop();
  });
});
