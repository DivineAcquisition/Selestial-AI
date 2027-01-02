/** Agents read a text at once in tests. A test of the pause itself sets REPLY_PAUSE_MS (convex/lib/messaging/replyPace.ts). */
process.env.REPLY_PAUSE_MS ??= "0";
