/**
 * The unsubscribe link in a company's marketing email: a "finish your booking" reminder, a return offer. The token names the message
 * it came in, `<message id>.<signature>`, signed with ACTION_LINK_SECRET under words of its own so it can
 * never open a booking, a pay page or a cleaner's link. It travels in the address's fragment
 * (`/b/unsubscribe#<token>`), so it never reaches a server log. All it can do is take the address that
 * message went to off the company's marketing email.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { siteOrigin } from "../dispatch/links";

const encoder = new TextEncoder();

function secret(): string | null {
  const value = process.env.ACTION_LINK_SECRET?.trim();
  return value && value.length >= 32 ? value : null;
}

async function sign(messageId: string, key: string): Promise<string> {
  const imported = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", imported, encoder.encode(`selestial.unsubscribe.v1:${messageId}`)));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const unsubscribeLinksConfigured = () => secret() !== null;

/**
 * What every marketing email from a company carries: the page that stops it, and the headers that give a mail program
 * its own Unsubscribe button (RFC 8058). The page asks first; only a POST to the header's address acts by itself.
 */
export async function marketingControls(messageId: Id<"messages">): Promise<{ pageUrl: string; headers: Record<string, string> } | null> {
  const key = secret();
  if (!key) return null;
  const token = `${messageId}.${await sign(messageId, key)}`;
  const site = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "");
  return {
    pageUrl: `${siteOrigin()}/b/unsubscribe#${token}`,
    headers: site && /^https:\/\//.test(site) ? { "List-Unsubscribe": `<${site}/booking/unsubscribe?t=${encodeURIComponent(token)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {},
  };
}

/** The marketing message a token names, or null for anything else (a wrong signature, another kind of message). */
export async function messageForUnsubscribe(ctx: QueryCtx, token: string): Promise<Doc<"messages"> | null> {
  const key = secret();
  if (!key || token.length > 200) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const raw = token.slice(0, dot);
  if (!same(token.slice(dot + 1), await sign(raw, key))) return null;
  const id = ctx.db.normalizeId("messages", raw);
  const message = id ? await ctx.db.get(id) : null;
  if (!message || message.channel !== "email") return null;
  if (message.purpose === "booking_recovery") return message;
  // Any other marketing email carries the same link (platform review P4-029).
  const intent = await ctx.db
    .query("sendIntents")
    .withIndex("by_message", (q) => q.eq("messageId", message._id))
    .first();
  return intent?.category === "marketing" ? message : null;
}
