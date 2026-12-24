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
import { PLATFORM_HELP, PLATFORM_POLICIES, platformSenderName, SELESTIAL_POSTAL_ADDRESS } from "../email/platformIdentity";

export { SELESTIAL_POSTAL_ADDRESS };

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
  return controlsFor(await growthUnsubscribeToken(messageId));
}

/**
 * The same controls for a Founding Partner invitation (convex/foundingPartners.ts): it invites a business that may not
 * know Selestial, so it can be stopped like Growth email, on the same suppression list. Signed for the grant, under a
 * prefix no message id has.
 */
export async function invitationUnsubscribeFor(grantId: string): Promise<{ pageUrl: string; headers: Record<string, string> } | null> {
  return controlsFor(await growthUnsubscribeToken(`${GRANT}${grantId}`));
}
const GRANT = "fp-";

function controlsFor(token: string | null): { pageUrl: string; headers: Record<string, string> } | null {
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

/** Who a token stops email to: the address an email went to, and the prospect when there is one. Null for a token that isn't one. */
export async function optOutTarget(ctx: Pick<QueryCtx, "db">, token: string): Promise<{ address: string | null; message: Doc<"growthMessages"> | null } | null> {
  if (!token.startsWith(GRANT)) {
    const message = await growthMessageForToken(ctx, token);
    return message ? { address: message.to ?? null, message } : null;
  }
  const key = secret();
  const dot = token.indexOf(".");
  if (!key || token.length > 200 || dot <= 0) return null;
  const raw = token.slice(0, dot);
  if (!same(token.slice(dot + 1), await sign(raw, key))) return null;
  const id = ctx.db.normalizeId("foundingPartnerGrants", raw.slice(GRANT.length));
  const grant = id ? await ctx.db.get(id) : null;
  return grant ? { address: grant.email, message: null } : null;
}

const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Why Selestial is writing, from what the prospect's record shows. Only a record of the person coming to Selestial says
 * so; a business Selestial found, was told about or imported is told plainly that this is Selestial's own outreach.
 */
export function growthReason(p: Pick<Doc<"prospects">, "accountCompanyId" | "iclosedContactId" | "firstSource">): string {
  if (p.accountCompanyId) return "You're receiving this because your company has a Selestial account.";
  const channel = p.firstSource?.channel;
  if (p.iclosedContactId || channel === "booking") return "You're receiving this because you booked a call with Selestial.";
  if (channel === "website") return "You're receiving this because you contacted Selestial through our website.";
  if (channel === "meta") return "You're receiving this because you responded to a Selestial ad.";
  if (channel === "referral") return "You're receiving this because someone suggested Selestial to your business. It is a message about our software.";
  return "Selestial is writing to you about its software for cleaning companies.";
}

export type GrowthFooter = { reason: string; pageUrl: string };

/** The words a Growth email ends with: why it came, the sender, the postal address, help, policies and how to stop. */
export function growthFooterText(footer: GrowthFooter): string {
  return ["--", footer.reason, `${platformSenderName()} · ${SELESTIAL_POSTAL_ADDRESS}`, `To stop these emails, reply "unsubscribe" or open ${footer.pageUrl}`, PLATFORM_HELP, ...PLATFORM_POLICIES.map((l) => `${l.label}: ${l.url}`)].join("\n");
}

/** A Growth email as plain text and simple HTML, with the footer. The stored message keeps only the body. */
export function growthEmail(body: string, footer: GrowthFooter): { text: string; html: string } {
  const paragraphs = body.split(/\n{2,}/).map((block) => `<p style="margin:0 0 14px 0;overflow-wrap:anywhere;word-break:break-word;">${escape(block).replace(/\n/g, "<br>")}</p>`);
  const link = (label: string, url: string) => `<a href="${escape(url)}" target="_blank" style="color:#5E6478;text-decoration:underline;">${label}</a>`;
  const lines = [
    escape(footer.reason),
    `${escape(platformSenderName())} · ${escape(SELESTIAL_POSTAL_ADDRESS)}`,
    `To stop these emails, reply &quot;unsubscribe&quot; or ${link("unsubscribe here", footer.pageUrl)}.`,
    escape(PLATFORM_HELP),
    PLATFORM_POLICIES.map((l) => link(l.label, l.url)).join(" &nbsp;·&nbsp; "),
  ];
  const closing = `<div style="margin:24px 0 0 0;padding-top:12px;border-top:1px solid #E6E3F0;font-size:12px;line-height:18px;color:#5E6478;">${lines.map((line) => `<p style="margin:0 0 4px 0;">${line}</p>`).join("")}</div>`;
  return {
    text: `${body}\n\n${growthFooterText(footer)}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:24px;color:#211A35;"><div style="max-width:600px;">${paragraphs.join("")}${closing}</div></body></html>`,
  };
}
