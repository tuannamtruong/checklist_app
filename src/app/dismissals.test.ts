// C-6's dismissals, and PF-2's lines about them — requirements.md §15 row 12.

import { afterEach, describe, expect, it } from 'vitest';
import { Dismissals } from './dismissals.svelte';
import { perfLog } from './perf-log.svelte';

/** Enough of `Storage` for a class that only ever gets and sets. Two objects on one is two tabs. */
function fakeStorage(): Storage {
  const held = new Map<string, string>();
  return {
    get length() {
      return held.size;
    },
    clear: () => held.clear(),
    getItem: (key: string) => held.get(key) ?? null,
    key: (index: number) => [...held.keys()][index] ?? null,
    removeItem: (key: string) => held.delete(key),
    setItem: (key: string, value: string) => void held.set(key, value),
  } as Storage;
}

const dismissalLines = () =>
  perfLog.text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter((line) => line.k === 'dismissal');

afterEach(() => {
  perfLog.setOn(false);
  perfLog.clear();
});

describe('dismissals', () => {
  it('records a prune with what it dropped and what the folder had delivered', () => {
    perfLog.setOn(true);
    const storage = fakeStorage();
    new Dismissals(storage).dismiss('a');
    const reopened = new Dismissals(storage);
    reopened.dismiss('b');
    reopened.prune(['b'], { files: 0, peerBytes: 0 });

    expect(reopened.has('a')).toBe(false);
    expect(reopened.has('b')).toBe(true);
    expect(dismissalLines()).toMatchObject([
      { m: 'load', n: 0 },
      { m: 'dismiss', n: 1, ids: 'a' },
      { m: 'load', n: 1 },
      { m: 'dismiss', n: 2, ids: 'b' },
      { m: 'prune', n: 1, dropped: 1, live: 1, files: 0, peerBytes: 0, ids: 'a' },
    ]);
  });

  it('records a write that replaces what another tab stored since', () => {
    perfLog.setOn(true);
    const storage = fakeStorage();
    const first = new Dismissals(storage);
    const second = new Dismissals(storage);
    first.dismiss('a');
    second.dismiss('b');

    expect(new Dismissals(storage).has('a')).toBe(false);
    expect(dismissalLines()).toContainEqual(expect.objectContaining({ m: 'overwrite', lost: 1, ids: 'a' }));
  });

  it('writes no line for a prune that drops nothing, or while the log is off', () => {
    const storage = fakeStorage();
    new Dismissals(storage).dismiss('a');
    perfLog.setOn(true);
    new Dismissals(storage).prune(['a']);
    expect(dismissalLines()).toMatchObject([{ m: 'load', n: 1 }]);
  });
});
