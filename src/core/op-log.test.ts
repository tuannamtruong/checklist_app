import { describe, expect, it } from 'vitest';
import {
  clockOf,
  decodeLog,
  deviceFileName,
  deviceOfFileName,
  encodeLog,
  LOG_VERSION,
  type LogHeader,
} from './op-log';
import { CALENDAR, ROOT, TIMELY, type Op } from './types';

const DEV = 'aaaa0001';
const header: LogHeader = { v: LOG_VERSION, dev: DEV, clock: { [DEV]: 3, bbbb0002: 4 } };

const ops: Op[] = [
  { op: 'create', id: 'n_1', parent: ROOT, kind: 'task', order: 'a1', c: 1, at: 100, dev: DEV },
  { op: 'set', id: 'n_1', title: 'Buy milk', done: false, c: 2, at: 200, dev: DEV },
  { op: 'move', id: 'n_1', parent: 'n_2', order: 'a3', c: 3, at: 300, dev: DEV, seen: { bbbb0002: 4 } },
];

describe('the device file', () => {
  it('names itself after the device that writes it', () => {
    expect(deviceFileName(DEV)).toBe('checklist.aaaa0001.ops.jsonl');
    expect(deviceOfFileName('checklist.aaaa0001.ops.jsonl')).toBe(DEV);
    expect(deviceOfFileName('checklist.json')).toBeNull();
    expect(deviceOfFileName('notes.txt')).toBeNull();
  });
});

describe('tags and priority on the wire — A-3', () => {
  const tagged: Op[] = [
    { op: 'create', id: 'n_1', parent: ROOT, kind: 'task', order: 'a1', c: 1, at: 100, dev: DEV },
    { op: 'set', id: 'n_1', tags: ['errand', 'town'], priority: 'high', c: 2, at: 200, dev: DEV },
  ];

  it('survives a round trip', () => {
    const back = decodeLog(encodeLog(header, tagged))!;
    expect(back.ops).toEqual(tagged);
  });

  // A-1: the normal form is what is stored, wherever the line came from — an
  // older build, another device, or a hand-edited file.
  it('normalises a tag it reads, and drops one that is not a tag', () => {
    const line = JSON.stringify({ op: 'set', id: 'n_1', tags: ['#Town', ' town ', 7], c: 2, at: 200 });
    const back = decodeLog(`${JSON.stringify(header)}\n${line}\n`)!;
    expect(back.ops[0]).toMatchObject({ tags: ['town'] });
  });

  it('ignores a priority it does not know', () => {
    const line = JSON.stringify({ op: 'set', id: 'n_1', priority: 'urgent', c: 2, at: 200 });
    const back = decodeLog(`${JSON.stringify(header)}\n${line}\n`)!;
    expect(back.ops[0]).not.toHaveProperty('priority');
  });
});

describe('the day on the wire — G-2', () => {
  const filed: Op[] = [
    { op: 'create', id: 'n_1', parent: CALENDAR, kind: 'task', order: 'a1', c: 1, at: 100, dev: DEV },
    { op: 'set', id: 'n_1', title: 'Ring back', day: '2026-09-09', c: 2, at: 200, dev: DEV },
    { op: 'set', id: 'n_1', day: null, c: 3, at: 300, dev: DEV },
  ];

  it('survives a round trip, calendar root and all', () => {
    expect(decodeLog(encodeLog(header, filed))!.ops).toEqual(filed);
  });

  it('drops a day that is not one, rather than the line carrying it', () => {
    const line = JSON.stringify({ op: 'set', id: 'n_1', title: 'Ring back', day: 'tomorrow', c: 2, at: 200 });
    const back = decodeLog(`${JSON.stringify(header)}\n${line}\n`)!;
    expect(back.ops[0]).toMatchObject({ title: 'Ring back' });
    expect(back.ops[0]).not.toHaveProperty('day');
    expect(back.skipped).toBe(0);
  });

  it('reads a withdrawn Today or Tomorrow item as a row in All — G-1', () => {
    const lines = [
      { op: 'create', id: 'n_1', parent: 'agenda', kind: 'task', order: 'a1', c: 1, at: 100 },
      { op: 'move', id: 'n_1', parent: 'agenda', order: 'a2', c: 2, at: 200 },
    ].map((op) => JSON.stringify(op));
    const back = decodeLog(`${JSON.stringify(header)}\n${lines.join('\n')}\n`)!;
    expect(back.ops.map((op) => (op.op === 'create' || op.op === 'move' ? op.parent : null))).toEqual([
      ROOT,
      ROOT,
    ]);
  });
});

