// W-1 to W-10: Calendar, the fourth list — a week of activities by weekday.
//
// Which day an activity is on is not stored as such: `every` says weekly or
// once, `day` is the date (once) or carries the weekday (weekly), and the date
// it falls on in the seven days from today — its occurrence — is a read over
// `now`. A tick writes that date into `ticked`, so "ticked" is a comparison
// too, and next week's occurrence is a different date: W-9 with no write.
// Nothing here happens at midnight — requirements.md §4.7, past_decision.md §25.
//
// No clock here. `now` is a parameter, exactly as it is everywhere else in this
// layer.

import { dayKey } from './agenda';
import { childrenOf, type ResolvedTree } from './tree';
import { CALENDAR, type Node, type NodeId } from './types';

/** W-5. A day's worth, which is the most an activity can last. */
export const MAX_MINUTES = 1440;

/** The shape check the decoder runs, in the way `day`'s is run — op-log.ts. */
export function isMinutes(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_MINUTES;
}

/** A number from the editor, put in range, or null for an empty field. */
export function cleanMinutes(typed: number): number | null {
  if (!Number.isFinite(typed) || typed < 1) return null;
  return Math.min(Math.round(typed), MAX_MINUTES);
}

/** The weekday of a `YYYY-MM-DD`, 0 for Sunday, in local time like `dayKey`. */
export function weekdayOf(day: string): number {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1).getDay();
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function weekdayName(day: string): string {
  return WEEKDAY_NAMES[weekdayOf(day)]!;
}

export function shortWeekdayName(day: string): string {
  return weekdayName(day).slice(0, 3);
}

/** W-3. The seven days the week view draws, today first. */
export function weekDays(now: number): string[] {
  const days: string[] = [];
  for (let offset = 0; offset < 7; offset++) {
    const at = new Date(now);
    at.setDate(at.getDate() + offset);
    days.push(dayKey(at.getTime()));
  }
  return days;
}

/** W-7. Any period reads as weekly, so a hand-written `14d` is weekly rather than broken. */
export function isWeekly(node: Node): boolean {
  return node.every !== null;
}

/**
 * W-11 and W-12. A weekly activity's weekdays (0 for Sunday) and how many
 * occurrences it has before it stops, or null for never.
 *
 * Stored in `every`, the field that already says weekly or once, as
 * `w<weekdays>` with an optional `x<times>` — `w135x10` is Monday, Wednesday
 * and Friday, ten times. One field, so the merge, compaction, the conflict rows
 * and the log carry it as they carry any period — past_decision.md §25.12.
 */
export interface Repeat {
  days: number[];
  times: number | null;
}

const REPEAT = /^w([0-6]{1,7})(?:x([1-9][0-9]{0,2}))?$/;

/** W-12. Three digits, as a timely period has. */
export const MAX_TIMES = 999;

/** The shape check the decoder runs beside `isPeriod` — op-log.ts. */
export function isRepeat(value: unknown): value is string {
  return typeof value === 'string' && REPEAT.test(value);
}

/** Null for anything that is not the `w` shape, a `7d` included. */
export function parseRepeat(every: string | null | undefined): Repeat | null {
  const match = typeof every === 'string' ? REPEAT.exec(every) : null;
  if (!match) return null;
  return { days: [...new Set(match[1]!.split('').map(Number))].sort(), times: match[2] ? Number(match[2]) : null };
}

