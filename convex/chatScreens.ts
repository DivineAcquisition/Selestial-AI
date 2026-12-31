/**
 * The screens' own writes, for chat (docs/chat/04-screen-actions.md). When a person asks an agent for something a screen
 * does (book a visit, add a client, record a payment), chat runs that screen's own mutation as that person: the same
 * checks, the same records, the same notices. Nothing here is a second way to write a record.
 *
 * Only what is listed below can run, and only through a named chat tool (lib/chat/screenTools*.ts) that says what it
 * does and, when it reaches someone outside, spends or removes something, is approved first with its exact preview.
 *
 * Each runs as its own transaction inside the chat step, so one that is refused half way leaves nothing behind, though
 * chat goes on to say why. A rehearsal does everything and then undoes it: it is how a preview knows, before anyone is
 * asked to approve, that the step would go through, and what it would do.
 *
 * Internal only: a browser calls the screens' functions themselves.
 */
import { ConvexError, v } from "convex/values";

import * as assignments from "./assignments";
import * as agreementSigning from "./agreementSigning";
import * as agentRuntime from "./agentRuntime";
import * as applications from "./applications";
import * as availability from "./availability";
import * as calendarMoves from "./calendarMoves";
import * as clientCare from "./clientCare";
import * as clientProperties from "./clientProperties";
import * as clients from "./clients";
import * as companies from "./companies";
import * as companyAgreements from "./companyAgreements";
import * as consent from "./consent";
import * as coverage from "./coverage";
import * as dispatchOps from "./dispatchOps";
import * as expenses from "./expenses";
import * as finance from "./finance";
import * as financeMessages from "./financeMessages";
import * as hiringNeeds from "./hiringNeeds";
import * as integrations from "./integrations";
import * as interviews from "./interviews";
import * as jobs from "./jobs";
import * as managedEmail from "./managedEmail";
import * as marketingContent from "./marketingContent";
import * as permissions from "./permissions";
import * as retentionAgent from "./retentionAgent";
import * as salesInquiries from "./salesInquiries";
import * as settings from "./settings";
import * as tasks from "./tasks";
import * as workforce from "./workforce";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { asMemberOf, type AsMember } from "./lib/builders";
import { userError } from "./lib/errors";
import { bindsTo } from "./lib/finance/confirm";
import { amountRequested } from "./lib/finance/invoiceState";
import type { CreateVisitArgs } from "./lib/jobs/visits";
import type { Level } from "./lib/permissionCatalog";
import { isOwner, roleOf } from "./lib/roles";

type As = { member: Doc<"members">; company: Doc<"companies"> };

/** Steps a screen takes one after another, taken together here, so either all of them happen or none does. */
const together = <A, R>(run: (ctx: MutationCtx, access: As, args: A) => Promise<R>) => ({ together: run });
const step = <R>(screen: unknown, ctx: MutationCtx, access: As, args: Record<string, unknown>) => asMemberOf(screen)!(ctx, access, args) as Promise<R>;

/** Books a visit, and says what it came to: the price and crew are the server's, never chat's. */
const bookVisit = together(async (ctx, access, args: CreateVisitArgs) => {
  const jobId = await step<Id<"jobs">>(jobs.create, ctx, access, args);
  const job = (await ctx.db.get(jobId))!;
  return { jobId, service: job.serviceSnapshot?.name ?? job.serviceType, startsAt: job.startsAt, endsAt: job.endsAt, crew: job.requiredCrew ?? 1, priceCents: job.priceCents ?? null };
});

