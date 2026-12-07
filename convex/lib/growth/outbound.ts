/**
 * Growth outbound messages (docs/growth/00-architecture.md, "Inbox and delivery"). Every SMS and email to a prospect,
 * whether a person, a journey or the AI wrote it, is a growthMessages row made here, queued, and sent by
 * convex/growthInbox.ts deliver, which checks convex/lib/growth/policy.ts again at the moment of sending.
 *
 * Costs are Selestial's own (providerCost on the row). Nothing here reads or charges a company's messaging balance.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { salesSequencesAllowed } from "../prospects/pipeline";
import { CUSTOMER_TRIGGERS, type Step } from "./journeys";
import { decide, type PolicyInput, type Verdict } from "./policy";
import { addressOf, conversationOf, ensureConversation, growthSettings, isSuppressed, type GrowthSettings } from "./records";

type Ctx = QueryCtx | MutationCtx;
const DAY = 86_400_000;

export type Author = Doc<"growthMessages">["author"];

const AUTOMATED_KINDS = ["ai", "journey"] as const;
/** A message in one of these has gone, or may have gone, to the provider. */
const SENT_STATES = ["sending", "sent", "delivered", "unconfirmed"] as const;

export function isAutomated(author: Author): boolean {
  return (AUTOMATED_KINDS as readonly string[]).includes(author.kind);
}

/** Whether a prospect reached out to Selestial first: booked, filled a form, or wrote in. */
export function initiated(p: Doc<"prospects">, conv: Doc<"growthConversations"> | null): boolean {
  return Boolean(p.iclosedContactId || p.ghlContactId || p.first || conv?.lastInboundAt || p.firstSource?.channel === "website" || p.firstSource?.channel === "booking");
}

/** The facts the send-time policy needs, read fresh. */
export async function policyInput(ctx: Ctx, p: Doc<"prospects">, channel: "sms" | "email", opts: { automated: boolean; plannedAt?: number; customerMessage?: boolean; settings?: GrowthSettings; now?: number }): Promise<PolicyInput> {
  const settings = opts.settings ?? (await growthSettings(ctx));
  const now = opts.now ?? Date.now();
  const conv = await conversationOf(ctx, p._id);
  const address = addressOf(p, channel);
  const recent = await ctx.db
    .query("growthMessages")
    .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
    .order("desc")
    .take(200);
  const sentStates = new Set<string>(SENT_STATES);
  const automated = recent.filter((m) => m.direction === "outbound" && isAutomated(m.author) && sentStates.has(m.status));
  // Only their own text is a basis to text them: one from a stakeholder on the thread (contactId), or from any number
  // but the one we would text, never is (docs/growth/00-architecture.md, "Stakeholders carry their own consent").
  const lastInboundSms = recent.find((m) => m.direction === "inbound" && m.channel === "sms" && m.contactId === undefined && m.from === address);
  let automatedToday = 0;
  if (opts.automated) {
    // Today's sent automated messages, read by index: the day's inbound, notes, dry runs, blocked and cancelled rows
    // are never read, and no more rows than the cap needs.
    const cap = settings.limits.dailyAutomatedCap;
    for (const kind of AUTOMATED_KINDS) {
      for (const status of SENT_STATES) {
        if (automatedToday >= cap) break;
        const rows = await ctx.db
          .query("growthMessages")
          .withIndex("by_author_status_created", (q) => q.eq("author.kind", kind).eq("status", status).gte("createdAt", now - DAY))
          .take(Math.ceil(cap - automatedToday));
        automatedToday += rows.length;
      }
    }
  }
  return {
    channel,
    automated: opts.automated,
    now,
    address,
    settings: { stopped: Boolean(settings.stopped), automation: settings.automation, channels: settings.channels, window: settings.window, limits: settings.limits, defaultTimeZone: settings.defaultTimeZone },
    prospect: {
      merged: Boolean(p.mergedInto),
      consent: p.consent[channel],
      suppressed: await isSuppressed(ctx, address, channel),
      pausedAt: p.automationPausedAt ?? null,
      takeover: Boolean(conv?.takeover),
      salesAllowed: salesSequencesAllowed(p.stage),
      customerMessage: opts.customerMessage ?? false,
      timeZone: p.timeZone ?? null,
      initiated: initiated(p, conv),
      lastInboundSmsAt: lastInboundSms?.createdAt ?? null,
      lastInboundAt: conv?.lastInboundAt ?? null,
      automatedSent: automated.length,
      lastAutomatedAt: automated[0]?.sentAt ?? automated[0]?.createdAt ?? null,
    },
    ...(opts.plannedAt !== undefined ? { plannedAt: opts.plannedAt } : {}),
    automatedToday,
  };
}

