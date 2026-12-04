import type {CommunitySpec} from './config.js';
export function communityProfile(spec: CommunitySpec, file: URL, communityId: string, storage: URL,
  call: (operation: Record<string, unknown>) => Promise<unknown>, write?: boolean):
  Promise<{matched: number; total: number; updated: number; canEdit: boolean}>;
