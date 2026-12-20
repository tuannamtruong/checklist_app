import { describe, expect, it } from 'vitest';
import {
  calendarIds,
  formatRepeat,
  lastOccurrence,
  occurrencesOf,
  parseRepeat,
  carriedFrom,
  dayTotal,
  formatMinutes,
  isMinutes,
  isTickedOn,
  occurrenceOf,
  weekDays,
  weekdayName,
} from './calendar';
import { archivedRows } from './done';
import {
  canMoveTo,
  createLastChild,
  createSiblingBelow,
  setCalendarDay,
  setCalendarRepeat,
  setEvery,
  setMinutes,
  tickCalendar,
} from './edit';
import { FakeContext, Session } from './test-support';
import { CALENDAR, TIMELY } from './types';

/** 2026-12-19, a Saturday, 10:00 local — the request's own example. */
const SAT = new Date(2026, 11, 19, 10).getTime();
const DAY = 86_400_000;

function activity(
  session: Session,
  ctx: FakeContext,
  title: string,
  day: string,
  every: string | null = '7d',
): string {
  const ops = createLastChild(session.tree, ctx.tick(), CALENDAR, { title, day, every });
  session.apply(ops);
  return ops[0]!.id;
}

describe('the week — W-3', () => {
  it('starts at today and runs six days on', () => {
    expect(weekDays(SAT)).toEqual([
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
    ]);
    expect(weekdayName('2026-12-19')).toBe('Saturday');
    expect(weekdayName('2026-12-25')).toBe('Friday');
  });
});

describe('the occurrence — W-4, W-7, W-8', () => {
  it('puts a weekly activity on its weekday in the window, whichever week its day is in', () => {
    const session = new Session();
    const ctx = new FakeContext();
    // A Tuesday three weeks back, and a Saturday two weeks on.
    const tue = activity(session, ctx, 'Swim', '2026-12-01');
    const sat = activity(session, ctx, 'Run', '2027-01-02');
    expect(occurrenceOf(session.tree.nodes[tue]!, SAT)).toBe('2026-12-22');
    expect(occurrenceOf(session.tree.nodes[sat]!, SAT)).toBe('2026-12-19');
  });

  it('carries a one-time activity left unticked into today, writing nothing', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Dentist', '2026-12-15', null);
    const before = session.ops.length;
    expect(occurrenceOf(session.tree.nodes[id]!, SAT)).toBe('2026-12-19');
    expect(carriedFrom(session.tree.nodes[id]!, SAT)).toBe('2026-12-15');
    expect(calendarIds(session.tree, '2026-12-19', SAT).has(id)).toBe(true);
    expect(session.ops.length).toBe(before);
  });

  it('keeps a one-time activity on its own day when that is still to come', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Party', '2026-12-24', null);
    expect(occurrenceOf(session.tree.nodes[id]!, SAT)).toBe('2026-12-24');
    expect(carriedFrom(session.tree.nodes[id]!, SAT)).toBeNull();
  });

  it('lets a ticked one-time activity fade on its day and leave the view the day after', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Dentist', '2026-12-15', null);
    session.apply(tickCalendar(session.tree, ctx.at(SAT), id));
    expect(isTickedOn(session.tree.nodes[id]!, SAT)).toBe(true);
    expect(calendarIds(session.tree, '2026-12-19', SAT).has(id)).toBe(true);
    const sunday = SAT + DAY;
    expect(weekDays(sunday).some((day) => calendarIds(session.tree, day, sunday).has(id))).toBe(false);
  });
});

