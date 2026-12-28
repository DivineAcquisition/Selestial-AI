/**
 * Email replies to the Sales agent (and to Prospector's threads, p-<key>@, which lib/prospector/inbound.ts decides). The email service tells Selestial a message arrived at the receiving domain
 * (convex/http.ts); the message itself is fetched here, since the notice carries no body, and is filed
 * on the opportunity its reply address names.
 *
 * Three checks stand between an arriving email and "the customer said":
 *  - the reply address must carry a valid signature, so a made-up address names nothing;
 *  - the sender must be the customer's own email address and the mail must not have failed
 *    authentication. Mail from anyone else is kept and shown to a person, and the agent does not act on it;
 *  - only what the person wrote is read. The quoted earlier message, which holds the agent's own words and
 *    prices, is cut off first. An automatic reply is not filed as speech at all.
 *
 * The same message delivered twice is one message.
 */
import { v, type ObjectType } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";
import { receive as careReceive } from "./lib/clientCare/intake";
import { normalAddress } from "./lib/compliance/recipients";
import { recordEvent } from "./lib/events";
import { allow } from "./lib/rateLimit";
import { quiet } from "./lib/sales/quiet";
import { load, setNext, SYSTEM, view } from "./lib/sales/agentOpportunity";
import { belongsToCare } from "./lib/sales/inbound";
import { recordInbound } from "./lib/sales/intake";
import { bareAddress, isAutomatic, opportunityForReply, replyText, textFromHtml } from "./lib/sales/replyAddress";
import { enqueueRun } from "./lib/sales/runs";
import { receiveAtOwnAddress, receiveSupportEmail } from "./lib/support/inbound";
import { receiveDemoEmail } from "./lib/demo/sequence/inbound";
import { receiveGrowthEmail } from "./lib/growth/inbound";
import { receiveProspectorEmail } from "./lib/prospector/inbound";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

type Received = { from?: unknown; to?: unknown; received_for?: unknown; subject?: unknown; text?: unknown; html?: unknown; headers?: unknown; authentication?: unknown; created_at?: unknown };
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((row): row is string => typeof row === "string").slice(0, 20) : []);

/** Waits between tries to fetch a received email after a temporary failure: about two hours in all. */
const FETCH_RETRY_MS = [1, 5, 15, 30, 60].map((minutes) => minutes * 60_000);

/**
 * Fetches one received email from the email service and hands it to `receive`. The webhook has already been
 * answered when this runs, so the service will not send its notice again: a temporary failure (no answer, 429,
 * 5xx) is tried again here on a schedule, never dropped (platform review P4-005).
 */
/**
 * The email service's notice that a message arrived, recorded by its delivery id (svix-id). The service
 * retries a notice with the same id, so a retry is recognised here and the email is fetched once.
 */
export const firstNotice = internalMutation({
  args: { eventId: v.string() },
  handler: async (ctx, args): Promise<boolean> => {
    if (!/^[A-Za-z0-9_-]{4,100}$/.test(args.eventId)) return false;
    const seen = await ctx.db
      .query("providerReceipts")
      .withIndex("by_provider_event", (q) => q.eq("provider", "resend-received").eq("eventId", args.eventId))
      .first();
    if (seen) return false;
    await ctx.db.insert("providerReceipts", { provider: "resend-received", eventId: args.eventId, receivedAt: Date.now() });
    return true;
  },
});

