/**
 * What every Growth email carries so a person can stop them, as the US CAN-SPAM Act requires of commercial email:
 * who sent it, Selestial's postal address, and a working way to opt out.
 *
 * The opt-out link names the Growth message it came in, `<message id>.<signature>`, signed with ACTION_LINK_SECRET
 * under words of its own, so it can never open anything else. All it can do is stop Growth email to the address
 * that message went to. Two doors use it, as with notices (convex/lib/notify/unsubscribe.ts):
 *  - the footer link: the site's page /g/unsubscribe#<token> (in the fragment, so it never reaches a server log).
 *    Opening it changes nothing; the person presses a button.
 *  - List-Unsubscribe with List-Unsubscribe-Post (RFC 8058): the mail program's own Unsubscribe button POSTs to
 *    the deployment, and only a POST changes anything.
 * Replying "unsubscribe" or "stop" works too (convex/lib/growth/inbound.ts), and the footer says so.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { siteOrigin } from "../dispatch/links";

/** Selestial's public business address, as on its Stripe account (Settings › Business › Public details). */
export const SELESTIAL_POSTAL_ADDRESS = "7404 Executive Place, Suite 400 #1014, Lanham, MD 20706";

const encoder = new TextEncoder();
const PURPOSE = "selestial.growth-unsubscribe.v1";

function secret(): string | null {
  const value = process.env.ACTION_LINK_SECRET?.trim();
  return value && value.length >= 32 ? value : null;
}

async function sign(messageId: string, key: string): Promise<string> {
  const imported = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", imported, encoder.encode(`${PURPOSE}:${messageId}`)));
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

export async function growthUnsubscribeToken(messageId: string): Promise<string | null> {
  const key = secret();
  return key ? `${messageId}.${await sign(messageId, key)}` : null;
}

/** The footer link and the List-Unsubscribe headers for one Growth email, or nothing when links aren't set up. */
export async function growthUnsubscribeFor(messageId: string): Promise<{ pageUrl: string; headers: Record<string, string> } | null> {
  const token = await growthUnsubscribeToken(messageId);
  if (!token) return null;
  const site = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "");
  const oneClick = site && /^https:\/\//.test(site) ? `${site}/growth/unsubscribe?t=${encodeURIComponent(token)}` : null;
  return {
    pageUrl: `${siteOrigin()}/g/unsubscribe#${token}`,
    headers: oneClick ? { "List-Unsubscribe": `<${oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {},
  };
}

/** The outbound Growth email a token names, or null for anything else: a wrong signature, a text, an inbound message. */
export async function growthMessageForToken(ctx: Pick<QueryCtx, "db">, token: string): Promise<Doc<"growthMessages"> | null> {
  const key = secret();
  if (!key || token.length > 200) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const raw = token.slice(0, dot);
  if (!same(token.slice(dot + 1), await sign(raw, key))) return null;
  const id = ctx.db.normalizeId("growthMessages", raw);
  const message = id ? await ctx.db.get(id) : null;
  // An erased message (convex/growthDataRights.ts) has no recipient left; the caller says its emails are already off.
  return message && message.direction === "outbound" && message.channel === "email" ? message : null;
}

const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The words a Growth email ends with: the sender, the postal address and how to stop. */
export function growthFooterText(pageUrl: string | null): string {
  const stop = pageUrl ? `To stop these emails, reply "unsubscribe" or open ${pageUrl}` : `To stop these emails, reply "unsubscribe".`;
  return `--\nSelestial · ${SELESTIAL_POSTAL_ADDRESS}\n${stop}`;
}

/** A Growth email as plain text and simple HTML, with the footer. The stored message keeps only the body. */
export function growthEmail(body: string, pageUrl: string | null): { text: string; html: string } {
  const paragraphs = body.split(/\n{2,}/).map((block) => `<p style="margin:0 0 14px 0;">${escape(block).replace(/\n/g, "<br>")}</p>`);
  const stop = pageUrl
    ? `To stop these emails, reply &quot;unsubscribe&quot; or <a href="${escape(pageUrl)}" style="color:#6B7280;text-decoration:underline;">unsubscribe here</a>.`
    : `To stop these emails, reply &quot;unsubscribe&quot;.`;
  const footer = `<p style="margin:24px 0 0 0;padding-top:12px;border-top:1px solid #E5E7EB;font-size:12px;line-height:18px;color:#6B7280;">Selestial · ${escape(SELESTIAL_POSTAL_ADDRESS)}<br>${stop}</p>`;
  return {
    text: `${body}\n\n${growthFooterText(pageUrl)}`,
    html: `<!doctype html><html><body style="margin:0;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:24px;color:#211A35;">${paragraphs.join("")}${footer}</body></html>`,
  };
}
