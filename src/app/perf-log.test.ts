// PF-1. The ring, the switch and the line format; the wrapper is held to the
// adapter contract like every other adapter.

import { afterEach, describe, expect, it } from 'vitest';
import { folderContract } from '../adapters/conformance';
import { memoryFolder } from '../adapters/memory-folder';
import { perfLog, timedFolder } from './perf-log.svelte';

afterEach(() => {
  perfLog.setOn(false);
  perfLog.clear();
});

describe('perf log', () => {
  folderContract({ name: 'timedFolder(memory-folder)', open: () => timedFolder(memoryFolder()) });

  it('records nothing while off, and passes the call through', async () => {
    const folder = timedFolder(memoryFolder());
    await folder.write('checklist.1111aaaa.ops.jsonl', 'x\n');
    expect(perfLog.timed('cycle', () => 7)).toBe(7);
    expect(perfLog.text).toBe('');
  });

  it('writes one JSON line per folder call and phase', async () => {
    perfLog.setOn(true);
    const folder = timedFolder(memoryFolder());
    await folder.write('checklist.1111aaaa.ops.jsonl', 'abc');
    expect(await perfLog.timed('cycle', async () => 'done')).toBe('done');
    const lines = perfLog.text.trim().split('\n').map((line) => JSON.parse(line));
    expect(lines).toMatchObject([
      { k: 'bridge', m: 'write', n: 'checklist.1111aaaa.ops.jsonl', b: 3 },
      { k: 'phase', m: 'cycle' },
    ]);
    for (const line of lines) {
      expect(typeof line.t).toBe('number');
      expect(typeof line.ms).toBe('number');
    }
  });

  it('keeps the last 500 entries', () => {
    perfLog.setOn(true);
    for (let i = 0; i < 600; i++) perfLog.record({ k: 'x', i });
    const lines = perfLog.text.trim().split('\n');
    expect(lines.length).toBe(500);
    expect(JSON.parse(lines[0]!).i).toBe(100);
  });

  it('writes its own file, a context line first', async () => {
    perfLog.setOn(true);
    perfLog.record({ k: 'x' });
    const folder = memoryFolder();
    await perfLog.write(folder, 'aaaa0001', { nodes: 3 });
    const text = (await folder.read('checklist.aaaa0001.perf.jsonl')) as string;
    const [head, entry] = text.trim().split('\n').map((line) => JSON.parse(line));
    expect(head).toMatchObject({ k: 'context', nodes: 3 });
    expect(entry).toMatchObject({ k: 'x' });
  });

  it('records a failed folder call with its reason, and still throws', async () => {
    perfLog.setOn(true);
    const broken = { ...memoryFolder(), write: () => Promise.reject(new Error('folder helper: 500 (busy)')) };
    await expect(timedFolder(broken).write('checklist.1111aaaa.ops.jsonl', 'x')).rejects.toThrow('busy');
    expect(JSON.parse(perfLog.text)).toMatchObject({ k: 'bridge', m: 'write', err: 'Error: folder helper: 500 (busy)' });
  });
});
