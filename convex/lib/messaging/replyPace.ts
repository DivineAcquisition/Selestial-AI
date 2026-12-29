/**
 * How long an agent waits before it reads a text. People send "hi", then "need a quote", then "3 bed 2 bath": the agent
 * waits until they have been quiet for a few seconds, then reads everything together and answers once. The wait also
 * varies a little, so answers don't land like a machine's. It stays well under ten seconds, past which it feels slow.
 *
 * REPLY_PAUSE_MS sets it on a deployment; "0" turns it off, as the tests do. An email is read at once.
 */
const QUIET_MS = 4_000;
const PAUSE_MS = 1_500;
const VARY_MS = 2_000;
const MOST_MS = 9_000;

export function replyPause(channel: "sms" | "email", key: string): number {
  if (channel === "email") return 0;
  const set = process.env.REPLY_PAUSE_MS?.trim();
  if (set) return Math.min(MOST_MS, Math.max(0, Math.floor(Number(set)) || 0));
  let hash = 0;
  for (const ch of key) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
  return QUIET_MS + PAUSE_MS + (hash % VARY_MS);
}
