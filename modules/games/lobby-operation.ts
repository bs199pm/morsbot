// The click is already a native operation. Its public lobby needs a separate
// ID, stable across delivery retries and bot restarts.
export async function lobbyOperationId(interactionId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`morsbot:game-lobby:v1:${interactionId}`));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
