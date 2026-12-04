import type {SoundbiteSpec} from './config.js';
export function communitySoundbite(spec: SoundbiteSpec, setupFile: URL, communityId: string, authorId: string, storage: URL): Promise<{operation_id: string; name: string; content_base64: string; image_base64?: string}>;
export function discardRejectedSoundbite(spec: SoundbiteSpec, communityId: string, authorId: string, storage: URL): Promise<void>;
