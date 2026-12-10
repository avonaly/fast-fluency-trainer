// Scheduling-day arithmetic. The day rolls over at `hour` local time (default
// 4 a.m., as in Anki), so a late-evening session counts for that day.

export function dayStart(now: Date | number, hour = 4): Date {
  const d = new Date(now);
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, 0, 0, 0);
  if (d.getTime() < s.getTime()) s.setDate(s.getDate() - 1);
  return s;
}

export function nextDayStart(now: Date | number, hour = 4): Date {
  const s = dayStart(now, hour);
  // setDate keeps the local wall-clock hour across DST changes.
  s.setDate(s.getDate() + 1);
  return s;
}

/** Local calendar date of the scheduling day, "YYYY-MM-DD". */
export function dayKey(now: Date | number, hour = 4): string {
  const s = dayStart(now, hour);
  const m = String(s.getMonth() + 1).padStart(2, '0');
  const dd = String(s.getDate()).padStart(2, '0');
  return `${s.getFullYear()}-${m}-${dd}`;
}

/** Start of the scheduling day `n` days before the one containing `now`. */
export function daysAgoStart(now: Date | number, n: number, hour = 4): Date {
  const s = dayStart(now, hour);
  s.setDate(s.getDate() - n);
  return s;
}
