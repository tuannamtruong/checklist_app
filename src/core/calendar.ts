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
 * The date in the seven days from today that an activity is on.
 *
 * Weekly: the one date in the window carrying its `day`'s weekday — every
 * weekday occurs exactly once in seven days, which is what lets `ticked` be one
 * date. Once and ticked: the date it was ticked on, so it fades there and leaves
 * the view the day after (W-8). Once and unticked: its `day`, or today if that
 * has passed — carried, not rewritten (W-8). A row carrying no day at all is
 * read as today's, for the reason `agendaRows` reads one so.
 */
export function occurrenceOf(node: Node, now: number): string {
  const week = weekDays(now);
  const today = week[0]!;
  if (isWeekly(node)) {
    if (node.day === null) return today;
    const weekday = weekdayOf(node.day);
    return week.find((day) => weekdayOf(day) === weekday) ?? today;
  }
  if (node.ticked !== null) return node.ticked;
  return node.day === null || node.day < today ? today : node.day;
}

/** W-6 and W-9. Ticked is "ticked on this occurrence", never "ever ticked". */
export function isTickedOn(node: Node, now: number): boolean {
  return node.ticked !== null && node.ticked === occurrenceOf(node, now);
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
      return node !== undefined && occurrenceOf(node, now) === date;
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
    if (!isTickedOn(node, now)) total += node.minutes ?? 0;
  }
  return total;
}