/** The stored shape, or null when no weekday is left — the caller's "once". */
export function formatRepeat(repeat: Repeat): string | null {
  const days = [...new Set(repeat.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  if (days.length === 0) return null;
  const times = repeat.times === null ? null : Math.min(Math.max(Math.round(repeat.times), 1), MAX_TIMES);
  return `w${days.join('')}${times === null || !Number.isFinite(times) ? '' : `x${times}`}`;
}

/**
 * The repeat a weekly row reads as: its own `w` shape, or — for a `7d` or any
 * period an older build wrote — `day`'s weekday, forever. Null for once.
 */
export function repeatOf(node: Node, now: number): Repeat | null {
  if (!isWeekly(node)) return null;
  return parseRepeat(node.every) ?? { days: [weekdayOf(node.day ?? dayKey(now))], times: null };
}

/** In words, for the log and the conflict rows: `Mon, Wed weekly, 10 times`. */
export function repeatLabel(repeat: Repeat): string {
  const days = repeat.days.map((d) => WEEKDAY_NAMES[d]!.slice(0, 3)).join(', ');
  return `${days} weekly${repeat.times === null ? '' : `, ${repeat.times} times`}`;
}

function addDays(day: string, count: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return dayKey(new Date(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + count).getTime());
}

/**
 * W-12. The date of a series' last occurrence: the `times`-th date on or after
 * `start` whose weekday is one of `days`. Arithmetic rather than a walk — the
 * first week from `start` holds each weekday once, so the n-th is a whole number
 * of weeks past one of those.
 */
export function lastOccurrence(start: string, repeat: Repeat): string | null {
  if (repeat.times === null || repeat.days.length === 0) return null;
  const first = weekdayOf(start);
  const offsets = repeat.days.map((d) => (d - first + 7) % 7).sort((a, b) => a - b);
  const n = repeat.times - 1;
  return addDays(start, Math.floor(n / offsets.length) * 7 + offsets[n % offsets.length]!);
}

/**
 * Every date in the seven days from today that an activity is on.
 *
 * Weekly: the dates in the window carrying one of its weekdays — each weekday
 * occurs exactly once in seven days. A `w` series starts at its `day` and ends
 * at its last occurrence (W-12); a `7d` from an older build has neither bound.
 * Once and ticked: the date it was ticked on, so it fades there and leaves the
 * view the day after (W-8). Once and unticked: its `day`, or today if that has
 * passed — carried, not rewritten (W-8). A row carrying no day at all is read
 * as today's, for the reason `agendaRows` reads one so.
 */
export function occurrencesOf(node: Node, now: number): string[] {
  const week = weekDays(now);
  const today = week[0]!;
  const repeat = repeatOf(node, now);
  if (repeat !== null) {
    const bounded = parseRepeat(node.every) !== null && node.day !== null;
    const start = bounded ? node.day! : today;
    const last = bounded ? lastOccurrence(start, repeat) : null;
    return week.filter(
      (day) => repeat.days.includes(weekdayOf(day)) && day >= start && (last === null || day <= last),
    );
  }
  if (node.ticked !== null) return [node.ticked];
  return [node.day === null || node.day < today ? today : node.day];
}

/** The first of `occurrencesOf`, or today when a finished series has none left. */
export function occurrenceOf(node: Node, now: number): string {
  return occurrencesOf(node, now)[0] ?? dayKey(now);
}

/**
 * W-6, W-9 and W-11. Whether the occurrence on `date` is ticked.
 *
 * One-time: `ticked` is that date. Weekly: `ticked` is the latest occurrence
 * ticked, and every occurrence up to it reads as ticked — one date for a series
 * on several weekdays, and next week's occurrences are later than it, so they
 * lapse with no write.
 */
export function isTickedOn(node: Node, now: number, date: string = occurrenceOf(node, now)): boolean {
  if (node.ticked === null) return false;
  return isWeekly(node) ? date <= node.ticked : node.ticked === date;
}

/** W-11. What unticking `date` writes for a weekly row: the day before it. */
export function dayBefore(date: string): string {
  return addDays(date, -1);
}

/** W-8. A one-time activity drawn on a later day than the one it was filed for. */
export function carriedFrom(node: Node, now: number): string | null {
  if (isWeekly(node) || node.day === null) return null;
  return node.day < occurrenceOf(node, now) ? node.day : null;
}

/** W-4. The activities on one date, in T-2's sibling order — the `only` set of a day. */
export function calendarIds(tree: ResolvedTree, date: string, now: number): ReadonlySet<NodeId> {
  return new Set(
    childrenOf(tree, CALENDAR).filter((id) => {
      const node = tree.nodes[id];
      return node !== undefined && occurrencesOf(node, now).includes(date);
    }),
  );
}

/** W-5. `45m`, `1h`, `1h 30m`. */
export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

/** W-5. What is left of a day: the minutes of its unticked activities. */
export function dayTotal(tree: ResolvedTree, date: string, now: number): number {
  let total = 0;
  for (const id of calendarIds(tree, date, now)) {
    const node = tree.nodes[id]!;
    if (!isTickedOn(node, now, date)) total += node.minutes ?? 0;
  }
  return total;
}
