import { describe, expect, it } from 'vitest';
import { dayKey, dayStart, nextDayStart } from '../src/core/day';
import { local } from './helpers';

describe('4 a.m. day boundary', () => {
  it('runs in a DST time zone (sanity)', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('America/New_York');
  });

  it('a late-evening and after-midnight session count for the same day', () => {
    expect(dayKey(local(2026, 12, 10, 21, 30))).toBe('2026-12-10');
    expect(dayKey(local(2026, 12, 11, 0, 30))).toBe('2026-12-10');
    expect(dayKey(local(2026, 12, 11, 3, 59))).toBe('2026-12-10');
    expect(dayKey(local(2026, 12, 11, 4, 0))).toBe('2026-12-11');
  });

  it('day start and next day start are 4 a.m. local', () => {
    const now = local(2026, 12, 11, 2, 0);
    expect(dayStart(now).getTime()).toBe(local(2026, 12, 10, 4));
    expect(nextDayStart(now).getTime()).toBe(local(2026, 12, 11, 4));
  });

  it('stays at 4 a.m. local across DST changes', () => {
    // US DST starts 2026-03-08 and ends 2026-11-01.
    expect(nextDayStart(local(2026, 3, 7, 12)).getTime()).toBe(local(2026, 3, 8, 4));
    expect(nextDayStart(local(2026, 10, 31, 12)).getTime()).toBe(local(2026, 11, 1, 4));
    expect(new Date(nextDayStart(local(2026, 3, 8, 12))).getHours()).toBe(4);
  });

  it('honours a custom rollover hour', () => {
    expect(dayKey(local(2026, 12, 11, 2, 0), 0)).toBe('2026-12-11');
  });
});
