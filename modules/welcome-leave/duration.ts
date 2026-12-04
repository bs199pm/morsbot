// Calendar years/months in UTC, followed by elapsed days/hours/minutes/seconds.
export function membershipDuration(startMs: number | null, endMs: number): string {
  if (startMs === null || !Number.isSafeInteger(startMs) || startMs <= 0 || startMs > endMs
      || !Number.isSafeInteger(endMs) || endMs > 8640000000000000) return '';
  const start = new Date(startMs), end = new Date(endMs);
  const atMonth = (months: number) => {
    const date = new Date(startMs);
    date.setUTCDate(1);
    date.setUTCMonth(start.getUTCMonth() + months);
    const lastDay = new Date(date.getTime());
    lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
    date.setUTCDate(Math.min(start.getUTCDate(), lastDay.getUTCDate()));
    return date.getTime();
  };
  let months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
  if (atMonth(months) > endMs) --months;
  let remaining = endMs - atMonth(months);
  const values: [string, number][] = [['year', Math.floor(months / 12)], ['month', months % 12]];
  for (const [unit, milliseconds] of [['day', 86400000], ['hour', 3600000], ['minute', 60000], ['second', 1000]] as const) {
    values.push([unit, Math.floor(remaining / milliseconds)]);
    remaining %= milliseconds;
  }
  const parts = values.filter(([, count]) => count > 0)
    .map(([unit, count]) => `${count.toLocaleString('en-US')} ${unit}${count === 1 ? '' : 's'}`);
  if (!parts.length) return '0 seconds';
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}
