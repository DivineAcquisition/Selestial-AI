/**
 * Actions that reach outside Selestial, in Chat and for agents (the Owner's direction, December 11, 2026: "fix all
 * limitations"). Each one runs the exact function a person's own screen runs, and each is a `confirm` tool: the person
 * approves its exact preview, and it runs only if what it would do is still what they saw.
 *
 *  - send_customer_message: Conversations' own send (clientConversations.ts sendClientMessage), under the sending
 *    policy, to the address shown. Recorded as drafted by an agent and approved by the person.
 *  - issue_refund_or_credit: Revenue's own refund and credit (finance.ts), Owner only, with Revenue's own preview
 *    and its binding. Money paid outside Stripe or Square is recorded in Revenue by the Owner, who returned it.
 *  - send_for_signature: an agreement's approved version, to its named signers, through Selestial's signing links
 *    (agreementSigning.ts), with the same checks as the Agreements screen.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { sendClientMessage } from "../../clientConversations";
import { applyCredit, creditPlan, refundPlan, startRefund } from "../../finance";
import { RECRUITER_ONLY_WORDS, type MemberAccess } from "../builders";
import { verifiedPlan } from "../billing/access";
import { isFullPlan } from "../billing/catalog";
import { sendBlockers, startRequest } from "../agreements/signingStore";
import { signingStatus } from "../agreements/signing";
import { load, versionRow } from "../agreements/store";
import { sendCheck, targetsOf, type Target } from "../clients/conversations";
import { dollars } from "../finance/money";
import { stableHash } from "./fields";
import type { ChatTool, Outcome, ToolCtx } from "./tools";

const refused = (why: string): Outcome => ({ status: "refused", why });
const ID = (description: string) => ({ type: "string" as const, description, max: 64 });

/** The member access the screens' own functions take; Chat's context carries the same facts. */
const asMember = (ctx: ToolCtx) => Object.assign(Object.create(null), ctx, { db: ctx.db, scheduler: ctx.scheduler, storage: ctx.storage, auth: ctx.auth, companyId: ctx.company._id, identity: {} }) as unknown as ToolCtx & MemberAccess;

/** A refusal a screen's function throws, in its own words. */
function words(error: unknown, fallback: string): string {
  const message = (error as { data?: { message?: unknown } }).data?.message;
  return typeof message === "string" ? message : error instanceof Error && error.message ? error.message.slice(0, 300) : fallback;
}

// ── A message to a client ────────────────────────────────────────────────────────────────────────

type Recipient = { customer: Doc<"customers">; target: Target; channel: "sms" | "email"; to: string; subject?: string; body: string };

async function recipient(ctx: ToolCtx, args: Record<string, unknown>): Promise<Recipient | string> {
  const id = ctx.db.normalizeId("customers", String(args.customerId));
  const customer = id ? await ctx.db.get(id) : null;
  if (!customer || customer.companyId !== ctx.company._id) return "No such client in this company.";
  if (customer.status === "archived") return "This client is archived. Restore them before messaging them.";
  // The same plan rule as Conversations' own send (a full-platform write).
  const plan = verifiedPlan(ctx.company);
  if (plan && !isFullPlan(plan)) return RECRUITER_ONLY_WORDS;
  const channel = args.channel === "email" ? "email" : "sms";
  const targets = await targetsOf(ctx, customer);
  const target = args.contactId ? targets.find((t) => t.contactId === args.contactId) : targets[0];
  if (!target) return "That contact isn't one of this client's.";
  const to = target.address[channel];
  if (!to) return channel === "sms" ? `${target.name} has no valid phone number on file.` : `${target.name} has no valid email address on file.`;
  const body = String(args.body ?? "").trim();
  if (!body) return "Write the message first.";
  const subject = typeof args.subject === "string" ? args.subject.trim() : undefined;
  if (channel === "email" && !subject) return "Give the email a subject.";
  return { customer, target, channel, to, subject, body };
}

