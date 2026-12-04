import {defaultProfile} from './desktop/profile.mjs';
import {requestedPermissions} from './desktop/bot-permissions.mjs';
import {activeCommands, welcomeLeave, polls, morsReply, starboard, roles, dailyStreak, cleanStreak, levels, trials, leaderboard, stats, music} from './.build/commands.js';
import {ModulesRuntime} from './desktop/modules-runtime.mjs';
import {runModule, interactions} from './desktop/command-interactions.mjs';
import {terminalLog} from '@pulchra/standard-library/logging';
export const modulesRuntime = new ModulesRuntime({music,levels,polls,trials,'daily-streak':dailyStreak,'clean-streak':cleanStreak,leaderboard,stats}, activeCommands, runModule);
function invalidateChannels(client) {
  runModule({module:'music', communityId:client.communityId ?? null}, () => music.invalidateChannels(client));
  runModule({module:'stats', communityId:client.communityId ?? null}, () => stats.invalidateChannels(client));
  runModule({module:'levels', communityId:client.communityId ?? null}, () => levels.invalidateChannels(client));
  runModule({module:'trials', communityId:client.communityId ?? null}, () => trials.invalidateChannels(client));
  runModule({module:'welcome-leave', communityId:client.communityId ?? null}, () => welcomeLeave.invalidateChannels(client));
  runModule({module:'starboard', communityId:client.communityId ?? null}, () => starboard.invalidateChannels(client));
  runModule({module:'daily-streak', communityId:client.communityId ?? null}, () => dailyStreak.invalidateChannels(client));
  runModule({module:'clean-streak', communityId:client.communityId ?? null}, () => cleanStreak.invalidateChannels(client));
  runModule({module:'roles', communityId:client.communityId ?? null}, () => roles.invalidateChannels(client));
}

export default {
  auth: {
    invite: process.env.MORSBOT_INVITE,
    invites: process.env.MORSBOT_INVITES?.split(/[\s,]+/).filter(Boolean),
  },

  // Requested on first admission; admins manage existing grants in API & Bots.
  // Includes permissions delegated to configured roles by the community builder.
  requestedPermissions,

  profile:defaultProfile,

  get commands() {return activeCommands();},
  interactions,

  async onReady(client, options) {await modulesRuntime.ready(client, options);},

  async onVoice(page, client) {
    await runModule({module:'levels', communityId:client.communityId ?? null}, () => levels.onVoice(page, client));
    await runModule({module:'daily-streak', communityId:client.communityId ?? null}, () => dailyStreak.onVoice(page, client));
    await runModule({module:'stats', communityId:client.communityId ?? null}, () => stats.onVoice(page, client));
  },

  onAccess(_snapshot, client) {
    invalidateChannels(client);
  },

  async onMessage(message, client) {
    await runModule({module:'stats', communityId:client.communityId ?? null}, () => stats.onMessage(message, client));
    await runModule({module:'levels', communityId:client.communityId ?? null}, () => levels.onMessage(message, client));
    await runModule({module:'daily-streak', communityId:client.communityId ?? null}, () => dailyStreak.onMessage(message, client));
    await runModule({module:'morsreply', communityId:client.communityId ?? null}, () => morsReply.onMessage(message, client));
  },

  async onReactionAdd(event, client) {
    await runModule({module:'stats', communityId:client.communityId ?? null}, () => stats.onReaction(event, client));
    await runModule({module:'levels', communityId:client.communityId ?? null}, () => levels.onReaction(event, client));
    await runModule({module:'daily-streak', communityId:client.communityId ?? null}, () => dailyStreak.onReaction(event, client));
    await runModule({module:'starboard', communityId:client.communityId ?? null}, () => starboard.onReaction(event, client));
    terminalLog(`Reaction added on message ${event.messageId}`);
  },

  async onReactionRemove(event, client) {
    await runModule({module:'starboard', communityId:client.communityId ?? null}, () => starboard.onReaction(event, client));
    terminalLog(`Reaction removed on message ${event.messageId}`);
  },

  onMessageEdit(event) {
    terminalLog(`Edited message ${event.messageId}`);
  },

  onMessageDelete(event) {
    terminalLog(`Deleted message ${event.messageId}`);
  },

  onPin(event) {
    terminalLog(`Pinned message ${event.messageId}`);
  },

  onUnpin(event) {
    terminalLog(`Unpinned message ${event.messageId}`);
  },

  onChannelChange(event, client) {
    invalidateChannels(client);
    terminalLog(`${event.type}${event.entityId ? ` ${event.entityId}` : ''}`);
  },

  onRoleChange(event) {
    terminalLog(`${event.type}${event.entityId ? ` ${event.entityId}` : ''}`);
  },

  async onMemberChange(event, client) {
    await runModule({module:'welcome-leave', communityId:client.communityId ?? null}, () => welcomeLeave.onMemberChange(event, client));
    terminalLog(`${event.type}${event.entityId ? ` ${event.entityId}` : ''}`);
  },
};
