import {SlashCommand, Actions, Option} from '@pulchra/standard-library/commands';
import type {CommandClient, CommandContext, InteractionContext} from './command-context.js';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import {renderEmbed} from './shared/render-card.js';
import {LeaderboardEmbed, leaderboardDropdown} from './leaderboard/board.embed.js';
import {dropdownScript} from './shared/dropdown/dropdown.js';

const DAY = 86400000;
const categories = ['levels', 'daily_streaks', 'starboard', 'top_yappers'] as const;
type Category = typeof categories[number];
type Entry = {id: string; score: number; value: string};
type Source = {leaderboardEntries(client: CommandClient): Promise<{entries: Entry[]; notice?: string}>};
type Snapshot = {day: number; ranks: Partial<Record<Category, string[]>>};
type History = {version: 1; snapshots: Snapshot[]};
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) && !/^0+$/.test(v);

export class LeaderboardModule {
  private locks = new Map<string, Promise<unknown>>();
  private runtimes = new Map<string, {timer?: ReturnType<typeof setTimeout>}>();
  constructor(private readonly directory: URL, private readonly sources: Record<Category, Source>, private readonly now: () => number = Date.now) {}

  private file(community: string) {
    if (!validId(community)) throw new Error('Invalid leaderboard community.');
    return new URL(`${community}/history.json`, this.directory);
  }
  private async locked<T>(community: string, work: () => Promise<T>): Promise<T> {
    const pending = (this.locks.get(community) ?? Promise.resolve()).catch(() => {}).then(work);
    this.locks.set(community, pending);
    try {return await pending;} finally {if (this.locks.get(community) === pending) this.locks.delete(community);}
  }
  private async standings(client: CommandClient) {
    return this.locked(client.communityId, async () => {
      const history = (await readJson(this.file(client.communityId)) ?? {version: 1, snapshots: []}) as History;
      if (history.version !== 1 || !Array.isArray(history.snapshots) || history.snapshots.some(s =>
        !Number.isSafeInteger(s.day) || !s.ranks || categories.some(c => {
          const ranks = s.ranks[c];
          return !(c === 'top_yappers' && ranks === undefined) && (!Array.isArray(ranks) || !ranks.every(validId) || new Set(ranks).size !== ranks.length);
        }))) throw new Error('Invalid leaderboard history.');
      const boards = await Promise.all(categories.map(async category => {
        const board = await this.sources[category].leaderboardEntries(client);
        return {...board, entries: board.entries.filter(e => e.id !== client.authorId && e.score > 0)
          .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))};
      }));
      const day = Math.floor(this.now() / DAY);
      const today = history.snapshots.find(s => s.day === day);
      if (!today) {
        history.snapshots = history.snapshots.filter(s => s.day >= day - 30 && s.day < day);
        history.snapshots.push({day, ranks: Object.fromEntries(categories.map((c, i) => [c, boards[i].entries.map(e => e.id)])) as Snapshot['ranks']});
        await writeJson(this.file(client.communityId), history);
      } else if (today.ranks.top_yappers === undefined) {
        today.ranks.top_yappers = boards[categories.indexOf('top_yappers')].entries.map(e => e.id);
        await writeJson(this.file(client.communityId), history);
      }
      return {history, boards, day};
    });
  }
  // Called independently of commands so quiet days also have comparison data.
  async capture(client: CommandClient) {await this.standings(client);}

  private selection(options: CommandContext['options']) {
    const category = options.category ?? 'levels', days = options.days ?? options.selected_days ?? 7, page = options.page ?? 1;
    if (!categories.includes(category as Category) || ![7, 30].includes(days as number) ||
      typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1) return null;
    return {category: category as Category, days: days as number, page};
  }
  private async card(client: CommandClient, selection: NonNullable<ReturnType<LeaderboardModule['selection']>>) {
    const {category, days} = selection, {history, boards, day} = await this.standings(client);
    const board = boards[categories.indexOf(category)], previous = history.snapshots.find(s => s.day === day - days && s.ranks[category] !== undefined);
    const oldRanks = new Map(previous?.ranks[category]?.map((id, i) => [id, i + 1]));
    const pages = Math.max(1, Math.ceil(board.entries.length / 10)), page = Math.min(selection.page, pages);
    const rows = board.entries.slice((page - 1) * 10, page * 10).map((entry, i) => {
      const rank = (page - 1) * 10 + i + 1, before = oldRanks.get(entry.id), delta = before === undefined ? 0 : before - rank;
      return {...entry, rank, change: !previous ? '--' : before === undefined ? 'NEW' : delta > 0 ? `+${delta}` : delta < 0 ? String(delta) : '--',
        tone: delta > 0 ? 'up' : delta < 0 ? 'down' : 'same'};
    });
    const categoryDropdown = leaderboardDropdown(category);
    return renderEmbed(LeaderboardEmbed, {category, categoryDropdown, script: dropdownScript(categoryDropdown), days, page, pages, rows, total: board.entries.length,
      notice: board.notice ?? '', comparison: previous
        ? `Rank change since ${new Date((day - days) * DAY).toISOString().slice(0, 10)} (UTC).`
        : ''});
  }
  @SlashCommand('leaderboard', 'View Levels, Daily Streaks, Starboard and Top Yappers rankings')
  @Actions('sendEmbed', 'reply', 'replyPrivate')
  @Option('category', {description: 'Choose a leaderboard (default: Levels)', choices: [
    {label: 'Levels', value: 'levels'},
    {label: 'Daily Streaks', value: 'daily_streaks'},
    {label: 'Starboard', value: 'starboard'},
    {label: 'Top Yappers', value: 'top_yappers'},
  ]})
  async show(context: CommandContext) {
    const selection = this.selection({category: context.options.category ?? 'levels'});
    if (!selection) {await context.replyPrivate('Choose levels, daily_streaks, starboard or top_yappers.'); return;}
    await context.reply({text: '', embedHtml: await this.card(context.client, selection)});
  }
  async update(context: InteractionContext) {
    const selection = this.selection(context.options);
    if (!selection) return;
    await context.update(await this.card(context.client, selection));
  }
  async start(client: CommandClient, {signal, log = () => {}}: {signal?: AbortSignal; log?: (message: string) => void} = {}) {
    clearTimeout(this.runtimes.get(client.communityId)?.timer);
    const runtime: {timer?: ReturnType<typeof setTimeout>} = {};
    this.runtimes.set(client.communityId, runtime);
    const running = () => !signal?.aborted && this.runtimes.get(client.communityId) === runtime;
    const run = async () => {
      if (!running()) return;
      let retry = false;
      try {await this.capture(client);} catch (error) {retry = true; log(`Leaderboard snapshot failed: ${(error as Error).message}`);}
      if (running()) {
        runtime.timer = setTimeout(() => void run(), retry ? 30000 : DAY - this.now() % DAY);
        (runtime.timer as unknown as {unref?: () => void}).unref?.();
      }
    };
    signal?.addEventListener('abort', () => {
      clearTimeout(runtime.timer);
      if (this.runtimes.get(client.communityId) === runtime) this.runtimes.delete(client.communityId);
    }, {once: true});
    await run();
  }
}
