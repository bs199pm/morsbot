export const MAX_XP = 200_000_000;
export const MAX_LEVEL = 99;

// RuneScape's standard skill formula, including both integer roundings.
// https://runescape.wiki/w/Experience
export function thresholds(doubling = 7): number[] {
  const result = [0];
  let points = 0;
  for (let n = 1; n < MAX_LEVEL; n++) {
    points += Math.floor(n + 300 * 2 ** (n / doubling));
    result.push(Math.floor(points / 4));
  }
  return result;
}

export function progress(xp: number, doubling = 7) {
  const table = thresholds(doubling);
  let level = 1;
  while (level < MAX_LEVEL && xp >= table[level]) level++;
  const next = level === MAX_LEVEL ? null : table[level];
  const earned = xp - table[level - 1];
  return {level, xp, next, earned, remaining: next === null ? 0 : next - xp,
    percent: next === null ? 100 : Math.floor(100 * earned / (next - table[level - 1]))};
}
