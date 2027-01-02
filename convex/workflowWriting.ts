/**
 * AI writing for workflow messages (docs/workflows/06-communication-designer.md, lib/workflows/messageWriter.ts): the
 * personal line of a personalized template, or the words written from the owner's instructions, for one recipient at
 * the moment their message is due.
 *
 * Charged as one "Personalized follow-up draft" (task follow_up_draft) only when usable words come back. Words that fail
 * the checks (lib/workflows/messageDesign.ts#aiTextProblem, and the agent's own) are not used and not charged; the
 * fallback words go and the reason is kept where the owner sees it. AI writing never decides whether a message goes:
 * that stays with the agent's own checks and the Owner's permission, and a person who is asked first sees the words.
 */
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { recordMeter } from "./agentUsage";
import { usageMeter } from "./lib/ai/meter";
import { finishExecution, openExecution } from "./lib/billing/executions";
import { reserveExecution } from "./lib/billing/reserve";
import { automate } from "./lib/recruiter/act";
import { checkDraft, type DraftInput } from "./lib/recruiter/drafting";
import { payWords } from "./lib/recruiter/offers";
import { nextReminderAttempt, reminderDesignFor, remindersFor } from "./lib/recruiter/reminderRule";
import { OPEN_FINDING } from "./lib/recruiter/schema";
import { recruiterSettings } from "./lib/recruiter/settings";
import { designedFollowUpEmail, partsFor } from "./lib/recruiter/words";
import { authorityFor } from "./lib/authority";
import { FOLLOW_UP } from "./lib/sales/actions";
import { dueProblem } from "./lib/sales/agentFollowUps";
import { currentQuote, view } from "./lib/sales/agentOpportunity";
import { quoteService } from "./lib/sales/agentQuotes";
import { quoteReminderDesign } from "./lib/sales/quoteRule";
import { agentSender } from "./lib/messaging/sender";
import { aiTextProblem, APPLICATION_REMINDER_SPEC, cleanDesign, QUOTE_REMINDER_SPEC } from "./lib/workflows/messageDesign";
import { messageWriter, type WriteInput } from "./lib/workflows/messageWriter";
import { KIND_WORDS } from "./lib/workflows/quoteWords";

const outcomeValidator = v.union(v.object({ kind: v.literal("written"), text: v.string() }), v.object({ kind: v.literal("declined"), why: v.string() }), v.object({ kind: v.literal("unavailable"), why: v.string() }));

// ── Recruiter: the application reminder ────────────────────────────────────────────────────────────

/** What the writer is given for one applicant's reminder: the role's approved details and the owner's own words. */
export const recruiterInput = internalQuery({
  args: { findingId: v.id("recruiterFindings") },
  handler: async (ctx, args): Promise<{ companyId: Id<"companies">; applicationId: Id<"applications">; input: WriteInput; approved: string; grounding: DraftInput } | null> => {
    const finding = await ctx.db.get(args.findingId);
    if (!finding || finding.draft?.state !== "drafting" || finding.prepared?.kind !== "reminder") return null;
    const application = await ctx.db.get(finding.applicationId);
    const company = application ? await ctx.db.get(application.companyId) : null;
    const need = application?.needId ? await ctx.db.get(application.needId) : null;
    if (!application || !company || !need) return null;
    const design = cleanDesign(reminderDesignFor(company, application).design);
    if (design.mode !== "personalize" && design.mode !== "instructions") return null;
    const { hours } = remindersFor(company, application);
    const attempt = finding.prepared.attempt ?? nextReminderAttempt(application);
    // Approved facts only. No name, address, link or anything the applicant wrote: the fields fill those in.
    const facts = [
      `Role: ${need.title}`,
      need.location ? `Location: ${need.location}` : "",
      need.responsibilities ? `What the work is: ${need.responsibilities.slice(0, 600)}` : "",
      need.requiredAvailability ? `Availability needed: ${need.requiredAvailability.slice(0, 300)}` : "",
      application.stage === "application_started" ? "Where they are: they started the application form and have not submitted it." : "Where they are: they have not opened the application form yet.",
      `This is reminder ${attempt} of ${hours.length}.`,
    ].filter(Boolean);
    const part = design.mode === "personalize" ? "line" : "body";
    const instructions = design.instructions ?? null;
    const input: WriteInput = { kind: "application_reminder", part, company: company.name, channel: "email", facts, template: design.mode === "personalize" ? `${design.body}` : null, instructions };
    const grounding: DraftInput = {
      company: company.name,
      firstName: null,
      role: { title: need.title, location: need.location ?? "", responsibilities: need.responsibilities ?? "", availability: need.requiredAvailability ?? "", engagement: need.engagement === "employee" ? "Employee" : "Independent contractor", pay: need.compensation ? payWords(need.compensation.pay) : null, payNote: need.compensation?.note ?? null },
      // The owner's own words count as approved: they published them.
      faq: [instructions, design.mode === "personalize" ? design.body : null, design.subject].filter(Boolean).join("\n"),
      message: "",
    };
    return { companyId: company._id, applicationId: application._id, input, approved: [facts.join("\n"), grounding.faq].join("\n"), grounding };
  },
});

