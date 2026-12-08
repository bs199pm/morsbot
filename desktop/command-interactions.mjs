import {newUser,welcomeLeave, games, communityBuilder, polls, morsReply, starboard, roles, dailyStreak, cleanStreak, levels, trials, leaderboard, stats, music} from '../.build/commands.js';
import {moduleEnabled, commandEnabled} from '../.build/modules/global-controls.js';
import {withLogContext} from '@pulchra/standard-library/logging';
export function runModule(context, work) {if(moduleEnabled(context.module)) return withLogContext(context, work);}
function interaction(module, command, handler) {return context => commandEnabled(module, command) ? runModule({module,command},()=>handler(context)) : context.replyPrivate({embedHtml:'<p>This command is disabled by the bot operator.</p>'});}
function moduleInteractions(module, command, handlers) {
  return Object.fromEntries(Object.entries(handlers).map(([key, handler]) => [key, interaction(module, command, handler)]));
}
export const interactions = {
    'new_user.save': interaction('new-user', 'new_user', context => newUser.save(context)),
    'music.manage': interaction('music', 'music', context => music.update(context)),
    'stats.manage': interaction('stats', 'stats', context => stats.update(context)),
    'leaderboard.view': interaction('leaderboard', 'leaderboard', context => leaderboard.update(context)),
    'levels.manage': interaction('levels', 'levels', context => levels.update(context)),
    ...moduleInteractions('games', 'games', games.interactions),
    ...moduleInteractions('polls', 'poll', polls.interactions),
    ...moduleInteractions('trials', 'trial', trials.interactions),
    'morsreply.manage': interaction('morsreply', 'morsreply manage', context => morsReply.update(context)),
    'starboard.manage': interaction('starboard', 'starboard', context => starboard.update(context)),
    'daily_streak.manage': interaction('daily-streak', 'daily_streak', context => dailyStreak.update(context)),
    'clean_streaks.settings': interaction('clean-streak', 'clean_streaks', context => cleanStreak.updateSettings(context)),
    'clean_streak.manage': interaction('clean-streak', 'clean_streaks manage', context => cleanStreak.update(context)),
    'roles.manage': interaction('roles', 'roles', context => roles.update(context)),
    'roles.pick': interaction('roles', 'roles', context => roles.pick(context)),
    'community.sync': interaction('community-builder', 'community', context => communityBuilder.sync(context)),
    'welcome_leave.save': interaction('welcome-leave', 'welcome_leave manage', context => welcomeLeave.save(context)),
    'welcome_leave.preview': interaction('welcome-leave', 'welcome_leave manage', context => welcomeLeave.preview(context)),
  };