/** A draft invoice, with its lines when they were given. */
const draftInvoice = together(async (ctx, access, args: { jobId?: Id<"jobs">; customerId?: Id<"customers">; invoiceId?: Id<"invoices">; lines?: Doc<"invoices">["lines"]; depositCents?: number; memo?: string }) => {
  const made = args.invoiceId ? { invoiceId: args.invoiceId, existing: true } : await step<{ invoiceId: Id<"invoices">; existing: boolean }>(finance.createInvoice, ctx, access, { ...(args.jobId ? { jobId: args.jobId } : { customerId: args.customerId }) });
  if (args.lines || args.depositCents !== undefined || args.memo !== undefined) {
    const invoice = await ctx.db.get(made.invoiceId);
    if (!invoice || invoice.companyId !== access.company._id) throw userError("No such invoice in this company.");
    await step(finance.saveDraft, ctx, access, { invoiceId: invoice._id, revision: invoice.revision, lines: args.lines ?? invoice.lines, depositCents: args.depositCents ?? invoice.depositCents ?? null, memo: args.memo ?? invoice.memo ?? null });
  }
  const invoice = (await ctx.db.get(made.invoiceId))!;
  return { ...made, status: invoice.status, number: invoice.number ?? null, totalCents: invoice.totals.totalCents, taxCents: invoice.totals.taxCents, lines: invoice.lines.map((line) => ({ description: line.description, quantity: line.quantity, amountCents: line.amountCents })) };
});

/** Issues an invoice that is still a draft, writes the message Revenue would, and sends it: Issue, Prepare and Approve. */
const sendInvoiceMessage = together(async (ctx, access, args: { invoiceId: Id<"invoices">; kind: "invoice" | "reminder"; dueDate?: string; channel?: "email" | "sms" }) => {
  const found = await ctx.db.get(args.invoiceId);
  if (!found || found.companyId !== access.company._id) throw userError("No such invoice in this company.");
  const issued = found.status === "draft" && args.kind === "invoice";
  if (issued) await step(finance.issueInvoice, ctx, access, { invoiceId: found._id, revision: found.revision, dueDate: args.dueDate ?? null });
  const { draftId } = await step<{ draftId: Id<"financeMessages"> }>(financeMessages.prepare, ctx, access, { invoiceId: found._id, kind: args.kind, ...(args.channel ? { channel: args.channel } : {}) });
  let draft = (await ctx.db.get(draftId))!;
  // One already waiting may be for the other channel: it is written again for the one asked for.
  if (args.channel && draft.channel !== args.channel) {
    await step(financeMessages.edit, ctx, access, { draftId, channel: args.channel, subject: args.channel === "email" ? (draft.subject ?? "Your invoice") : null, body: draft.body });
    draft = (await ctx.db.get(draftId))!;
  }
  const [invoice, customer] = [(await ctx.db.get(found._id))!, (await ctx.db.get(found.customerId))!];
  const facts = await financeMessages.factsFor(draft, invoice, customer, Date.now());
  const sent = await step<{ ok: boolean; words: string }>(financeMessages.approve, ctx, access, { draftId, bindsTo: await bindsTo("send_customer_message", facts) });
  if (!sent.ok) throw userError(sent.words);
  return { issued, number: invoice.number ?? null, customer: customer.name, to: facts.to ?? null, channel: draft.channel, subject: draft.subject ?? null, body: draft.body, totalCents: invoice.totals.totalCents, askingCents: amountRequested(invoice), dueAt: invoice.dueAt ?? null, words: sent.words };
});

/** What changing an agent's permission would do, as Agent permissions shows it. Reads only. */
const previewPermission = together(async (ctx, { member, company }, args: { action: string; level: Level; perActionCents?: number; perDayCents?: number; until?: number }) => {
  if (!isOwner(roleOf(member.role))) throw userError("Only the Owner can change what an agent may do.", "not_allowed");
  return permissions.permissionPreview({ ...ctx, companyId: company._id, company, member, role: "owner", support: null }, args);
});

/** Turns an agent back on: resumed when it was paused, switched on when it was switched off. */
const startAgent = together(async (ctx, access, args: { agent: Doc<"companies">["pausedAgents"][number] }) => {
  await step(companies.resumeAgent, ctx, access, args);
  await step(agentRuntime.setAgent, ctx, access, { agent: args.agent, enabled: true });
  return null;
});

