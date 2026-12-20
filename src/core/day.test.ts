import { describe, expect, it } from 'vitest';
import { dayKey } from './day';

describe('the day key', () => {
  it('is the local date, zero-padded', () => {
    expect(dayKey(new Date(2026, 0, 3, 23, 30).getTime())).toBe('2026-01-03');
  });
});
