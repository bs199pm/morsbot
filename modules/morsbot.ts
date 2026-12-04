import {SlashCommand, RequiresPermissions, Actions, Option} from '@pulchra/standard-library/commands';
import type {CommandContext} from './command-context.js';
import {terminalLog} from '@pulchra/standard-library/logging';
import {randomBytes} from 'node:crypto';
import {ProcessCommands} from './process-commands.js';

type Post = {post_id: string; channel_id: string; author_profile_id: string; created_at_ms: string; revision: string; deleted?: boolean};
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && !/^0+$/.test(value);
const DAY = 86400000;

export class MorsbotModule extends ProcessCommands {
  @SlashCommand('morsbot ping', 'Show request, processing and visible-response timings')
  async ping(context: CommandContext) {
    // The native reply and edit each authorize their own write. There are no
    // earlier side effects requiring a separate permission preflight.
    const editOperationId = randomBytes(16).toString('hex');
    let replyWriteMs: number | null = null;
    let finalReport: {text:string} | undefined;
    const trace = process.env['PULCHRA_COMMAND_TRACE'] === '1';
    const {requestToReceivedMs, queueMs, processingMs} = context.timing;
    const beforeSendMs = requestToReceivedMs === null ? null : requestToReceivedMs + queueMs + processingMs;
    const estimate = (ms: number | null) => ms === null ? 'unavailable (missing timestamp or clock skew)' : `~${ms.toFixed(2)} ms`;
    const timings = `User request → Morsbot received: ${estimate(requestToReceivedMs)}\n`
      + `Morsbot command processing: ${processingMs.toFixed(2)} ms\n`
      + `Queue wait: ${queueMs.toFixed(2)} ms\n`;
    const clockNote = 'Transit estimates depend on synchronized clocks.';
    context.onDisplayed(async receipt => {
      const editStarted = performance.now();
      const returnMs = beforeSendMs === null || receipt.elapsedMs < beforeSendMs ? null : receipt.elapsedMs - beforeSendMs;
      terminalLog('Ping result displayed', {source:'morsbot.command',fields:{event:'ping_displayed',
        requestToReceivedMs,queueMs,processingMs,returnMs,totalMs:receipt.elapsedMs}});
      // An uncertain edit retries with the same operation ID and bytes.
      finalReport ??= {text:timings + `Morsbot → visible to you: ${estimate(returnMs)}\n`
        + `Total request to first reply visible: ${receipt.elapsedMs} ms\n`
        + `Initial reply write: ${replyWriteMs === null ? 'unavailable' : replyWriteMs.toFixed(2) + ' ms'}\n` + clockNote};
      if (trace) terminalLog('Ping final edit started', {source:'morsbot.command',fields:{event:'ping_edit_started',atMs:Date.now(),invocationId:context.id,responseId:receipt.responseId,operationId:editOperationId}});
      try {
        await context.client.message.editPrivateReply(receipt.responseId, receipt.responseId, finalReport,
          {channelId:context.channelId,operationId:editOperationId});
        if (trace) terminalLog('Ping final edit committed', {source:'morsbot.command',fields:{event:'ping_edit_completed',atMs:Date.now(),invocationId:context.id,responseId:receipt.responseId,durationMs:performance.now()-editStarted}});
      } catch (error) {
        if (trace) terminalLog('Ping final edit failed', {source:'morsbot.command',level:'error',fields:{event:'ping_edit_failed',atMs:Date.now(),invocationId:context.id,responseId:receipt.responseId,durationMs:performance.now()-editStarted}});
        throw error;
      }
    });
    terminalLog('Ping response prepared', {source:'morsbot.command',fields:{event:'ping_response',requestToReceivedMs,queueMs,processingMs}});
    const writeStarted = performance.now();
    try {
      await context.replyPrivate(timings + 'Waiting for your client to confirm this response is visible. ' + clockNote);
      replyWriteMs = performance.now()-writeStarted;
      if (trace) terminalLog('Ping initial reply committed', {source:'morsbot.command',fields:{event:'ping_reply_completed',atMs:Date.now(),invocationId:context.id,durationMs:performance.now()-writeStarted}});
    } catch (error) {
      if (trace) terminalLog('Ping initial reply failed', {source:'morsbot.command',level:'error',fields:{event:'ping_reply_failed',atMs:Date.now(),invocationId:context.id,durationMs:performance.now()-writeStarted}});
      throw error;
    }
  }