export const fetch = internalAction({
  args: { emailId: v.string(), attempt: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ taken: boolean; why: string }> => {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!apiKey || !/^[A-Za-z0-9-]{8,64}$/.test(args.emailId)) return { taken: false, why: "not_configured" };
    const attempt = args.attempt ?? 0;
    const later = async (why: string): Promise<{ taken: boolean; why: string }> => {
      if (attempt >= FETCH_RETRY_MS.length) {
        console.error(`A received email could not be fetched after ${attempt + 1} tries (${why}); it was not filed.`, { emailId: args.emailId });
        return { taken: false, why: "gave_up" };
      }
      await ctx.scheduler.runAfter(FETCH_RETRY_MS[attempt], internal.salesInbound.fetch, { emailId: args.emailId, attempt: attempt + 1 });
      return { taken: false, why: "retrying" };
    };
    let response: Response;
    try {
      response = await globalThis.fetch(`https://api.resend.com/emails/receiving/${args.emailId}`, { headers: { Authorization: `Bearer ${apiKey}` } });
    } catch {
      return later("no answer");
    }
    if (response.status === 404) return { taken: false, why: "gone" };
    if (response.status === 429 || response.status >= 500) return later(`answered ${response.status}`);
    if (!response.ok) throw new Error(`The email service answered ${response.status} for a received email.`);
    const email = (await response.json()) as Received;
    const headers: Record<string, string> = {};
    if (email.headers && typeof email.headers === "object") for (const [key, value] of Object.entries(email.headers as Record<string, unknown>).slice(0, 80)) if (typeof value === "string") headers[key.toLowerCase()] = value.slice(0, 500);
    const authentication = (email.authentication && typeof email.authentication === "object" ? email.authentication : {}) as Record<string, unknown>;
    const text = typeof email.text === "string" && email.text.trim() ? email.text : typeof email.html === "string" ? textFromHtml(email.html) : "";
    const receivedAt = typeof email.created_at === "string" ? Date.parse(email.created_at) : NaN;
    return ctx.runMutation(internal.salesInbound.receive, {
      providerId: `resend-in:${args.emailId}`,
      from: typeof email.from === "string" ? email.from.slice(0, 320) : "",
      recipients: [...strings(email.to), ...strings(email.received_for)],
      subject: typeof email.subject === "string" ? email.subject.slice(0, 300) : "",
      text: text.slice(0, 20_000),
      automatic: isAutomatic(headers, typeof email.from === "string" ? email.from : ""),
      // "fail" from the receiving server means the sender's domain says this mail is not theirs.
      failedAuthentication: authentication.dmarc === "fail" || (authentication.spf === "fail" && authentication.dkim === "fail"),
      receivedAt: Number.isFinite(receivedAt) ? receivedAt : Date.now(),
      authentication: { ...(typeof authentication.spf === "string" ? { spf: authentication.spf } : {}), ...(typeof authentication.dkim === "string" ? { dkim: authentication.dkim } : {}), ...(typeof authentication.dmarc === "string" ? { dmarc: authentication.dmarc } : {}) },
      ...(headers["message-id"] ? { messageId: headers["message-id"].slice(0, 300) } : {}),
    });
  },
});

const receiveArgs = { providerId: v.string(), from: v.string(), recipients: v.array(v.string()), subject: v.string(), text: v.string(), automatic: v.boolean(), failedAuthentication: v.boolean(), receivedAt: v.number(),
  /** The provider's own findings, passed on as they are. Absent means nothing is proven. */
  authentication: v.optional(v.object({ spf: v.optional(v.string()), dkim: v.optional(v.string()), dmarc: v.optional(v.string()) })),
  messageId: v.optional(v.string()) };
export type ReceiveArgs = ObjectType<typeof receiveArgs>;

export const receive = internalMutation({
  args: receiveArgs,
  handler: async (ctx, args): Promise<{ taken: boolean; why: string }> => receiveReply(ctx, args),
});

/**
 * Support, Growth, Prospector and Sales replies, in that order. Also called by convex/emailInbound.ts for every
 * received email that isn't a managed-email conversation's.
 */