const SEND_CUSTOMER_MESSAGE: ChatTool = {
  name: "send_customer_message",
  label: "Sending a message to a client",
  description:
    "Send a text or email to a client, from the company, under the sending policy. The person approves the exact recipient, address and words first; nothing is sent until then, and nothing is sent if the address or the client changed. Write only what the records support; never promise a time, price or change that is not booked.",
  kind: "write",
  minimumRole: "office",
  confirm: true,
  input: {
    type: "object",
    properties: {
      customerId: ID("The client's id."),
      contactId: { ...ID("One of the client's contacts, instead of the client's own phone or email."), optional: true },
      channel: { type: "string", enum: ["sms", "email"] },
      body: { type: "string", max: 1600 },
      subject: { type: "string", optional: true, max: 200 },
    },
  },
  preview: async (ctx, args) => {
    const r = await recipient(ctx, args);
    if (typeof r === "string") return refused(r);
    const check = await sendCheck(ctx, r.customer, r.target, r.channel, "agent");
    if (!check.ok && check.retryAt === undefined) return refused(`Not sent: ${check.words}`);
    return {
      status: "needs_approval",
      preview: {
        summary: `Send a ${r.channel === "sms" ? "text" : "email"} to ${r.target.name} (${r.to})`,
        lines: [
          ...(r.subject ? [`Subject: ${r.subject}`] : []),
          r.body,
          check.ok ? "It goes now." : `Held by the sending policy: ${check.words} It goes when that allows.`,
          "Written by an assistant; it is sent in the company's name once approved.",
        ],
        bindsTo: stableHash({ customer: r.customer._id, contact: r.target.contactId, channel: r.channel, to: r.to, subject: r.subject ?? null, body: r.body }),
      },
    };
  },
  run: async (ctx, args) => {
    const r = await recipient(ctx, args);
    if (typeof r === "string") return refused(r);
    try {
      const sent = await sendClientMessage(asMember(ctx), { customerId: r.customer._id, contactId: r.target.contactId, channel: r.channel, to: r.to, subject: r.subject, body: r.body, fromAgentDraft: true });
      return {
        status: "done",
        summary: sent.status === "queued" ? `Sent to ${r.target.name}` : `Held until the sending policy allows it${sent.words ? `: ${sent.words}` : ""}`,
        data: { messageId: sent.messageId, status: sent.status, sendAt: sent.sendAt },
        link: { href: `/app/clients/${r.customer._id}/conversations`, label: "Open the conversation" },
      };
    } catch (error) {
      return refused(words(error, "The message could not be sent."));
    }
  },
};

// ── Refunds and credits ──────────────────────────────────────────────────────────────────────────

type Money = { kind: "refund"; paymentId: Id<"payments">; alsoCredit: boolean } | { kind: "credit"; invoiceId: Id<"invoices"> };

async function moneyTarget(ctx: ToolCtx, args: Record<string, unknown>): Promise<Money | string> {
  if (ctx.role !== "owner") return "Refunds and credits are the Owner's decision.";
  if (args.kind === "refund") {
    const id = ctx.db.normalizeId("payments", String(args.paymentId ?? ""));
    const payment = id ? await ctx.db.get(id) : null;
    if (!payment || payment.companyId !== ctx.company._id) return "No such payment in this company. Look up the invoice's payments first.";
    if (payment.source === "manual") return "This was paid outside Stripe or Square, so the Owner returns the money and records it in Revenue on the payment.";
    return { kind: "refund", paymentId: payment._id, alsoCredit: args.alsoCredit === true };
  }
  const id = ctx.db.normalizeId("invoices", String(args.invoiceId ?? ""));
  const invoice = id ? await ctx.db.get(id) : null;
  if (!invoice || invoice.companyId !== ctx.company._id) return "No such invoice in this company.";
  return { kind: "credit", invoiceId: invoice._id };
}

