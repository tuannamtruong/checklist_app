// Conflict rows this device has been told about — C-6.
//
// The rows themselves are derived every cycle and never stored. Only the
// dismissals persist, and only here: acknowledging a notice by writing a file
// would be a fresh concurrent edit, which is a conflict raised to record that a
// conflict was read.
//
// They are pruned against the rows that still derive, so an id whose conflict
// has been settled by an ordinary edit stops costing bytes.
//
// PF-2: while the perf log is on, every change to the set is a `dismissal` line
// in it — requirements.md §15 row 12, dismissed rows coming back.

import { perfLog } from './perf-log.svelte';

const DISMISSED_KEY = 'checklist.conflicts.dismissed';

export class Dismissals {
  private readonly storage: Storage;
  private ids = $state<ReadonlySet<string>>(new Set());
  /** What this object last read or wrote, so a write can tell another tab wrote since. */
  private stored: string | null = null;

  constructor(storage: Storage = window.localStorage) {
    this.storage = storage;
    this.stored = storage.getItem(DISMISSED_KEY);
    this.ids = this.parse(this.stored);
    perfLog.record({ k: 'dismissal', m: 'load', n: this.ids.size });
  }

  private parse(raw: string | null): Set<string> {
    try {
      if (!raw) return new Set();
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.filter((id) => typeof id === 'string')) : new Set();
    } catch (error) {
      console.warn('conflicts: dismissals unreadable, starting fresh', error);
      return new Set();
    }
  }

  private save(ids: ReadonlySet<string>): void {
    const now = this.storage.getItem(DISMISSED_KEY);
    if (now !== this.stored) {
      const lost = [...this.parse(now)].filter((id) => !ids.has(id));
      perfLog.record({ k: 'dismissal', m: 'overwrite', n: ids.size, lost: lost.length, ids: lost.join(' ') });
    }
    this.ids = ids;
    this.stored = JSON.stringify([...ids]);
    this.storage.setItem(DISMISSED_KEY, this.stored);
  }

  has(id: string): boolean {
    return this.ids.has(id);
  }

  dismiss(id: string): void {
    if (this.ids.has(id)) return;
    this.save(new Set([...this.ids, id]));
    perfLog.record({ k: 'dismissal', m: 'dismiss', n: this.ids.size, ids: id });
  }

  restore(id: string): void {
    if (!this.ids.has(id)) return;
    const next = new Set(this.ids);
    next.delete(id);
    this.save(next);
    perfLog.record({ k: 'dismissal', m: 'restore', n: this.ids.size, ids: id });
  }

  /**
   * Drop dismissals for rows that no longer derive from merged state.
   * `context` is what the folder had delivered by then, for PF-2's line only.
   */
  prune(live: Iterable<string>, context: Record<string, number> = {}): void {
    const known = new Set(live);
    const kept = [...this.ids].filter((id) => known.has(id));
    if (kept.length === this.ids.size) return;
    const dropped = [...this.ids].filter((id) => !known.has(id));
    this.save(new Set(kept));
    perfLog.record({
      k: 'dismissal',
      m: 'prune',
      n: kept.length,
      dropped: dropped.length,
      live: known.size,
      ...context,
      ids: dropped.join(' '),
    });
  }
}