export async function receiveReply(ctx: MutationCtx, args: ReceiveArgs): Promise<{ taken: boolean; why: string }> {
  {
    // Help & Support's own addresses (s-<key>@ and help@) are decided there and never reach a Sales conversation.
    const support = await receiveSupportEmail(ctx, args);
    if (support) return support;
    // Replies about a booked Selestial sales call (d-<key>@GROWTH_REPLY_DOMAIN) belong to that booking.
    const demo = await receiveDemoEmail(ctx, args);
    if (demo) return demo;
    // Selestial's own acquisition threads (g-<key>@GROWTH_REPLY_DOMAIN) are Growth's, never a company's Sales conversation.
    const growth = await receiveGrowthEmail(ctx, args);
    if (growth) return growth;
    // A company's Prospector threads (p-<key>@SALES_REPLY_DOMAIN) are Prospector's until it hands the business to Sales.
    const prospector = await receiveProspectorEmail(ctx, args);
    if (prospector) return prospector;
    const row = await opportunityForReply(ctx, args.recipients);
    const opportunity = row ? view(row) : null;
    if (!opportunity) return (await receiveAtOwnAddress(ctx, args)) ?? { taken: false, why: "no_conversation" };
    const customer = await ctx.db.get(opportunity.customerId);
    const sender = bareAddress(args.from);
    if (!customer || !sender) return { taken: false, why: "no_sender" };
    // An out-of-office note or a bounce is not the customer speaking, and is never answered.
    if (args.automatic) return { taken: false, why: "automatic" };
    const body = replyText(args.text).slice(0, 4000);
    if (!body) return { taken: false, why: "empty" };
    const at = Math.min(args.receivedAt, Date.now());
    const theirs = normalAddress("email", customer.email) === normalAddress("email", sender) && !args.failedAuthentication;
    // The customer's own emails and everyone else's on the thread are counted apart. Past the hourly limit an email is still
    // kept on the conversation for a person, and only the agent is not started: the email service has already been
    // answered and never sends it again, so a reply refused here was lost (platform review P4-088). A flood past a far
    // higher limit is dropped.
    const limited = !(await allow(ctx, `sales-reply-email:${opportunity._id}:${theirs ? "customer" : "other"}`, 30, HOUR));
    if (limited && !(await allow(ctx, `sales-reply-email-kept:${opportunity._id}`, 300, HOUR))) return { taken: false, why: "limited" };

    if (!theirs) {
      // Kept for a person to read, marked as not from the customer's address. Sales neither reads it as the customer nor replies.
      const seen = await ctx.db
        .query("salesMessages")
        .withIndex("by_company_provider", (q) => q.eq("companyId", opportunity.companyId).eq("providerId", args.providerId))
        .first();
      if (seen) return { taken: true, why: "duplicate" };
      const why = args.failedAuthentication ? `An email that claims to be from ${sender} arrived on this conversation and did not pass the sender checks.` : `An email from ${sender} arrived on this conversation. That is not the address on record for ${customer.name}.`;
      await ctx.db.insert("salesMessages", { companyId: opportunity.companyId, opportunityId: opportunity._id, customerId: opportunity.customerId, direction: "note", channel: "internal", author: { kind: "system" }, subject: args.subject.slice(0, 200) || undefined, body: `${why}\n\n${body}`.slice(0, 4000), providerId: args.providerId, at });
      if (limited) return { taken: true, why: "limited" };
      if (opportunity.agent.stage !== "won" && opportunity.agent.stage !== "closed_lost") {
        await quiet(ctx, opportunity, "An email arrived from an address that is not the customer's.", SYSTEM);
        await setNext(ctx, await load(ctx, opportunity._id), { what: `${why} Read it and decide whether it is them.`, by: "owner", dueAt: Date.now() + DAY }, SYSTEM);
      }
      await recordEvent(ctx, { companyId: opportunity.companyId, type: "opportunity.unverified_email", actor: SYSTEM, subject: { table: "salesOpportunities", id: opportunity._id }, data: { failedAuthentication: args.failedAuthentication } });
      return { taken: true, why: "unverified_sender" };
    }

    // An existing client writing about the service they already have goes to Care, as a text would; it is never read
    // as an answer to the quote (platform review P2-032: "please cancel my cleaning" closed the inquiry as lost).
    if (!limited && (await belongsToCare(ctx, opportunity, customer._id, body, at))) {
      const care = await careReceive(ctx, { companyId: opportunity.companyId, channel: "email", from: normalAddress("email", sender)!, text: body, receivedAt: at, providerKey: args.providerId });
      if (care.taken) return { taken: true, why: "care" };
    }
    const { message, created } = await recordInbound(ctx, opportunity, { channel: "email", body, subject: args.subject, providerId: args.providerId, at });
    if (!created) return { taken: true, why: "duplicate" };
    if (limited) return { taken: true, why: "limited" };
    const fresh = await load(ctx, opportunity._id);
    if (!fresh.agent.takeover && fresh.agent.stage !== "won" && fresh.agent.stage !== "closed_lost") await enqueueRun(ctx, fresh, { trigger: "reply", key: `reply:${message._id}`, messageId: message._id });
    return { taken: true, why: "reply" };
  }
}
