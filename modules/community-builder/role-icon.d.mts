import type {CommandClient} from '../command-context.js';
export function roleIcon(source: string | undefined, setupFile: URL, asset: Pick<CommandClient['asset'], 'roleIconImages'>): Promise<string | undefined>;
