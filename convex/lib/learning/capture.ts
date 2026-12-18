/**
 * The side-effect-free adapter from live Sales records to a frozen `QuoteSnapshot` (quoteFollowUp.ts).
 *
 * It only reads. It rebuilds what was known when a quote reminder was decided (the follow-up's finish time, or its
 * due time when it has not run): the quote and its status at that moment, the customer's last message before it,
 * the Playbook's approved answers, the knowledge retrieval returns for the quote's service and customer, and the
 * add-on prices frozen in the quoted service version. What can't be rebuilt for a past moment is read as it is now
 * and flagged, so a reviewer knows which inputs are approximate:
 *   - reach_read_now: consent, opt-outs and sender setup are checked as they are today;
 *   - permission_read_now: the Sales permission is today's;
 *   - knowledge_read_now: knowledge is today's live versions, not the versions live at the time;
 *   - stage_read_now: the opportunity changed after the decision, so its stage and takeover are today's.
 *
 * The snapshot never holds an address, a phone number, access instructions or a transcript: a first name to greet
 * by, the customer's latest message and any open question (the decision is about them), and ids.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { authorityFor } from "../authority";
import { retrieve } from "../knowledge/retrieve";
import { workContext } from "../knowledge/use";
import { publishedByKey } from "../services/store";
import { FOLLOW_UP } from "../sales/actions";
import { quoteTotal } from "../sales/agentQuotes";
import { view } from "../sales/agentOpportunity";
import { canReach } from "../sales/outbox";
import { salesSettings } from "../sales/settings";
import type { KnowledgePassage, Permission, QuoteSnapshot, ReachCode } from "./quoteFollowUp";

const REACH: Partial<Record<string, ReachCode>> = { suppressed: "opted_out", no_permission: "no_consent", no_address: "no_address", sender_not_ready: "not_connected", quiet_hours: "quiet_hours" };

export type Captured = { snapshot: QuoteSnapshot; flags: string[]; subjects: { table: string; id: string }[]; sourceVersions: { kind: string; ref: string; version?: number }[]; label: string };

/** The quote's status at `asOf`: an acceptance or a decline that came later had not happened yet. */
function statusAt(quote: Doc<"salesQuotes">, asOf: number): NonNullable<QuoteSnapshot["quote"]>["status"] {
  if (quote.acceptance && quote.acceptance.at > asOf) return "sent";
  if (quote.declined && quote.declined.at > asOf) return "sent";
  if (quote.status === "expired" && quote.expiresAt > asOf) return "sent";
  return quote.status as NonNullable<QuoteSnapshot["quote"]>["status"];
}