describe('the tick — W-6, W-9', () => {
  it('writes the occurrence date, never done, and keeps the row out of the Done view', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Swim', '2026-12-22');
    const ops = tickCalendar(session.tree, ctx.at(SAT), id);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: 'set', ticked: '2026-12-22' });
    expect(ops[0]).not.toHaveProperty('done');
    session.apply(ops);
    expect(session.tree.nodes[id]!.done).toBe(false);
    expect(archivedRows(session.tree)).toEqual([]);
  });

  it('lapses next week with no write', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Swim', '2026-12-22');
    session.apply(tickCalendar(session.tree, ctx.at(SAT), id));
    expect(isTickedOn(session.tree.nodes[id]!, SAT)).toBe(true);
    // Wednesday: Tuesday's occurrence has passed and the next is the 29th.
    const wed = SAT + 4 * DAY;
    expect(isTickedOn(session.tree.nodes[id]!, wed)).toBe(false);
  });

  it('unticks the occurrence on screen when pressed again', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Swim', '2026-12-22');
    session.apply(tickCalendar(session.tree, ctx.at(SAT), id));
    session.apply(tickCalendar(session.tree, ctx.at(SAT + 1), id));
    // W-11. Weekly: the day before, so nothing from this occurrence on reads ticked.
    expect(session.tree.nodes[id]!.ticked).toBe('2026-12-21');
    expect(isTickedOn(session.tree.nodes[id]!, SAT)).toBe(false);
  });

  it('unticks a one-time activity to null', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Dentist', '2026-12-22', null);
    session.apply(tickCalendar(session.tree, ctx.at(SAT), id));
    session.apply(tickCalendar(session.tree, ctx.at(SAT + 1), id));
    expect(session.tree.nodes[id]!.ticked).toBeNull();
  });
});

describe('duration — W-5', () => {
  it('formats minutes as the row prints them', () => {
    expect(formatMinutes(45)).toBe('45m');
    expect(formatMinutes(60)).toBe('1h');
    expect(formatMinutes(90)).toBe('1h 30m');
  });

  it('accepts 1 to 1440 whole minutes and nothing else', () => {
    for (const good of [1, 45, 1440]) expect(isMinutes(good)).toBe(true);
    for (const bad of [0, 1441, 2.5, '45', null]) expect(isMinutes(bad)).toBe(false);
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Run', '2026-12-19');
    expect(setMinutes(session.tree, ctx, id, 2000)).toEqual([]);
  });

  it('totals the unticked activities of a day', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const run = activity(session, ctx, 'Run', '2026-12-19');
    const read = activity(session, ctx, 'Read', '2026-12-19');
    activity(session, ctx, 'Swim', '2026-12-22');
    session.apply(setMinutes(session.tree, ctx.tick(), run, 30));
    session.apply(setMinutes(session.tree, ctx.tick(), read, 45));
    expect(dayTotal(session.tree, '2026-12-19', SAT)).toBe(75);
    session.apply(tickCalendar(session.tree, ctx.at(SAT), run));
    expect(dayTotal(session.tree, '2026-12-19', SAT)).toBe(45);
  });
});

describe('repeat and day — W-7, W-10', () => {
  it('turns a weekly activity into a one-time one and back', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Swim', '2026-12-01');
    session.apply(setEvery(session.tree, ctx.tick(), id, null));
    // Once, and its day has passed: carried into today.
    expect(occurrenceOf(session.tree.nodes[id]!, SAT)).toBe('2026-12-19');
    session.apply(setEvery(session.tree, ctx.tick(), id, '7d'));
    expect(occurrenceOf(session.tree.nodes[id]!, SAT)).toBe('2026-12-22');
  });

  it('moves an activity to another day and clears its tick in the same op', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Dentist', '2026-12-19', null);
    session.apply(tickCalendar(session.tree, ctx.at(SAT), id));
    const ops = setCalendarDay(session.tree, ctx.tick(), id, '2026-12-23');
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ day: '2026-12-23', ticked: null });
    session.apply(ops);
    expect(occurrenceOf(session.tree.nodes[id]!, SAT)).toBe('2026-12-23');
  });

  it('gives a row made with Enter the day and repeat of the row it was made from', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Swim', '2026-12-25');
    const ops = createSiblingBelow(session.tree, ctx.tick(), id);
    session.apply(ops);
    const made = session.tree.nodes[ops[0]!.id]!;
    expect(made.day).toBe('2026-12-25');
    expect(made.every).toBe('7d');
  });
});

