import type {CommandClient} from '../../command-context.js';
import {categoryPickerScript} from './category-picker.script.js';

export type Category = {id: string; name: string};
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && !/^0+$/.test(value);
const directoryVersion = async (rows: Category[]) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(JSON.stringify(rows.map(({id, name}) => [id, name]))))), b => b.toString(16).padStart(2, '0')).join('');

export class CategoryDirectory {
  private cache = new Map<string, {expires: number; rows: Promise<Category[]>}>();
  invalidate(client: Pick<CommandClient, 'communityId'>) {this.cache.delete(client.communityId);}
  async load(client: CommandClient): Promise<Category[]> {
    const cached = this.cache.get(client.communityId);
    if (cached && cached.expires > Date.now()) return cached.rows;
    const rows = (async () => {
      const categories = new Map<string, Category>(), seen = new Set<string>();
      let cursor: string | null = null;
      do {
        const result = await client.community.query({kind: 'channel_groups', args: {page: {cursor, limit: 100}}}) as
          {kind: string; args?: {value?: {rows: {channel_group_id: string; name: string}[]; next_cursor?: string | null}}};
        if (result.kind !== 'channel_groups' || !Array.isArray(result.args?.value?.rows)) throw new Error('Categories unavailable.');
        for (const row of result.args.value.rows) {
          const id = typeof row.channel_group_id === 'string' ? row.channel_group_id.replace(/^channel_group05_/, '') : '';
          if (!validId(id) || typeof row.name !== 'string') throw new Error('Invalid category directory.');
          let name = row.name.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim() || 'Unnamed category';
          while (new TextEncoder().encode(name).length > 120) name = [...name].slice(0, -1).join('');
          categories.set(id, {id, name});
        }
        cursor = result.args.value.next_cursor ?? null;
        if (cursor !== null && (typeof cursor !== 'string' || !cursor || seen.has(cursor))) throw new Error('Category pagination did not advance.');
        if (cursor) seen.add(cursor);
      } while (cursor);
      return [...categories.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', {numeric: true}) || a.id.localeCompare(b.id));
    })();
    this.cache.set(client.communityId, {expires: Date.now() + 30000, rows});
    try {return await rows;} catch (error) {this.invalidate(client); throw error;}
  }
  async data(client: CommandClient, categoryId: string | null) {
    const rows = await this.load(client), selected = rows.findIndex(row => row.id === categoryId);
    return {script: categoryPickerScript(rows.map(row => row.name)), directoryVersion: await directoryVersion(rows), choice: String(selected),
      categoryLabel: selected < 0 ? categoryId ? 'Unavailable category' : 'Choose a category' : rows[selected].name};
  }
  async resolve(client: CommandClient, options: Record<string, string | number | boolean>) {
    const choice = options.category_choice;
    if (choice === undefined || choice === '' || choice === '-1') return options.category ?? '';
    const rows = await this.load(client);
    if (!/^\d+$/.test(String(choice)) || !rows[Number(choice)] || options.category_directory_version !== await directoryVersion(rows)) {
      throw new Error('The category list changed. Reopen settings and select the category again.');
    }
    return rows[Number(choice)].id;
  }
}
