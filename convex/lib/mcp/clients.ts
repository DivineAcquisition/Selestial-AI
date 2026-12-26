/**
 * The assistants that may sign in to Selestial, by the identity each one publishes (a Client ID Metadata Document: the id
 * is the https address of the assistant's own description of itself, so nobody else can use it). An assistant not listed
 * here can't be connected, whatever name it shows, which is what stops a look-alike's link from asking an Owner for
 * access. Add one only after a real connection has been tried (docs/mcp/ledger.md, L1).
 *
 * Read December 26, 2026: each address answers with the same client_id, client_uri https://claude.ai.
 */
export const ASSISTANTS = {
  "https://claude.ai/oauth/mcp-oauth-client-metadata": { name: "Claude", where: "on the web, desktop and phone" },
  "https://claude.ai/oauth/claude-code-client-metadata": { name: "Claude Code", where: "in a terminal" },
} as const satisfies Record<string, { name: string; where: string }>;
export type AssistantId = keyof typeof ASSISTANTS;

export function assistantOf(clientId: string): (typeof ASSISTANTS)[AssistantId] | null {
  return Object.hasOwn(ASSISTANTS, clientId) ? ASSISTANTS[clientId as AssistantId] : null;
}