export const recruiterReminder = internalAction({
  args: { findingId: v.id("recruiterFindings") },
  handler: async (ctx, args) => {
    const loaded = await ctx.runQuery(internal.workflowWriting.recruiterInput, { findingId: args.findingId });
    if (!loaded) {
      await ctx.runMutation(internal.workflowWriting.settleRecruiter, { findingId: args.findingId, outcome: { kind: "unavailable", why: "There was nothing to write from." } });
      return null;
    }
    const meter = usageMeter(paidAi(ctx, { payer: { companyId: loaded.companyId }, agent: "recruiter", what: "recruiter.reminder_writing" }));
    const writer = messageWriter("recruiter", meter);
    if (!writer) {
      await ctx.runMutation(internal.workflowWriting.settleRecruiter, { findingId: args.findingId, outcome: { kind: "unavailable", why: "AI writing isn't set up for Recruiter yet." } });
      return null;
    }
    const opened = await ctx.runMutation(internal.workflowWriting.openRecruiter, { findingId: args.findingId });
    if (!opened.executionId) {
      await ctx.runMutation(internal.workflowWriting.settleRecruiter, { findingId: args.findingId, outcome: { kind: "unavailable", why: opened.why } });
      return null;
    }
    const executionId = opened.executionId;
    const held = await reserveExecution(ctx, executionId);
    if (!held.ok) {
      await ctx.runMutation(internal.workflowWriting.settleRecruiter, { findingId: args.findingId, executionId, outcome: { kind: "unavailable", why: "Credits for AI writing could not be reserved." } });
      return null;
    }
    const written = await writer.write(loaded.input);
    await recordMeter(ctx, meter, { agent: "recruiter", task: "recruiter.reminder_writing", executionId });
    // Code decides whether the words may be used: the designer's checks, then Recruiter's own grounding check.
    const problem = written.text ? (aiTextProblem(written.text, APPLICATION_REMINDER_SPEC, loaded.input.part, loaded.approved, loaded.input.company) ?? checkDraft(written.text.replace(/\{[a-z_]+\}/g, ""), loaded.grounding)) : written.why;
    await ctx.runMutation(internal.workflowWriting.settleRecruiter, {
      findingId: args.findingId,
      executionId,
      outcome: written.text && !problem ? { kind: "written", text: written.text } : { kind: "declined", why: problem ?? "AI wrote nothing usable." },
      charged: Boolean(written.text && !problem && written.byModel),
    });
    return null;
  },
});

export const openRecruiter = internalMutation({
  args: { findingId: v.id("recruiterFindings") },
  handler: async (ctx, args): Promise<{ executionId: Id<"aiExecutions"> | null; why: string }> => {
    const finding = await ctx.db.get(args.findingId);
    const company = finding ? await ctx.db.get(finding.companyId) : null;
    if (!finding || !company) return { executionId: null, why: "The application is gone." };
    const earlier = (await ctx.db.query("aiExecutions").withIndex("by_company_key", (q) => q.eq("companyId", company._id).gte("key", `reminder-writing:${finding._id}:`).lt("key", `reminder-writing:${finding._id};`)).take(5)).length;
    const opened = await openExecution(ctx, {
      company,
      key: `reminder-writing:${finding._id}:${earlier}`,
      agent: "recruiter",
      task: "follow_up_draft",
      units: 1,
      autonomous: true,
      origin: "automatic",
      source: { table: "applications", id: finding.applicationId },
      link: { label: "Applicant", path: `/app/agents/recruiter/applicants?open=${finding.applicationId}` },
    });
    if (!opened.ok) return { executionId: null, why: opened.block === "not_approved" ? "AI writing has no approved credit price yet." : opened.message || "AI writing can't be charged right now." };
    return opened.repeated ? { executionId: null, why: "This reminder was already written." } : { executionId: opened.executionId, why: "" };
  },
});

