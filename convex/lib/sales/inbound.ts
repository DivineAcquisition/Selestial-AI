/**
 * A text that reached the company's number and is not a keyword (STOP, HELP, START): is it the Sales agent's?
 *
 *  - From a prospect with an open opportunity: yes. It joins that conversation and Sales reads it.
 *  - From a number nobody on record has: it is a new inquiry, if the Playbook says Sales takes inquiries
 *    by text. Texting the company first is the permission to answer by text, and is recorded as that.
 *  - From a customer already on record, with no open opportunity: no. The text goes to their client
 *    conversation (Clients) and a task for a person, as before.
 *  - From a cleaner or an applicant: no.
 *  - From a client whose conversation a person is holding (Clients): no. The person answers.
 *
 * Unlike the compliance handler, which keeps only an excerpt, Sales keeps the message: it is the
 * customer's request, and the conversation cannot be read without it.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { RecipientRecord } from "../compliance/recipients";
import { AGENT_PROFILES } from "../departments";
import { allow, allowShared } from "../rateLimit";
import { quiet } from "./quiet";
import { agentStage, load, setNext, setStage, SYSTEM, type Opp } from "./agentOpportunity";
import { asksAnotherWay } from "./interpret";
import { fileInquiry, hasServiceHistory, openOpportunityFor, recordInbound } from "./intake";
import { OPEN_STAGES } from "./agentSchema";
import { enqueueRun } from "./runs";
import { replyPause } from "../messaging/replyPace";
import { salesSettings } from "./settings";

const HOUR = 60 * 60_000;
/** How long after Sales last wrote to an existing client a reply is still part of that sales conversation. */
const LIVE_CONVERSATION_MS = 14 * 24 * HOUR;
/** Words about a client's existing visits or plan: Care's to work, whatever Sales has open. */
const ABOUT_EXISTING_SERVICE = /\b(cancel|reschedul\w*|postpone|skip|move (my|the|our)|running late|my (visit|cleaning|clean|appointment|cleaner|plan)|(the|our|tomorrow'?s|today'?s|next) (visit|cleaning|clean|appointment)|gate code|door code|lockbox|key|complain\w*|damage\w*|missed|not happy|refund)\b/i;

/**
 * A client the company already cleans for writes to Sales' conversation: Care's, unless Sales' own conversation with
 * them is live and the message is not about the service they already have (platform review P2-003; for email,
 * P2-032). Used for texts and for replies to Sales' email.
 */
export async function belongsToCare(ctx: MutationCtx, opportunity: Pick<Opp, "agent" | "lastOutboundAt" | "companyId">, customerId: Id<"customers">, body: string, receivedAt: number): Promise<boolean> {
  if (!(await hasServiceHistory(ctx, opportunity.companyId, customerId))) return false;
  const live = OPEN_STAGES.includes(opportunity.agent.stage) && opportunity.lastOutboundAt !== undefined && receivedAt - opportunity.lastOutboundAt < LIVE_CONVERSATION_MS;
  return !live || ABOUT_EXISTING_SERVICE.test(body);
}

