import type {CommandClient} from '../command-context.js';

// Older matches saved the native directory's generic label. Resolve it once
// when a card is used; callers persist changes under the existing match lock.
export async function refreshMemberNames(
  client: CommandClient, players: ({id: string; name: string} | null)[], limit = 48,
): Promise<boolean> {
  let changed = false;
  for (const player of players) {
    if (!player || player.id === client.authorId || player.name.trim().toLowerCase() !== 'member') continue;
    try {
      const name = await client.member.getName(player.id);
      if (!name.trim() || name === player.id || name.trim().toLowerCase() === 'member') continue;
      player.name = [...name].slice(0, limit).join('');
      changed = true;
    } catch {
      // Keep the current card usable; a later interaction can retry the lookup.
    }
  }
  return changed;
}
