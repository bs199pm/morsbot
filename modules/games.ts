import {SlashCommand, Actions} from '@pulchra/standard-library/commands';
import type {CommandContext, InteractionContext} from './command-context.js';
import {renderEmbed} from './shared/render-card.js';
import {GamePickerEmbed} from './games/picker.embed.js';
import {registeredGames} from './games/catalog.js';
import type {GameRegistration, GameChoice, Game} from './games/registration.js';
import {pickerPresentation} from './games/picker.presentation.js';

export class GamesModule {
  readonly choices:GameChoice[];
  readonly interactions: Record<string,(context: InteractionContext) => Promise<void>>;
  private readonly installed:Game[];

  constructor(directory: URL, registrations: readonly GameRegistration[] = registeredGames) {
    const games = registrations.map(Game => new Game(directory));
    this.installed=games;
    this.choices = games.map(game => ({id:game.id,title:game.title,artwork:game.artwork,singlePlayerOnly:!!game.singlePlayerOnly,startOptions:game.startOptions??null,action:{id:'games.'+game.id,required_permissions:'0'}}));
    this.interactions = Object.fromEntries(games.map(game => ['games.'+game.id,(context: InteractionContext) => game.interact(context)]));
  }

  @SlashCommand('games', 'Choose a game to play')
  @Actions('sendEmbed', 'replyPrivate')
  async games(context: CommandContext) {
    if(context.source){
      for(const game of this.installed)if(await game.openPrivate?.(context))return;
      await context.replyPrivate('Game unavailable. Open /games to start again.');return;
    }
    await context.replyPrivate({text:'Games: choose a game to play.',embedHtml:await renderEmbed(GamePickerEmbed,{games:this.choices,presentation:pickerPresentation(this.choices)})});
  }

  async interact(context: InteractionContext, game: string) {
    await this.interactions['games.'+game]?.(context);
  }
}
