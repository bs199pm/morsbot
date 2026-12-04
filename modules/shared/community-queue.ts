// Each module owns a queue; work for different communities can run independently.
export function createCommunityQueue() {
  const pendingByCommunity = new Map<string, Promise<void>>();
  return async (community: string, work: () => Promise<void>) => {
    const pending = (pendingByCommunity.get(community) ?? Promise.resolve()).catch(() => {}).then(work);
    pendingByCommunity.set(community, pending);
    try {await pending;} finally {
      if (pendingByCommunity.get(community) === pending) pendingByCommunity.delete(community);
    }
  };
}