describe('the period on the wire — R-2', () => {
  const chore: Op[] = [
    { op: 'create', id: 'n_2', parent: TIMELY, kind: 'task', order: 'a1', c: 4, at: 400, dev: DEV },
    { op: 'set', id: 'n_2', title: 'Plants', every: '5d', c: 5, at: 500, dev: DEV },
    { op: 'set', id: 'n_2', day: '2026-09-13', c: 6, at: 600, dev: DEV },
    { op: 'set', id: 'n_2', every: null, c: 7, at: 700, dev: DEV },
    // W-11 and W-12: a calendar repeat rides the same field.
    { op: 'set', id: 'n_2', every: 'w135x10', c: 8, at: 800, dev: DEV },
  ];

  it('survives a round trip, third root and all', () => {
    expect(decodeLog(encodeLog(header, chore))!.ops).toEqual(chore);
  });

  it('drops a period it cannot read, rather than the line carrying it', () => {
    for (const every of ['2 weeks', '0d', '5w', 5, 'w7', 'w1x0']) {
      const line = JSON.stringify({ op: 'set', id: 'n_2', title: 'Plants', every, c: 5, at: 500 });
      const back = decodeLog(`${JSON.stringify(header)}\n${line}\n`)!;
      expect(back.ops[0]).toMatchObject({ title: 'Plants' });
      expect(back.ops[0]).not.toHaveProperty('every');
      expect(back.skipped).toBe(0);
    }
  });
});

describe('duration and tick on the wire — W-5, W-6', () => {
  const swim: Op[] = [
    { op: 'create', id: 'n_3', parent: CALENDAR, kind: 'task', order: 'a1', c: 4, at: 400, dev: DEV },
    { op: 'set', id: 'n_3', title: 'Swim', minutes: 45, ticked: '2026-12-22', c: 5, at: 500, dev: DEV },
    { op: 'set', id: 'n_3', minutes: null, ticked: null, c: 6, at: 600, dev: DEV },
  ];

  it('survives a round trip, fourth root and all', () => {
    expect(decodeLog(encodeLog(header, swim))!.ops).toEqual(swim);
  });

  it('drops a value it cannot read, rather than the line carrying it', () => {
    for (const [minutes, ticked] of [[0, 'Tuesday'], [1441, '2026-12'], ['45', 5]]) {
      const line = JSON.stringify({ op: 'set', id: 'n_3', title: 'Swim', minutes, ticked, c: 5, at: 500 });
      const back = decodeLog(`${JSON.stringify(header)}\n${line}\n`)!;
      expect(back.ops[0]).toMatchObject({ title: 'Swim' });
      expect(back.ops[0]).not.toHaveProperty('minutes');
      expect(back.ops[0]).not.toHaveProperty('ticked');
    }
  });
});

describe('encodeLog', () => {
  it('writes a header line and one line per op', () => {
    const lines = encodeLog(header, ops).trim().split('\n');
    expect(lines).toHaveLength(4);
    expect(JSON.parse(lines[0]!)).toEqual(header);
  });

  it('leaves the device id off every op line — it is the header’s', () => {
    const lines = encodeLog(header, ops).trim().split('\n');
    for (const line of lines.slice(1)) expect(JSON.parse(line)).not.toHaveProperty('dev');
  });

  it('round-trips every op, device id and all', () => {
    const decoded = decodeLog(encodeLog(header, ops));
    expect(decoded?.header).toEqual(header);
    expect(decoded?.ops).toEqual(ops);
    expect(decoded?.skipped).toBe(0);
  });
});

describe('decodeLog', () => {
  it('skips a file it cannot read as a log at all — S-7', () => {
    expect(decodeLog('')).toBeNull();
    expect(decodeLog('half a jso')).toBeNull();
    expect(decodeLog('{"v":99,"dev":"aaaa0001","clock":{}}\n')).toBeNull();
    expect(decodeLog('{"dev":"aaaa0001"}\n')).toBeNull();
  });

  it('drops one unreadable op line rather than the device’s history', () => {
    const text = encodeLog(header, ops).trim() + '\n{"op":"set","id":\n';
    const decoded = decodeLog(text);
    expect(decoded?.ops).toHaveLength(3);
    expect(decoded?.skipped).toBe(1);
  });

  it('drops an op whose shape is wrong', () => {
    const text = `${JSON.stringify(header)}\n{"op":"create","id":"n_9","parent":"root","kind":"idea","order":"a1","c":1,"at":1}\n`;
    expect(decodeLog(text)?.skipped).toBe(1);
  });

  it('reads the kind an older build wrote as the kind this one has — K-1', () => {
    const text =
      `${JSON.stringify(header)}\n` +
      '{"op":"create","id":"n_9","parent":"root","kind":"list","order":"a1","c":1,"at":1}\n' +
      '{"op":"set","id":"n_9","kind":"list","c":2,"at":2}\n';
    const decoded = decodeLog(text);
    expect(decoded?.skipped).toBe(0);
    expect(decoded?.ops).toEqual([
      { op: 'create', id: 'n_9', parent: ROOT, kind: 'folder', order: 'a1', c: 1, at: 1, dev: DEV },
      { op: 'set', id: 'n_9', kind: 'folder', c: 2, at: 2, dev: DEV },
    ]);
  });

  it('reads a hand-written log with no trailing newline', () => {
    const text = `${JSON.stringify(header)}\n{"op":"delete","id":"n_1","c":9,"at":10}`;
    expect(decodeLog(text)?.ops).toEqual([{ op: 'delete', id: 'n_1', c: 9, at: 10, dev: DEV }]);
  });
});

describe('clockOf', () => {
  it('reads the vector back off the ops themselves', () => {
    expect(clockOf(ops)).toEqual({ [DEV]: 3 });
    expect(clockOf([])).toEqual({});
  });
});
