export function communityEmoji(spec: {name: string; imageURL: string}, setupFile: URL, communityId: string, authorId: string, storage: URL): Promise<{operation_id: string; name: string; content_base64: string}>;
export function discardRejectedEmoji(spec: {name: string}, communityId: string, authorId: string, storage: URL): Promise<void>;