describe('one level, one root — W-1', () => {
  it('refuses a move into an activity and a move out of Calendar', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const a = activity(session, ctx, 'Run', '2026-12-19');
    const b = activity(session, ctx, 'Read', '2026-12-19');
    expect(canMoveTo(session.tree, b, a)).toBe(false);
    expect(canMoveTo(session.tree, b, TIMELY)).toBe(false);
    expect(canMoveTo(session.tree, b, CALENDAR)).toBe(true);
  });
});

describe('several weekdays, so many times — W-11, W-12', () => {
  it('spells and reads the repeat in `every`', () => {
    expect(formatRepeat({ days: [5, 1, 3, 1], times: 10 })).toBe('w135x10');
    expect(formatRepeat({ days: [2], times: null })).toBe('w2');
    expect(formatRepeat({ days: [], times: null })).toBeNull();
    expect(parseRepeat('w135x10')).toEqual({ days: [1, 3, 5], times: 10 });
    expect(parseRepeat('7d')).toBeNull();
  });

  it('puts a series on each of its weekdays in the window, starting today', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Gym', '2026-12-22');
    session.apply(setCalendarRepeat(session.tree, ctx.at(SAT), id, { days: [1, 3, 5], times: null }));
    const node = session.tree.nodes[id]!;
    expect(node.every).toBe('w135');
    expect(node.day).toBe('2026-12-19');
    expect(occurrencesOf(node, SAT)).toEqual(['2026-12-21', '2026-12-23', '2026-12-25']);
    expect(calendarIds(session.tree, '2026-12-23', SAT).has(id)).toBe(true);
  });

  it('stops after its count, counted from when it was set', () => {
    // Mon and Wed from Sat 19th, three times: Mon 21, Wed 23, Mon 28.
    expect(lastOccurrence('2026-12-19', { days: [1, 3], times: 3 })).toBe('2026-12-28');
    expect(lastOccurrence('2026-12-21', { days: [1], times: 1 })).toBe('2026-12-21');
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Gym', '2026-12-19');
    session.apply(setCalendarRepeat(session.tree, ctx.at(SAT), id, { days: [1, 3], times: 3 }));
    const node = session.tree.nodes[id]!;
    expect(occurrencesOf(node, SAT)).toEqual(['2026-12-21', '2026-12-23']);
    expect(occurrencesOf(node, SAT + 7 * DAY)).toEqual(['2026-12-28']);
    expect(occurrencesOf(node, SAT + 14 * DAY)).toEqual([]);
  });

  it('reads every occurrence up to the latest tick as ticked', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Gym', '2026-12-19');
    session.apply(setCalendarRepeat(session.tree, ctx.at(SAT), id, { days: [1, 3], times: null }));
    session.apply(tickCalendar(session.tree, ctx.at(SAT), id, '2026-12-23'));
    const node = session.tree.nodes[id]!;
    expect(isTickedOn(node, SAT, '2026-12-21')).toBe(true);
    expect(isTickedOn(node, SAT, '2026-12-23')).toBe(true);
    session.apply(tickCalendar(session.tree, ctx.at(SAT), id, '2026-12-23'));
    expect(isTickedOn(session.tree.nodes[id]!, SAT, '2026-12-21')).toBe(true);
    expect(isTickedOn(session.tree.nodes[id]!, SAT, '2026-12-23')).toBe(false);
  });

  it('turns once on the first occurrence, with the tick cleared', () => {
    const session = new Session();
    const ctx = new FakeContext();
    const id = activity(session, ctx, 'Gym', '2026-12-19');
    session.apply(setCalendarRepeat(session.tree, ctx.at(SAT), id, { days: [2], times: null }));
    session.apply(tickCalendar(session.tree, ctx.at(SAT), id));
    session.apply(setCalendarRepeat(session.tree, ctx.at(SAT), id, null));
    const node = session.tree.nodes[id]!;
    expect(node).toMatchObject({ every: null, day: '2026-12-22', ticked: null });
    expect(setCalendarRepeat(session.tree, ctx.at(SAT), id, null)).toEqual([]);
  });
});
