import type {InteractionContext} from '../command-context.js';
import {sections, type Baseline, type Section} from './sync.js';

export const liveVisible = (token: string, section: Section) => ({version: 1, condition: {op: 'any', conditions: [section, 'all'].map(scope => ({op: 'state', key: 'sync_live', equals: `${token}:${scope}`}))}});
export const progressBits = [64, 32, 16, 8, 4, 2, 1];

// Seven adjacent, conditionally visible widths encode an exact integer percent.
// Nine rows + the live flag fit the native 64-key viewer-state limit.
export class LiveProgress {
  private version = Date.now();
  private pending = Promise.resolve();
  constructor(private context: InteractionContext) {}
  send(baseline: Baseline, live: boolean): Promise<void> {
    const values: Record<string, boolean | string> = {sync_live: live ? `${this.context.options.progress_token}:${this.context.options.section ?? 'all'}` : ''};
    for (const section of sections) {
      const percent = Math.max(0, Math.min(100, baseline[section].percent ?? 0));
      for (const bit of progressBits) values[`${section}_${bit}`] = !!(percent & bit);
    }
    const version = ++this.version;
    // Serialize writes because the host rejects a version older than current state.
    this.pending = this.pending.then(async () => {
      const client = this.context.client as typeof this.context.client & {
        command: {request(body: Record<string, unknown>): Promise<unknown>};
      };
      await client.command.request({kind: 'write', operation_id: crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', ''),
        channel_id: this.context.channelId, action: {kind: 'viewer_state', post_id: this.context.source.post_id,
          revision: this.context.source.revision, viewer: this.context.userId, version, values, interaction: null, failed: false}});
    });
    return this.pending;
  }
}