export async function checkSend(ctx: Ctx, p: Doc<"prospects">, channel: "sms" | "email", opts: { automated: boolean; plannedAt?: number; customerMessage?: boolean }): Promise<Verdict> {
  return decide(await policyInput(ctx, p, channel, opts));
}

/**
 * For a journey's message: the journey, the enrollment and the step that wrote it, read now, and whether it is a
 * customer journey (setup, activation, retention, expansion). Null for any other message. convex/growthInbox.ts
 * claim holds a journey message whose journey is off, whose enrollment ended, or whose step's stages no longer hold.
 */
export async function journeyOf(ctx: Ctx, message: Doc<"growthMessages">): Promise<{ journey: Doc<"growthJourneys"> | null; enrollment: Doc<"growthEnrollments"> | null; step: Step | null; customer: boolean } | null> {
  if (!message.stepRunId) return null;
  const run = await ctx.db.get(message.stepRunId);
  if (!run) return { journey: null, enrollment: null, step: null, customer: false };
  const journey = await ctx.db.get(run.journeyId);
  const enrollment = await ctx.db.get(run.enrollmentId);
  const version = enrollment
    ? await ctx.db
        .query("growthJourneyVersions")
        .withIndex("by_journey", (q) => q.eq("journeyId", run.journeyId).eq("version", enrollment.version))
        .first()
    : null;
  return { journey, enrollment, step: version?.steps.find((s) => s.id === run.stepId) ?? null, customer: journey ? CUSTOMER_TRIGGERS.has(journey.trigger.kind) : false };
}

/**
 * Queues a message and schedules its delivery. The idempotency key is fixed here (growth-<messageId>) and sent with
 * every try, so no retry can send twice.
 */
export async function queueMessage(ctx: MutationCtx, input: { prospectId: Id<"prospects">; channel: "sms" | "email"; body: string; subject?: string; author: Author; dueAt?: number; stepRunId?: Id<"growthStepRuns">; aiRunId?: Id<"growthAiRuns">; contactId?: Id<"growthContacts"> }): Promise<Id<"growthMessages">> {
  const conv = await ensureConversation(ctx, input.prospectId);
  const now = Date.now();
  const id = await ctx.db.insert("growthMessages", {
    conversationId: conv._id,
    prospectId: input.prospectId,
    direction: "outbound",
    channel: input.channel,
    author: input.author,
    body: input.body.slice(0, input.channel === "sms" ? 1600 : 20_000),
    status: "queued",
    attempts: 0,
    dueAt: input.dueAt ?? now,
    createdAt: now,
    ...(input.subject ? { subject: input.subject.slice(0, 200) } : {}),
    ...(input.stepRunId ? { stepRunId: input.stepRunId } : {}),
    ...(input.aiRunId ? { aiRunId: input.aiRunId } : {}),
    ...(input.contactId ? { contactId: input.contactId } : {}),
  });
  await ctx.db.patch(id, { idempotencyKey: `growth-${id}` });
  await ctx.scheduler.runAt(Math.max(now, input.dueAt ?? now), internal.growthInbox.deliver, { messageId: id });
  return id;
}

/** Updates a thread after a message is added. */
export async function touchConversation(ctx: MutationCtx, conversationId: Id<"growthConversations">, message: { direction: "inbound" | "outbound" | "note"; body: string; at: number; needsReply?: boolean }) {
  const conv = await ctx.db.get(conversationId);
  if (!conv) return;
  await ctx.db.patch(conv._id, {
    lastMessageAt: Math.max(conv.lastMessageAt, message.at),
    preview: message.body.replace(/\s+/g, " ").trim().slice(0, 140),
    lastDirection: message.direction,
    ...(message.direction === "inbound" ? { lastInboundAt: message.at, unread: conv.unread + 1, needsReply: message.needsReply ?? true, status: "open" as const } : {}),
    ...(message.direction === "outbound" ? { lastOutboundAt: message.at, needsReply: false, status: "waiting" as const } : {}),
  });
}
