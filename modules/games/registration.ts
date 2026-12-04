import type {InteractionContext, CommandContext} from '../command-context.js';

export interface GameArtwork {
  cells: {symbol:string; kind:string}[];
  rules: {selector:string; styles:Record<string,string>}[];
}

export interface GameChoice {
  id:string;
  title:string;
  artwork:GameArtwork;
  singlePlayerOnly:boolean;
  startOptions?:readonly GameStartOption[]|null;
  action:{id:string; required_permissions:string};
}

export interface GameStartOption {
  label:string;
  description:string;
  args:Record<string,string|number>;
}

export interface Game {
  readonly id:string;
  readonly title:string;
  readonly artwork:GameArtwork;
  readonly singlePlayerOnly?:boolean;
  readonly startOptions?:readonly GameStartOption[];
  interact(context: InteractionContext): Promise<void>;
  openPrivate?(context: CommandContext): Promise<boolean>;
}

export type GameRegistration = new (directory: URL) => Game;