export const settleRecruiter = internalMutation({
  args: { findingId: v.id("recruiterFindings"), executionId: v.optional(v.id("aiExecutions")), charged: v.optional(v.boolean()), outcome: outcomeValidator },
  handler: async (ctx, args) => {
    if (args.executionId) await finishExecution(ctx, args.executionId, args.charged ? { completedUnits: 1 } : { ended: "failed" });
    const finding = await ctx.db.get(args.findingId);
    if (!finding || !OPEN_FINDING.includes(finding.status) || finding.prepared?.kind !== "reminder") return null;
    const application = await ctx.db.get(finding.applicationId);
    const applicant = application ? await ctx.db.get(application.applicantId) : null;
    const company = application ? await ctx.db.get(application.companyId) : null;
    const need = application?.needId ? await ctx.db.get(application.needId) : null;
    if (!application || !applicant || !company || !need) return null;
    const now = Date.now();
    const design = cleanDesign(reminderDesignFor(company, application).design);
    if (args.outcome.kind === "written") {
      const written = design.mode === "personalize" ? { line: args.outcome.text } : { body: args.outcome.text };
      const email = designedFollowUpEmail(partsFor(company, recruiterSettings(company).fromName, applicant, need.title), design, written);
      const reason = design.mode === "personalize" ? "Their application is not finished. Your template, with one sentence AI wrote for them, checked before use." : "Their application is not finished. Written by AI from your instructions, checked before use.";
      await ctx.db.patch(finding._id, { prepared: { ...finding.prepared, subject: email.subject, body: email.body, writtenBy: "assistant", reason }, draft: undefined, updatedAt: now });
    } else {
      const fallback = design.mode === "personalize" ? "It goes without the personal line." : "It goes in Recruiter's standard words.";
      await ctx.db.patch(finding._id, { draft: { state: args.outcome.kind, at: now, why: `${args.outcome.why} ${fallback}`.slice(0, 300) }, updatedAt: now });
    }
    // The reminder goes by itself only where the Owner switched reminders on; otherwise it waits, words shown.
    await automate(ctx, application._id);
    return null;
  },
});

// ── Sales: the quote reminder ──────────────────────────────────────────────────────────────────────

/**
 * What the writer is given for one customer's quote reminder: the service and where the quote stands, and the owner's
 * own words. Never the price, the date, the link or anything the customer wrote: the merge fields fill those in. Null
 * when nothing is to be written: the wording has no AI part, or the reminder won't go (Sales' own checks say so), so
 * no model is called for words nobody would read.
 */
export const salesInput = internalQuery({
  args: { followUpId: v.id("salesFollowUps") },
  handler: async (ctx, args): Promise<{ companyId: Id<"companies">; input: WriteInput; approved: string } | null> => {
    const followUp = await ctx.db.get(args.followUpId);
    if (!followUp || followUp.status !== "scheduled" || followUp.purpose !== "quote") return null;
    // A person wrote this one reminder's words: nothing for AI to write, and no credit is spent.
    if (followUp.personWording) return null;
    const company = await ctx.db.get(followUp.companyId);
    const row = await ctx.db.get(followUp.opportunityId);
    const opportunity = row ? view(row) : null;
    if (!company || !opportunity || opportunity.agent.stage !== "quote_sent") return null;
    const design = quoteReminderDesign(company, followUp.rule);
    if (design.mode !== "personalize" && design.mode !== "instructions") return null;
    if (await dueProblem(ctx, opportunity, followUp)) return null;
    // Follow-ups switched off: the reminder only comes to a person, so no credit is spent writing it.
    const authority = await authorityFor(ctx, company._id, FOLLOW_UP);
    if (authority.kind !== "level" || authority.level === "off") return null;
    const quote = await currentQuote(ctx, opportunity);
    if (!quote || quote.status !== "sent") return null;
    const facts = [`Service: ${quoteService(quote)}`, `Kind of work: ${KIND_WORDS[opportunity.agent.kind]}`, "Where they are: they have the quote and haven't answered it yet.", `This is reminder ${followUp.attempt} of ${followUp.maxAttempts}.`];
    const input: WriteInput = { kind: "quote_reminder", part: design.mode === "personalize" ? "line" : "body", company: await agentSender(ctx, company), channel: opportunity.agent.channel, facts, template: design.mode === "personalize" ? `${design.body}` : null, instructions: design.instructions ?? null };
    // The owner's own words count as approved: they published them.
    return { companyId: followUp.companyId, input, approved: [facts.join("\n"), design.instructions, design.body, design.subject].filter(Boolean).join("\n") };
  },
});