const ISSUE_REFUND_OR_CREDIT: ChatTool = {
  name: "issue_refund_or_credit",
  label: "Preparing a refund or credit",
  description:
    "Refund a payment (Stripe or Square returns the money to the customer's card) or credit an invoice (they owe less; no money moves). The Owner approves Revenue's exact preview first: amount, customer, what they will owe after, and that a refund can't be undone. Give the reason in the customer's terms.",
  kind: "write",
  minimumRole: "owner",
  confirm: true,
  input: {
    type: "object",
    properties: {
      kind: { type: "string", enum: ["refund", "credit"] },
      paymentId: { ...ID("For a refund: the payment's id."), optional: true },
      invoiceId: { ...ID("For a credit: the invoice's id."), optional: true },
      amountCents: { type: "number", integer: true, min: 1 },
      reason: { type: "string", max: 500 },
      alsoCredit: { type: "boolean", optional: true, description: "For a refund: also take the amount off what they owe, so they aren't billed for it again." },
    },
  },
  preview: async (ctx, args) => {
    const target = await moneyTarget(ctx, args);
    if (typeof target === "string") return refused(target);
    const amountCents = Number(args.amountCents);
    const reason = String(args.reason ?? "").trim();
    if (!reason) return refused("Say why, so the customer's statement makes sense.");
    try {
      const plan = target.kind === "refund" ? await refundPlan(asMember(ctx), { paymentId: target.paymentId, amountCents, alsoCredit: target.alsoCredit }) : await creditPlan(asMember(ctx), { invoiceId: target.invoiceId, amountCents });
      if (plan.blocked) return refused(plan.blocked);
      return { status: "needs_approval", preview: { summary: `${target.kind === "refund" ? "Refund" : "Credit"} ${dollars(amountCents)}: ${reason}`, lines: plan.lines, bindsTo: plan.bindsTo } };
    } catch (error) {
      return refused(words(error, "That can't be prepared."));
    }
  },
  run: async (ctx, args) => {
    const target = await moneyTarget(ctx, args);
    if (typeof target === "string") return refused(target);
    const amountCents = Number(args.amountCents);
    const reason = String(args.reason ?? "").trim();
    const member = asMember(ctx);
    try {
      if (target.kind === "refund") {
        const plan = await refundPlan(member, { paymentId: target.paymentId, amountCents, alsoCredit: target.alsoCredit });
        const clientKey = `chat-${ctx.idempotencyKey}`.replace(/[^\w-]/g, "-").slice(0, 80).padEnd(8, "-");
        const { refundId, repeated } = await startRefund(member, { paymentId: target.paymentId, amountCents, reason, alsoCredit: target.alsoCredit, bindsTo: plan.bindsTo, clientKey });
        return { status: "done", summary: repeated ? "This refund was already started" : `Started a ${dollars(amountCents)} refund`, data: { refundId }, link: { href: "/app/finance?tab=invoices", label: "Open invoices" } };
      }
      const plan = await creditPlan(member, { invoiceId: target.invoiceId, amountCents });
      const { creditId } = await applyCredit(member, { invoiceId: target.invoiceId, amountCents, reason, bindsTo: plan.bindsTo });
      return { status: "done", summary: `Credited ${dollars(amountCents)}`, data: { creditId }, link: { href: `/app/finance?tab=invoices&invoice=${target.invoiceId}`, label: "Open the invoice" } };
    } catch (error) {
      return refused(words(error, "That couldn't be done."));
    }
  },
};

// ── Signatures ───────────────────────────────────────────────────────────────────────────────────

const SEND_FOR_SIGNATURE: ChatTool = {
  name: "send_for_signature",
  label: "Sending an agreement for signature",
  description:
    "Send an agreement's approved version to its named signers to sign electronically in Selestial: each gets a secure link by email. The person approves the exact version, signers and addresses first. Only an approved agreement whose text hasn't changed since can be sent.",
  kind: "write",
  minimumRole: "manager",
  confirm: true,
  input: { type: "object", properties: { agreementId: ID("The agreement's id."), expiresInDays: { type: "number", integer: true, min: 1, max: 90, optional: true } } },
  preview: async (ctx, args) => {
    const status = signingStatus();
    if (!status.configured) return refused(status.why);
    try {
      const agreement = await load(ctx, String(args.agreementId));
      const blockers = await sendBlockers(ctx as never, agreement);
      if (blockers.length) return refused(blockers.join(" "));
      const current = await versionRow(ctx, agreement);
      const signers = agreement.parties.filter((party) => party.signer);
      return {
        status: "needs_approval",
        preview: {
          summary: `Send "${agreement.title}" (version ${current.version}) for signature`,
          lines: [...signers.map((s) => `${s.name || "Signer"} (${s.role}): ${s.email}`), `The link stays open ${Number(args.expiresInDays ?? 14)} days.`, status.why],
          bindsTo: stableHash({ agreement: agreement._id, hash: current.hash, signers: signers.map((s) => [s.name, s.email]) }),
        },
      };
    } catch (error) {
      return refused(words(error, "No such agreement."));
    }
  },
  run: async (ctx, args) => {
    try {
      const agreement = await load(ctx, String(args.agreementId));
      const requestId = await startRequest(asMember(ctx) as never, agreement, { expiresInDays: args.expiresInDays === undefined ? undefined : Number(args.expiresInDays) });
      await ctx.scheduler.runAfter(0, internal.agreementSigning.dispatch, { requestId });
      return { status: "done", summary: `Sent "${agreement.title}" for signature`, data: { requestId }, link: { href: `/app/agreements/${agreement._id}`, label: "Open in Agreements" } };
    } catch (error) {
      return refused(words(error, "It couldn't be sent."));
    }
  },
};

export const ACTION_TOOLS: ChatTool[] = [SEND_CUSTOMER_MESSAGE, ISSUE_REFUND_OR_CREDIT, SEND_FOR_SIGNATURE];
