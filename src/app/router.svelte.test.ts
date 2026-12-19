import { describe, expect, it } from 'vitest';
import {
  CALENDAR_HREF,
  CALENDAR_WEEK_HREF,
  hrefOf,
  routeOf,
  TAGS_HREF, TIMELY_HREF, TODAY_HREF, TOMORROW_HREF,
} from './router.svelte';

describe('the two day routes — G-7', () => {
  it('are routes of their own rather than one carrying which list', () => {
    expect(routeOf('#/today')).toEqual({ name: 'today' });
    expect(routeOf('#/tomorrow')).toEqual({ name: 'tomorrow' });
    expect(TODAY_HREF).toBe('#/today');
    expect(TOMORROW_HREF).toBe('#/tomorrow');
  });

  it('round-trip, so a nav entry and a deep link are the same thing — X-8', () => {
    for (const hash of ['#/today', '#/tomorrow', '#/timely', '#/tags', '#/done', '#/', '#/n/n_1']) {
      expect(hrefOf(routeOf(hash))).toBe(hash);
    }
  });

  it('leave anything else to the recovery page — X-11', () => {
    expect(routeOf('#/yesterday')).toEqual({ name: 'unknown', hash: '/yesterday' });
  });
});

describe('the Timely route — R-8', () => {
  it('is a third route beside the two days', () => {
    expect(routeOf('#/timely')).toEqual({ name: 'timely' });
    expect(TIMELY_HREF).toBe('#/timely');
    expect(hrefOf({ name: 'timely' })).toBe('#/timely');
  });
});

describe('the Calendar routes — W-2', () => {
  it('are today and the week, two places rather than one with a setting', () => {
    expect(routeOf('#/calendar')).toEqual({ name: 'calendar', week: false });
    expect(routeOf('#/calendar/week')).toEqual({ name: 'calendar', week: true });
    expect(CALENDAR_HREF).toBe('#/calendar');
    expect(CALENDAR_WEEK_HREF).toBe('#/calendar/week');
  });
});

describe('the Tags route — A-7', () => {
  it('is a place like every other nav entry, so it is linkable', () => {
    expect(routeOf('#/tags')).toEqual({ name: 'tags', tags: [] });
    expect(TAGS_HREF).toBe('#/tags');
    expect(hrefOf({ name: 'tags', tags: [] })).toBe('#/tags');
  });

  it('carries the chosen tags, so a list of rows is linkable too — F-5', () => {
    expect(routeOf('#/tags/town')).toEqual({ name: 'tags', tags: ['town'] });
    expect(routeOf('#/tags/errand,town')).toEqual({ name: 'tags', tags: ['errand', 'town'] });
    expect(hrefOf({ name: 'tags', tags: ['errand', 'town'] })).toBe('#/tags/errand,town');
  });

  it('cleans what it is handed, so a hand-typed fragment means one tag — A-1', () => {
    expect(routeOf('#/tags/%23Town')).toEqual({ name: 'tags', tags: ['town'] });
    expect(routeOf('#/tags/,')).toEqual({ name: 'tags', tags: [] });
  });

  it('round-trips a tag holding a space', () => {
    expect(hrefOf(routeOf('#/tags/day%20trip'))).toBe('#/tags/day%20trip');
  });
});
