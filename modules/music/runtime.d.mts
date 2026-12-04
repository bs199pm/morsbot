import type {CommandClient} from '../command-context.js';
export interface RadioCall {readonly closed: boolean; close(): Promise<void>}
export interface RadioPlayer {join(client: CommandClient, channelId: string): Promise<RadioCall>; close(): Promise<void>}
export function createRadioPlayer(client?: CommandClient,options?:{onCallChanged?(active:boolean):void}): Promise<RadioPlayer>;
export function startRadioCall(client: CommandClient, channelId: string): Promise<RadioCall>;
