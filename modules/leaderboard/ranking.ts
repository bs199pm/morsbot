export function rankedEntries<T extends {id: string; score: number}>(entries: T[], botId: string): T[] {
  return entries.filter(entry => entry.id !== botId && entry.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}