export const openSales = internalMutation({
  args: { followUpId: v.id("salesFollowUps") },
  handler: async (ctx, args): Promise<{ executionId: Id<"aiExecutions"> | null; why: string }> => {
    const followUp = await ctx.db.get(args.followUpId);
    const company = followUp ? await ctx.db.get(followUp.companyId) : null;
    if (!followUp || !company) return { executionId: null, why: "The reminder is gone." };
    const earlier = (await ctx.db.query("aiExecutions").withIndex("by_company_key", (q) => q.eq("companyId", company._id).gte("key", `quote-writing:${followUp._id}:`).lt("key", `quote-writing:${followUp._id};`)).take(5)).length;
    const opened = await openExecution(ctx, {
      company,
      key: `quote-writing:${followUp._id}:${earlier}`,
      agent: "sales",
      task: "follow_up_draft",
      units: 1,
      autonomous: true,
      origin: "automatic",
      source: { table: "salesOpportunities", id: followUp.opportunityId },
      link: { label: "Sales", path: `/app/agents/sales/pipeline?open=${followUp.opportunityId}` },
    });
    if (!opened.ok) return { executionId: null, why: opened.block === "not_approved" ? "AI writing has no approved credit price yet." : opened.message || "AI writing can't be charged right now." };
    return opened.repeated ? { executionId: null, why: "This reminder was already written." } : { executionId: opened.executionId, why: "" };
  },
});

export type QuoteWriting = {
  /** What AI wrote and code accepted. */
  written?: { line?: string; body?: string };
  /** Why there is nothing to use, in the owner's words. */
  note?: string;
  /** The credit execution, settled where the reminder is prepared: charged only if these words are used. */
  executionId?: Id<"aiExecutions">;
  charged?: boolean;
};

/**
 * Writes the AI part of a due quote reminder, from Sales' run (convex/salesAgent.ts) before the reminder is prepared.
 * Returns nothing when the reminder has nothing for AI to write. The reminder still goes without AI's words when they
 * can't be had or fail the checks; the reason goes with it, where the owner sees it.
 */
export async function writeQuoteReminder(ctx: ActionCtx, followUpId: Id<"salesFollowUps">): Promise<QuoteWriting | null> {
  const loaded = await ctx.runQuery(internal.workflowWriting.salesInput, { followUpId });
  if (!loaded) return null;
  const meter = usageMeter(paidAi(ctx, { payer: { companyId: loaded.companyId }, agent: "sales", what: "sales.reminder_writing" }));
  const writer = messageWriter("sales", meter);
  if (!writer) return { note: "AI writing isn't set up for Sales yet." };
  const opened = await ctx.runMutation(internal.workflowWriting.openSales, { followUpId });
  if (!opened.executionId) return { note: opened.why };
  const executionId = opened.executionId;
  const held = await reserveExecution(ctx, executionId);
  if (!held.ok) return { note: "Credits for AI writing could not be reserved.", executionId, charged: false };
  let written: Awaited<ReturnType<typeof writer.write>>;
  try {
    written = await writer.write(loaded.input);
  } catch {
    written = { text: null, why: "AI didn't answer in time.", byModel: false };
  }
  await recordMeter(ctx, meter, { agent: "sales", task: "sales.reminder_writing", executionId });
  const problem = written.text ? aiTextProblem(written.text, QUOTE_REMINDER_SPEC, loaded.input.part, loaded.approved, loaded.input.company) : (written.why ?? "AI wrote nothing usable.");
  if (!written.text || problem) return { note: problem ?? "AI wrote nothing usable.", executionId, charged: false };
  return { written: loaded.input.part === "line" ? { line: written.text.trim() } : { body: written.text.trim() }, executionId, charged: written.byModel };
}