  @SlashCommand('morsbot clear', 'Delete matching messages; without filters, clear the entire channel')
  @RequiresPermissions('administrator')
  @Actions('replyPrivate')
  @Option('channel', {type: 'channel', description: 'Channel to clear (defaults to this channel)'})
  @Option('user', {type: 'user', description: 'Delete only messages from this user'})
  @Option('days', {type: 'integer', description: 'Delete messages from the last X days (omit for all time)'})
  async clear(context: CommandContext) {
    const channel = context.options.channel ?? context.channelId, user = context.options.user, days = context.options.days;
    if (!validId(channel) || user !== undefined && !validId(user)) {
      await context.replyPrivate('Choose a valid channel and user.'); return;
    }
    if (days !== undefined && (typeof days !== 'number' || !Number.isSafeInteger(days) || days < 1 || !Number.isSafeInteger(days * DAY))) {
      await context.replyPrivate('Days must be a positive whole number.'); return;
    }
    const started = Date.now(), since = days === undefined ? 0 : started - Number(days) * DAY;
    const candidates = new Map<string, number>();
    let deleted = 0, skipped = 0, stopped = '';
    const checkTime = () => {
      if (Date.now() >= context.expiresAt - 5000) throw new Error('The command is nearing its time limit. Run it again to continue.');
    };
    try {
      if (!await context.client.permission.can('deleteMessage', {channelId: channel})) throw new Error('I cannot access the selected channel.');
      // Finish pagination before deleting: mutations can invalidate cursors or
      // shift offsets, which would otherwise silently leave messages behind.
      let cursor: string | null = null;
      const cursors = new Set<string>();
      do {
        checkTime();
        const result = await context.client.community.query({kind: 'posts', args: {
          channel_id: `channel05_${channel}`, page: {cursor, limit: 100},
        }}) as {kind: string; args?: {value?: {rows: Post[]; next_cursor: string | null}}};
        const page = result.args?.value;
        if (result.kind !== 'posts' || !Array.isArray(page?.rows)
            || !(page.next_cursor === null || typeof page.next_cursor === 'string' && page.next_cursor.length > 0)) {
          throw new Error('Could not read the channel message history.');
        }
        for (const row of page.rows) {
          if (row.channel_id !== `channel05_${channel}`) throw new Error('Message history returned the wrong channel.');
          if (row.deleted || user !== undefined && row.author_profile_id !== `profile05_${user}`) continue;
          const time = Number(row.created_at_ms), revision = Number(row.revision), message = row.post_id.replace(/^post05_/, '');
          if (!validId(message) || !Number.isSafeInteger(revision) || revision < 1
              || !/^\d+$/.test(row.created_at_ms) || !Number.isSafeInteger(time)) throw new Error('Message history contains an invalid message.');
          if (time >= since && time <= started) candidates.set(message, revision);
        }
        cursor = page.next_cursor;
        if (cursor && cursors.has(cursor)) throw new Error('Message history pagination did not advance.');
        if (cursor) cursors.add(cursor);
      } while (cursor);
      for (const [message, revision] of candidates) {
        checkTime();
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([context.id, channel, message, revision])));
        const operationId = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
        try {
          await context.client.message.delete(message, revision, {channelId: channel, operationId});
          deleted++;
        } catch (error) {
          const status = (error as {status?: number})?.status;
          if (status === 404 || status === 409) {skipped++; continue;}
          throw error;
        }
      }
    } catch (error) {
      const failure = error as {status?: number; uncertain?: boolean};
      stopped = failure?.status === 403 ? 'I need permission to view the channel and Moderate messages to delete other users\' messages.'
        : failure?.uncertain ? 'A deletion could not be confirmed. Check the channel before running clear again.'
        : error instanceof Error ? error.message : 'The clear operation could not finish.';
    }
    await context.replyPrivate(`Deleted ${deleted} message${deleted === 1 ? '' : 's'} in the selected channel.`
      + (skipped ? ` Skipped ${skipped} messages that changed or were already deleted. Run again to retry changed messages.` : '')
      + (stopped ? ` Clear stopped: ${stopped}` : ''));
  }

}
