// Count whole calendar months in UTC, clamping anniversaries to the month's
// last day (for example, January 31 to February 28), then elapsed days/minutes.
export function cleanStreakDuration(startedAt: number, now: number): string {
  if (now <= startedAt) return '0 minutes';
  const start = new Date(startedAt), end = new Date(now);
  const anniversary = (months: number) => {
    const date = new Date(startedAt);
    date.setUTCDate(1);
    date.setUTCMonth(start.getUTCMonth() + months);
    const last = new Date(date);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    date.setUTCDate(Math.min(start.getUTCDate(), last.getUTCDate()));
    return date.getTime();
  };
  let months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
  if (anniversary(months) > now) months--;
  const minutes = Math.floor((now - anniversary(months)) / 60000);
  const values: [number, string, string][] = [
    [Math.floor(months / 12), 'year', 'years'], [months % 12, 'month', 'months'],
    [Math.floor(minutes / 1440), 'day', 'days'], [Math.floor(minutes % 1440 / 60), 'hr', 'hrs'],
    [minutes % 60, 'minute', 'minutes'],
  ];
  return values.filter(([value, unit]) => value > 0 || unit === 'minute')
    .map(([value, singular, plural]) => `${value} ${value === 1 ? singular : plural}`).join(', ');
}