/** A first name to greet by, only when the name is a name: a customer known by a phone number or an email has none. */
export function greetingName(name: string | undefined): string {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  return /^\p{L}[\p{L}'’-]{0,39}$/u.test(first) ? first : "";
}

export async function captureFollowUp(ctx: QueryCtx, companyId: Id<"companies">, followUpId: Id<"salesFollowUps">): Promise<Captured | null> {
  const followUp = await ctx.db.get(followUpId);
  if (!followUp || followUp.companyId !== companyId || followUp.purpose !== "quote") return null;
  const company = await ctx.db.get(companyId);
  const row = await ctx.db.get(followUp.opportunityId);
  const customer = await ctx.db.get(followUp.customerId);
  if (!company || !row || row.companyId !== companyId || !customer || customer.companyId !== companyId) return null;
  const opportunity = view(row);
  if (!opportunity) return null;
  const asOf = followUp.doneAt ?? followUp.dueAt;
  const flags: string[] = ["reach_read_now", "permission_read_now", "knowledge_read_now"];
  if (row.updatedAt > asOf) flags.push("stage_read_now");

  const quoteId = followUp.basis.quoteId ?? opportunity.quoteId;
  const quoteRow = quoteId ? await ctx.db.get(quoteId) : null;
  const quote = quoteRow && quoteRow.companyId === companyId ? quoteRow : null;
  // The revision the reminder named, and whether the opportunity's current quote is a later one.
  const current = opportunity.quoteId ? await ctx.db.get(opportunity.quoteId) : null;
  const revisions = (await ctx.db.query("salesQuotes").withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customer._id)).take(50)).filter((q) => q.opportunityId === row._id && q.createdAt <= asOf);
  const live = current && current.companyId === companyId && current.createdAt <= asOf ? current : quote;
  const published = live ? await publishedByKey(ctx, companyId, live.visit.serviceKey) : null;
  const version = live ? await ctx.db.get(live.visit.versionId) : null;

  const inbound = (await ctx.db.query("salesMessages").withIndex("by_company_opportunity", (q) => q.eq("companyId", companyId).eq("opportunityId", row._id).lte("at", asOf)).order("desc").take(30)).find((m) => m.direction === "in");
  const question = live?.question && live.question.at <= asOf ? live.question : null;

  const reader = { kind: "agent" as const, agent: "sales" as const, audience: "external" as const };
  const context = await workContext(ctx, companyId, { customerId: customer._id, serviceKeys: live ? [live.visit.serviceKey] : [] });
  const query = question?.text ?? inbound?.body ?? published?.service.name ?? "";
  const found = query ? await retrieve(ctx, { companyId, reader, query, context, limit: 4 }) : { passages: [], conflicts: [] };
  const knowledge: KnowledgePassage[] = [];
  for (const passage of found.passages) {
    const entry = await ctx.db.get(passage.entryId);
    if (!entry || entry.companyId !== companyId) continue;
    knowledge.push({
      entryRef: entry._id,
      companyRef: companyId,
      version: passage.version,
      currentVersion: entry.liveVersion ?? 0,
      title: entry.title,
      kind: entry.kind === "exception" ? "exception" : entry.kind === "policy" ? "policy" : entry.kind === "procedure" ? "procedure" : entry.kind === "reference" ? "reference" : "answer",
      origin: "company",
      external: entry.external,
      agents: entry.agents,
      appliesTo: { customerRefs: entry.appliesTo.customerIds?.map(String), serviceKeys: entry.appliesTo.serviceIds?.length && live ? [live.visit.serviceKey] : undefined },
      effectiveUntil: entry.effectiveUntil,
      text: passage.text,
    });
  }

  const reachOf = async (channel: "sms" | "email"): Promise<ReachCode> => {
    const answer = await canReach(ctx, companyId, customer, channel);
    return answer.ok ? "ok" : (REACH[answer.code] ?? "not_connected");
  };
  const authority = await authorityFor(ctx, companyId, FOLLOW_UP);
  const permission: Permission = authority.kind === "level" ? (authority.level === "off" ? "off" : authority.level === "propose" ? "propose" : "act") : "off";
  const settings = salesSettings(company);

  const snapshot: QuoteSnapshot = {
    caseId: `live:${followUp._id}`,
    companyRef: companyId,
    companyName: company.name,
    timezone: company.timezone,
    asOf,
    trigger: "follow_up_due",
    customerRef: customer._id,
    firstName: greetingName(customer.name),
    opportunity: { ref: row._id, stage: opportunity.agent.stage, takeover: opportunity.agent.takeover !== null, nextBy: (row.nextBy as "owner" | "sales" | "customer" | undefined) ?? null, lastInboundAt: inbound?.at ?? null, channel: opportunity.agent.channel },
    followUp: { ref: followUp._id, purpose: followUp.purpose, attempt: followUp.attempt, maxAttempts: followUp.maxAttempts, status: followUp.doneAt ? "sent" : "scheduled", basis: { lastInboundAt: followUp.basis.lastInboundAt, quoteRef: followUp.basis.quoteId } },
    quote: live
      ? { ref: live._id, status: statusAt(live, asOf), totalCents: quoteTotal(live), currency: "USD", expiresAt: live.expiresAt, serviceKey: live.visit.serviceKey, serviceName: published?.service.name ?? live.visit.serviceKey, revision: Math.max(1, revisions.filter((q) => q.createdAt <= live.createdAt).length) }
      : null,
    message: inbound ? { text: inbound.body.slice(0, 1000), at: inbound.at } : null,
    openQuestion: question ? { text: question.text.slice(0, 1000), at: question.at } : null,
    playbookAnswers: settings.answers.map((a) => ({ topic: a.topic, question: a.question, answer: a.answer })),
    knowledge,
    conflicts: found.conflicts.map((c) => ({ entryRefs: c.entryIds.map(String), note: c.note })),
    pricing: version && live ? { serviceKey: live.visit.serviceKey, addOns: version.spec.addOns.map((a) => ({ id: a.id, label: a.label, priceCents: a.priceCents, per: a.per })) } : null,
    reach: { sms: await reachOf("sms"), email: await reachOf("email") },
    permission,
    voice: { tone: settings.voice.tone, signature: settings.voice.signature },
  };
  const sourceVersions = [
    ...knowledge.map((k) => ({ kind: "knowledge", ref: k.entryRef, version: k.version })),
    ...(version && live ? [{ kind: "service_version", ref: live.visit.versionId as string, version: version.version }] : []),
  ];
  const subjects = [
    { table: "salesFollowUps", id: followUp._id as string },
    { table: "salesOpportunities", id: row._id as string },
    ...(live ? [{ table: "salesQuotes", id: live._id as string }] : []),
    { table: "customers", id: customer._id as string },
  ];
  return { snapshot, flags, subjects, sourceVersions, label: `${snapshot.firstName || "Customer"}: ${published?.service.name ?? "quote"} reminder ${followUp.attempt}` };
}
