// PF-1, requirements.md §13: a per-device performance log, off by default.
//
// It records how long the folder calls, the cycle's phases, long tasks and slow
// taps took, keeps the last 500 in `localStorage` so a killed WebView loses
// nothing, and writes them to `checklist.<id>.perf.jsonl` when the app is
// hidden — where the laptop can read what the phone went through. Peers never
// read it: `deviceOfFileName` matches `.ops.jsonl` only.
//
// This is the app layer holding a clock, which the logic layer may not; the
// phases it times are called from here and from `Session`, never from core/.

import type { FolderAdapter } from '../core/folder';

const SWITCH_KEY = 'checklist.perflog';
const ENTRIES_KEY = 'checklist.perflog.entries';
const CAP = 500;
/** Kept in `localStorage` this often, as well as on every hide. */
const SAVE_EVERY = 50;
/** A tap this slow is worth a line — INP's "needs improvement" starts at 100 ms. */
const SLOW_EVENT_MS = 104;

type Entry = Record<string, string | number>;

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function clock(): number {
  return performance.timeOrigin + performance.now();
}

/**
 * PF-3. The Windows helper's `Server-Timing` as one line, or null for a response
 * it did not annotate — every one it did carries `helper`. A metric with a
 * description is that text; one without is its duration, which is how `tries`
 * arrives as a number.
 */
export function helperEntry(
  url: string,
  timing: readonly { name: string; duration: number; description: string }[],
): Entry | null {
  if (!timing.some((metric) => metric.name === 'helper')) return null;
  const metrics = timing.map((metric) => [metric.name, metric.description || Math.round(metric.duration)]);
  return { k: 'helper', n: new URL(url).pathname, ...Object.fromEntries(metrics) };
}

class PerfLog {
  on = $state(storage()?.getItem(SWITCH_KEY) === '1');
  private lines: string[] = [];
  private unsaved = 0;
  private observers: PerformanceObserver[] = [];

  constructor() {
    try {
      const kept: unknown = JSON.parse(storage()?.getItem(ENTRIES_KEY) ?? '[]');
      if (Array.isArray(kept)) this.lines = kept.filter((line) => typeof line === 'string');
    } catch {
      // A ring that does not parse is a ring started again.
    }
    if (this.on) this.observe();
  }

  setOn(on: boolean): void {
    this.on = on;
    storage()?.setItem(SWITCH_KEY, on ? '1' : '0');
    if (on) this.observe();
    else this.unobserve();
  }

  /** One line, `t` being wall-clock so a long task lines up with the call inside it. */
  record(entry: Entry): void {
    if (!this.on) return;
    this.lines.push(JSON.stringify({ t: Math.round(clock()), ...entry }));
    if (this.lines.length > CAP) this.lines.splice(0, this.lines.length - CAP);
    if (++this.unsaved >= SAVE_EVERY) this.save();
  }

  /** Runs `run` and, while on, records how long it took — to its promise's end if it returns one. */
  timed<T>(label: string, run: () => T, name?: string): T {
    if (!this.on) return run();
    const start = performance.now();
    const end = () => {
      const ms = performance.now() - start;
      performance.measure?.(label, { start, duration: ms });
      this.record({ k: 'phase', m: label, ...(name ? { n: name } : {}), ms: Math.round(ms) });
    };
    const result = run();
    if (result instanceof Promise) return result.finally(end) as T;
    end();
    return result;
  }

  clear(): void {
    this.lines = [];
    this.save();
  }

  get text(): string {
    return this.lines.join('\n') + (this.lines.length ? '\n' : '');
  }

  save(): void {
    this.unsaved = 0;
    try {
      storage()?.setItem(ENTRIES_KEY, JSON.stringify(this.lines));
    } catch {
      // A full storage loses the ring, not the app.
    }
  }

  /** The file, written whole on every hide: a context line, then the ring. */
  async write(folder: FolderAdapter, device: string, context: Entry): Promise<void> {
    if (!this.on) return;
    this.save();
    const head = JSON.stringify({ t: Math.round(clock()), k: 'context', ua: navigator.userAgent, ...context });
    await folder.write(`checklist.${device}.perf.jsonl`, `${head}\n${this.text}`);
  }

  private observe(): void {
    if (this.observers.length > 0 || typeof PerformanceObserver === 'undefined') return;
    const watch = (type: string, options: PerformanceObserverInit, map: (e: PerformanceEntry) => Entry | null) => {
      if (!PerformanceObserver.supportedEntryTypes?.includes(type)) return;
      const observer = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          const entry = map(e);
          if (entry) this.record(entry);
        }
      });
      observer.observe(options);
      this.observers.push(observer);
    };
    watch('longtask', { type: 'longtask', buffered: true }, (e) => ({
      k: 'longtask',
      start: Math.round(performance.timeOrigin + e.startTime),
      ms: Math.round(e.duration),
    }));
    watch('event', { type: 'event', durationThreshold: SLOW_EVENT_MS } as PerformanceObserverInit, (e) => {
      const target = (e as PerformanceEventTiming).target as Element | null;
      return {
        k: 'event',
        m: e.name,
        n: target?.closest('[data-testid]')?.getAttribute('data-testid') ?? '',
        start: Math.round(performance.timeOrigin + e.startTime),
        ms: Math.round(e.duration),
      };
    });
    watch('resource', { type: 'resource', buffered: true }, (e) =>
      helperEntry(e.name, (e as PerformanceResourceTiming).serverTiming ?? []),
    );
  }

  private unobserve(): void {
    for (const observer of this.observers) observer.disconnect();
    this.observers = [];
  }
}

export const perfLog = new PerfLog();

/**
 * The adapter, with each call timed while the log is on and passed straight
 * through while it is off. For the Android adapter the time to the answer is
 * the time the provider took.
 */
export function timedFolder(folder: FolderAdapter): FolderAdapter {
  const time = async <T>(m: string, name: string, run: () => Promise<T>, size: (value: T) => number): Promise<T> => {
    if (!perfLog.on) return run();
    const start = performance.now();
    const ms = () => Math.round(performance.now() - start);
    let value: T;
    try {
      value = await run();
    } catch (error) {
      // A failed call is the line most worth having: the helper's 500 says why.
      perfLog.record({ k: 'bridge', m, n: name, ms: ms(), err: String(error) });
      throw error;
    }
    perfLog.record({ k: 'bridge', m, n: name, ms: ms(), b: size(value) });
    return value;
  };
  const bytes = (content: string | Blob | null) =>
    content === null ? 0 : typeof content === 'string' ? content.length : content.size;
  return {
    list: () => time('list', '', () => folder.list(), (names) => names.length),
    read: (name) => time('read', name, () => folder.read(name), bytes),
    write: (name, content) => time('write', name, () => folder.write(name, content), () => bytes(content)),
    remove: (name) => time('remove', name, () => folder.remove(name), () => 0),
  };
}