export async function salesInboundSms(ctx: MutationCtx, input: { companyId: Id<"companies">; from: string; body: string; receivedAt: number; known: RecipientRecord[]; providerId?: string }): Promise<boolean> {
  if (!AGENT_PROFILES.sales.built) return false;
  const company = await ctx.db.get(input.companyId);
  if (!company) return false;
  // A number shared with a cleaner or an applicant is not Sales's to answer.
  if (input.known.some((person) => person.kind !== "customer")) return false;
  const customers = input.known.filter((person) => person.kind === "customer");
  if (customers.length > 1) return false;

  let opportunity: Opp | null = null;
  if (customers.length === 1) {
    const customerId = customers[0].id as Id<"customers">;
    // A person is holding this client's conversation: they answer it, not the agent.
    const record = await ctx.db.get(customerId);
    if (record?.conversationHeld) return false;
    opportunity = await openOpportunityFor(ctx, company._id, customerId);
    // Someone already on record with no open inquiry: their text belongs to their client conversation
    // (Clients), not to a new sales inquiry. Only an unknown number starts one.
    if (!opportunity) return false;
    // A client the company already cleans for is Care's, even with an inquiry open (Care opens some itself, for an
    // extra it cannot price). Sales keeps the text only while its own conversation with them is live and the text
    // is not about the service they already have: "please cancel my visit tomorrow" must reach Care, never close a
    // quote as lost (platform review P2-003). Care hands a sales question back to Sales itself.
    if (await belongsToCare(ctx, opportunity, customerId, input.body, input.receivedAt)) return false;
  }
  if (opportunity) {
    if (!(await allow(ctx, `sales-inbound:${company._id}:${input.from}`, 30, HOUR))) return true;
    const { message, created } = await recordInbound(ctx, opportunity, { channel: "sms", body: input.body, providerId: input.providerId, at: input.receivedAt });
    if (!created) return true;
    const fresh = await load(ctx, opportunity._id);
    // While a person holds the conversation the message is kept and shown, and the agent does not answer it.
    if (!fresh.agent.takeover) await enqueueRun(ctx, fresh, { trigger: "reply", key: `reply:${message._id}`, messageId: message._id, delayMs: replyPause("sms", message._id) });
    return true;
  }
  if (!salesSettings(company).eligibility.textInquiries) return false;
  // A stream of texts from unknown numbers cannot open a stream of opportunities.
  if (!(await allow(ctx, `sales-inquiry:${company._id}:${input.from}`, 3, HOUR)) || !(await allowShared(ctx, `sales-inquiry:${company._id}`, 200, HOUR))) return true;
  const { opportunity: filed, created } = await fileInquiry(ctx, company, {
    contact: { name: customers[0]?.name ?? "", phone: input.from },
    customerId: customers[0] ? (customers[0].id as Id<"customers">) : undefined,
    kind: "residential",
    source: { kind: "sms", externalId: input.providerId },
    inquiry: input.body,
    receivedAt: input.receivedAt,
    channel: "sms",
    consent: [{ channel: "sms", source: "text_reply", evidence: "Texted the company's number first to ask about service." }],
    dedupeKey: `sms:${input.providerId ?? `${input.from}:${input.receivedAt}`}`,
    providerId: input.providerId,
    actor: SYSTEM,
  });
  if (created) {
    const first = await ctx.db
      .query("salesMessages")
      .withIndex("by_company_opportunity", (q) => q.eq("companyId", company._id).eq("opportunityId", filed._id))
      .first();
    await enqueueRun(ctx, filed, { trigger: "inquiry", key: `inquiry:${filed._id}`, messageId: first?._id, delayMs: replyPause("sms", filed._id) });
  }
  return true;
}

/**
 * The customer opted out (STOP, or asked in their own words). Sales stops and closes what it had open with them. `words`:
 * what they wrote, when it wasn't a keyword. "Don't text me, call me instead" ends the texts, not their interest: the lead
 * stays open for a person.
 */
export async function salesOptedOut(ctx: MutationCtx, companyId: Id<"companies">, known: RecipientRecord[], words?: string): Promise<void> {
  for (const person of known) {
    if (person.kind !== "customer") continue;
    const rows = await ctx.db
      .query("salesOpportunities")
      .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", person.id as Id<"customers">))
      .take(50);
    for (const row of rows) {
      const stage = agentStage(row);
      if (!row.intake || stage === "won" || stage === "closed_lost" || (row.channel ?? "sms") !== "sms") continue;
      await quiet(ctx, row, "The customer asked not to be texted.", SYSTEM);
      if (words && asksAnotherWay(words)) {
        await setNext(ctx, await load(ctx, row._id), { what: `${person.name} asked to be reached another way, so texts to them have stopped. Reply the way they asked: "${words.trim().replace(/\s+/g, " ").slice(0, 160)}"`, by: "owner", dueAt: Date.now() }, SYSTEM);
        continue;
      }
      // A booking already in progress is a person's to sort out; anything earlier is closed.
      if (stage !== "booking_pending") await setStage(ctx, await load(ctx, row._id), "closed_lost", SYSTEM, { reason: "opted_out", note: "Replied STOP." });
    }
  }
}
