/** Morsbot module interface, adapted from the SDK 0.1.256 command authoring types. */
import type {Action} from '@pulchra/standard-library/commands';
import type {EmbedAsset, EmbedCanvas, EmbedNode} from '@pulchra/standard-library/embeds';

export interface MemberRole {
  id: string; kind: string; name: string; description: string | null;
  color: string | null; position: number; mentionable: boolean; display_separately: boolean;
}
export interface MemberDetails {
  id: string; display_name: string; username: string; description: string | null;
  state: string; roles: MemberRole[]; avatar: {asset: EmbedAsset; revision: string} | null;
}
export type MessageContent = string | ({text: string; embedHtml?: string} | {text?: string; embedHtml: string}) & {contentWarning?: string};
export type CommandReplyContent = string | {text: string; embedHtml?: string; embedTree?: EmbedNode};
export interface Receipt {id: string}
export type CommunityEmojiOperation =
  | {operation_id: string; name: string; content_base64: string; crop: {x: number; y: number; zoom: number}; kind?: never; emoji_id?: never}
  | {kind: 'remove'; operation_id: string; emoji_id: string; name?: never; content_base64?: never}
  | {kind: 'rename'; operation_id: string; emoji_id: string; name: string; content_base64?: never};
export interface CommunityEmoji {
  id: string;
  name: string;
  aliases: string[];
  asset: {kind: 'emoji'; emoji_id: string};
}
/** Follow next until null, merging aliases for repeated IDs across pages. */
export interface CommunityEmojiPage {rows: CommunityEmoji[]; next: string | null}
/** A bounded chunk of the stored WebP/APNG, with a WebP still companion for animation. */
export interface CommunityEmojiImageChunk {media_type: 'image/png' | 'image/webp'; still_data_url: string | null; offset: number; total: number; chunk: string}
export interface CommandClient {
  readonly communityId: string;
  readonly authorId: string;
  readonly channelId: string;
  readonly community: {
    query(query: Record<string, unknown>): Promise<unknown>;
    command(command: Record<string, unknown>): Promise<unknown>;
    structure(commands: Record<string, unknown>[]): Promise<unknown>;
    branding(operation: Record<string, unknown>, options?: {timeout?: number}): Promise<unknown>;
    getName(): Promise<string>;
    getMemberCount(): Promise<number>;
  };
  readonly member: {
    moderation(operation: Record<string, unknown>): Promise<unknown>;
    membership(operation: Record<string, unknown>): Promise<unknown>;
    getName(memberId: string): Promise<string>;
    getAdmissionTime(memberId: string): Promise<number | null>;
    get(memberId: string): Promise<MemberDetails>;
  };
  readonly permission: {
    admin(operation: Record<string, unknown>): Promise<unknown>;
    can(actions: Action | Action[], options?: {channelId?: string}): Promise<boolean>;
  };
  readonly channel: {
    settings(operation: Record<string, unknown>): Promise<unknown>;
    retention(channelId: string): Promise<{days: number | null; scopeRevision: string; canManage: boolean}>;
    setRetention(channelId: string, revision: number, days: number | null): Promise<unknown>;
    anonymousChannels(operation: Record<string, unknown>): Promise<unknown>;
    listCommunity(cursor?: string | null): Promise<{channels: {id: string; name: string}[]; nextCursor: string | null}>;
  };
  readonly call: {
    request(envelope: Record<string, unknown>): Promise<unknown>;
  };
  readonly asset: {
    embedImages(operation: {operation_id: string; channel_id: string; content_base64: string}): Promise<unknown>;
    roleIconImages(operation: {content_base64: string; crop: {x: number; y: number; zoom: number}}, options?: {timeout?: number}): Promise<{icon_image: string}>;
    channelIconImages(operation: {operation_id: string; channel_id: string; content_base64: string; crop?: {x: number; y: number; zoom: number}; settings?: Record<string, unknown>}, options?: {timeout: number}): Promise<unknown>;
    get(operation: {kind: 'emojis'; after?: string}): Promise<CommunityEmojiPage>;
    get(operation: {kind: 'emoji_image'; emoji_id: string; offset?: number}): Promise<CommunityEmojiImageChunk>;
    get(operation: {kind: 'soundbites'; after?: string}): Promise<CommunityEmojiPage>;
    get(operation: {kind: 'soundbite_media'; soundbite_id: string; offset?: number}): Promise<{total: number; chunk: string}>;
    communitySoundbites(operation: {operation_id: string; name: string; content_base64: string; image_base64?: string} | {kind: 'rename'; operation_id: string; soundbite_id: string; name: string} | {kind: 'remove'; operation_id: string; soundbite_id: string}, options?: {timeout?: number}): Promise<Receipt>;
    communityEmojis(operation: CommunityEmojiOperation, options?: {timeout?: number}): Promise<Receipt>;
  };
  readonly message: {
    setTyping(active: boolean, options?: {channelId?: string}): Promise<{actor_id: string; channel_id: string; active: boolean}>;
    send(content: MessageContent, options?: {operationId?: string; channelId?: string; replyTo?: string | null}): Promise<Receipt>;
    sendEmbed(html: string, options?: {text?: string; contentWarning?: string; operationId?: string; channelId?: string; replyTo?: string | null}): Promise<Receipt>;
    dismissPrivateReply(responseId: string, options?: {operationId?: string; channelId?: string; originalCallId?: string}): Promise<Receipt>;
    editPrivateReply(responseId: string, expectedRevision: string, content: CommandReplyContent, options?: {operationId?: string; channelId?: string}): Promise<Receipt>;
    edit(id: string, revision: number, content: MessageContent, options?: {operationId?: string; channelId?: string}): Promise<Receipt>;
    delete(id: string, revision: number, options?: {operationId?: string; channelId?: string}): Promise<Receipt>;
    addReaction(id: string, emoji: string, options?: {operationId?: string; channelId?: string}): Promise<Receipt>;
    removeReaction(id: string, emoji: string, options?: {operationId?: string; channelId?: string}): Promise<Receipt>;
    pin(id: string, options?: {operationId?: string; channelId?: string}): Promise<Receipt>;
    unpin(id: string, options?: {operationId?: string; channelId?: string}): Promise<Receipt>;
  };
}
export interface CommandContext {
  /** Request transit uses wall clocks; null indicates a missing timestamp or clock skew. */
  timing: {readonly requestToReceivedMs: number | null; readonly queueMs: number; readonly processingMs: number};
  /** Called for the caller's first visible-render receipt, not send completion.
   * Retained for at most 24 hours (up to 2048 pending callbacks per community).
   * Reuse a separate operationId across retries of a follow-up. */
  onDisplayed(listener: (receipt: {id: string; responseId: string; elapsedMs: number; acknowledgedAt: number}) => unknown): void;
  id: string;
  name: string;
  userId: string;
  channelId: string;
  options: Record<string, string | number | boolean>;
  source?: {post_id: string; button: number};
  expiresAt: number;
  client: CommandClient;
  reply(content: CommandReplyContent, options?: {ephemeral?: boolean}): Promise<Receipt>;
  replyPrivate(content: CommandReplyContent): Promise<Receipt>;
}
export interface InteractionContext {
  id: string;
  actionId: string;
  userId: string;
  channelId: string;
  source: {post_id: string; button: number; revision: string; element?: string; event?: string};
  options: Record<string, string | number | boolean>;
  expiresAt: number;
  client: CommandClient;
  update(content: string | EmbedUpdate[]): Promise<Receipt>;
  replyPrivate(content: {embedHtml: string}): Promise<Receipt>;
}
export interface EmbedUpdate {
  target: string;
  canvas?: EmbedCanvas;
  text?: string;
  content?: string;
  styles?: Record<string, string | null>;
  attributes?: Record<string, string | null>;
  field?: {label?: string; required?: boolean; value?: string | number | boolean | null; options?: {value: string; label: string}[]};
}
