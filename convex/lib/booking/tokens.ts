/**
 * A customer's private booking link. The token is 256 random bits, shown to the customer once and never
 * stored: the session keeps only its SHA-256. A booking id is never authorization on its own.
 *
 * The link carries the token in the address's fragment (`/b/resume#<token>`), which browsers never send
 * to a server, put in a Referer header or hand to analytics. The page reads it and passes it to Convex.
 *
 * Each message about the booking carries a link of its own (`bookingLinks`), so the email's still opens after the text that
 * followed it. A message's token is worked out from the deployment's secret and the message, never stored: a retry of the
 * same message carries the same link, and no other. Rotating issues a new token and every earlier one stops working.
 * Revoking stops every token for the session.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { sha256 } from "../agreements/hash";

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function newToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `bk_${base64url(bytes)}`;
}

export const tokenHash = (token: string) => sha256(`selestial.booking.v1:${token}`);

const SHAPE = /^bk_[A-Za-z0-9_-]{40,50}$/;

/** The session a token names, or null. A malformed, unknown, revoked or expired token all look the same to the caller. */
export async function sessionForToken(ctx: QueryCtx, token: string): Promise<{ session: Doc<"bookingSessions">; open: boolean } | null> {
  if (!SHAPE.test(token)) return null;
  const hash = tokenHash(token);
  const session =
    (await ctx.db
      .query("bookingSessions")
      .withIndex("by_token", (q) => q.eq("tokenHash", hash))
      .unique()) ??
    (await ctx.db
      .query("bookingSessions")
      .withIndex("by_link_token", (q) => q.eq("linkTokenHash", hash))
      .unique()) ??
    (await sessionForLink(ctx, hash));
  if (!session) return null;
  const open = session.revokedAt === undefined && session.expiresAt > Date.now();
  return { session, open };
}

const linkByHash = (ctx: Pick<QueryCtx, "db">, hash: string) =>
  ctx.db
    .query("bookingLinks")
    .withIndex("by_token", (q) => q.eq("tokenHash", hash))
    .first();

async function sessionForLink(ctx: QueryCtx, hash: string): Promise<Doc<"bookingSessions"> | null> {
  const link = await linkByHash(ctx, hash);
  return link && link.revokedAt === undefined ? ctx.db.get(link.sessionId) : null;
}

/** The token one message carries. Null when the deployment has no secret: it then gets a random one, as every link did. */
async function tokenForMessage(messageId: string): Promise<string | null> {
  const secret = process.env.ACTION_LINK_SECRET?.trim();
  if (!secret) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `bk_${base64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`selestial.booking.link.v1:${messageId}`))))}`;
}

/** The private link for one message about a booking, made as it goes. Links in the booking's earlier messages keep working. */
export async function issueBookingLink(ctx: MutationCtx, session: Doc<"bookingSessions">, message: Pick<Doc<"messages">, "_id">): Promise<string> {
  const now = Date.now();
  let token = (await tokenForMessage(message._id)) ?? newToken();
  // The customer asked for a new link, or the office closed the old ones, since this message was first tried.
  if ((await linkByHash(ctx, tokenHash(token)))?.revokedAt !== undefined) token = newToken();
  const hash = tokenHash(token);
  // The link in a message sent before each had a row of its own is given one now, so this doesn't close it.
  if (session.linkTokenHash && session.linkTokenHash !== hash && !(await linkByHash(ctx, session.linkTokenHash))) await ctx.db.insert("bookingLinks", { companyId: session.companyId, sessionId: session._id, tokenHash: session.linkTokenHash, createdAt: now });
  if (!(await linkByHash(ctx, hash))) await ctx.db.insert("bookingLinks", { companyId: session.companyId, sessionId: session._id, messageId: message._id, tokenHash: hash, createdAt: now });
  // The newest is also kept where it always was, so a deployment put back to an older version still opens it.
  await ctx.db.patch(session._id, { linkTokenHash: hash });
  return token;
}

/** Closes every link the booking's messages carried. */
export async function revokeBookingLinks(ctx: MutationCtx, session: Pick<Doc<"bookingSessions">, "_id" | "companyId">): Promise<void> {
  const now = Date.now();
  const rows = await ctx.db
    .query("bookingLinks")
    .withIndex("by_company_session", (q) => q.eq("companyId", session.companyId).eq("sessionId", session._id))
    .take(100);
  for (const row of rows) if (row.revokedAt === undefined) await ctx.db.patch(row._id, { revokedAt: now });
}

const DAY = 24 * 60 * 60 * 1000;
/** An unfinished booking's link works for a week; a confirmed one, until 30 days after the visit. */
export const OPEN_SESSION_LIFE = 7 * DAY;
export const MANAGE_LIFE_AFTER_VISIT = 30 * DAY;