/** Every screen write chat may run. Adding one is adding a chat tool that names it. */
const SCREENS = {
  "clients.create": clients.create,
  "clients.update": clients.update,
  "clients.saveContact": clients.saveContact,
  "clients.restore": clients.restore,
  "clientProperties.save": clientProperties.save,
  "salesInquiries.create": salesInquiries.create,
  "salesInquiries.setDetails": salesInquiries.setDetails,
  "salesInquiries.setProperty": salesInquiries.setProperty,
  "salesInquiries.setSlot": salesInquiries.setSlot,
  "salesInquiries.move": salesInquiries.move,
  "salesInquiries.takeOver": salesInquiries.takeOver,
  "salesInquiries.handBack": salesInquiries.handBack,
  "workforce.add": workforce.add,
  "availability.setWeek": availability.setWeek,
  "availability.addTimeOff": availability.addTimeOff,
  "availability.removeTimeOff": availability.removeTimeOff,
  "tasks.complete": tasks.complete,
  "tasks.cancel": tasks.cancel,
  "tasks.setNextAction": tasks.setNextAction,
  "clientCare.resolve": clientCare.resolve,
  "clientCare.close": clientCare.close,
  "clientCare.reopen": clientCare.reopen,
  "clientCare.takeOver": clientCare.takeOver,
  "clientCare.handBack": clientCare.handBack,
  "clientCare.note": clientCare.note,
  bookVisit,
  "jobs.cancel": jobs.cancel,
  "calendarMoves.moveVisit": calendarMoves.moveVisit,
  "assignments.offer": assignments.offer,
  "assignments.release": assignments.release,
  "dispatchOps.recordCannotAttend": dispatchOps.recordCannotAttend,
  "retentionAgent.requestChange": retentionAgent.requestChange,
  "retentionAgent.requestFeedback": retentionAgent.requestFeedback,
  "retentionAgent.prepareReturnOffer": retentionAgent.prepareReturnOffer,
  draftInvoice,
  sendInvoiceMessage,
  "finance.recordPayment": finance.recordPayment,
  "expenses.addExpense": expenses.addExpense,
  "companyAgreements.setParties": companyAgreements.setParties,
  "agreementSigning.remindSigners": agreementSigning.remindSigners,
  "hiringNeeds.setCompensation": hiringNeeds.setCompensation,
  "interviews.addSlots": interviews.addSlots,
  "applications.sendApplication": applications.sendApplication,
  "marketingContent.approveItem": marketingContent.approveItem,
  "permissions.set": permissions.set,
  "companies.pauseAgent": companies.pauseAgent,
  startAgent,
  previewPermission,
  "consent.record": consent.record,
  "coverage.save": coverage.save,
  "settings.saveBusiness": settings.saveBusiness,
  "managedEmail.enable": managedEmail.enable,
  "integrations.request": integrations.request,
} as const;

export type Screens = typeof SCREENS;
export type ScreenName = keyof Screens;

function runner(name: string): AsMember | null {
  if (!Object.hasOwn(SCREENS, name)) return null;
  const entry = SCREENS[name as ScreenName];
  return "together" in entry ? (entry.together as AsMember) : asMemberOf(entry);
}

/** Thrown at the end of a rehearsal, so everything it did is undone. Never shown to anyone. */
const REHEARSED = "chat_rehearsed";

export const perform = internalMutation({
  args: { companyId: v.id("companies"), memberId: v.id("members"), screen: v.string(), args: v.any(), rehearse: v.boolean() },
  handler: async (ctx, input): Promise<{ result: string }> => {
    const run = runner(input.screen);
    if (!run) throw userError("That isn't something chat can do.");
    const [company, member] = [await ctx.db.get(input.companyId), await ctx.db.get(input.memberId)];
    if (!company || !member || member.companyId !== company._id || member.status !== "active") throw userError("You no longer have access to this company.", "not_allowed");
    // Results are handed back as text: they are read by chat, never stored, and may hold anything a screen returns.
    const result = JSON.stringify((await run(ctx, { member, company }, input.args as Record<string, unknown>)) ?? null);
    if (input.rehearse) throw new ConvexError({ code: REHEARSED, message: result });
    return { result };
  },
});
