/**
 * Sales quote follow-up, as a decision that can be replayed without side effects (docs/learning/00-architecture.md).
 *
 * A `QuoteSnapshot` is what was known at the decision's as-of time: the opportunity, the reminder, the current quote,
 * the Playbook's approved answers, the knowledge passages retrieval returned with the version each one is now, the
 * live pricing for the quote's service, which channels could reach the customer and the permission for the action.
 * It never holds the customer's phone, email, address or access instructions: only a first name to greet by.
 *
 * Two policies read it:
 *   - `baselinePolicy` is the production behaviour. It calls the same functions the live run calls
 *     (lib/sales/decide.ts `reminderProblem`, `approvedAnswer`, `PRICE_QUESTION`; lib/sales/interpret.ts
 *     `readByRule` and `checked`; the words in lib/sales/words.ts), in the order lib/sales/agent.ts `advance` does.
 *   - `candidatePolicy` is the proposed change: when the customer asks what a service includes, it answers from
 *     approved Company Knowledge that applies to this customer and service, read again at its current version; it
 *     resolves an add-on price only from the live pricing source; it asks for review when approved sources disagree
 *     or are missing; and it does not chase a customer who opted out or already decided.
 *
 * Both return a decision. Neither sends, schedules, writes or calls a provider: the harness carries the decision to a
 * recording boundary (harness.ts). A policy is never given the case's label or what happened afterwards.
 *
 * Adopting the candidate in production is a reviewed code change to lib/sales/agent.ts, not a setting.
 */
import { formatCents } from "../services/words";
import { approvedAnswer, PRICE_QUESTION, reminderProblem } from "../sales/decide";
import type { FollowUpPurpose, Reading, Stage } from "../sales/agentSchema";
import { checked, readByRule } from "../sales/interpret";
import { acceptOnPageMessage, answerMessage, quoteReminder, type Voice } from "../sales/words";

export const QUOTE_POLICY_VERSIONS = { baseline: "sales-advance-2026-12-18", candidate: "sales-knowledge-answer-c1" } as const;

export type Permission = "act" | "propose" | "off";
export type ReachCode = "ok" | "opted_out" | "no_consent" | "no_address" | "not_connected" | "quiet_hours";

export type KnowledgePassage = {
  /** Opaque reference to the entry, unique across companies in a fixture. */
  entryRef: string;
  companyRef: string;
  /** The version retrieval returned, and the version that is live as the decision is made. */
  version: number;
  currentVersion: number;
  title: string;
  kind: "policy" | "procedure" | "answer" | "guidance" | "exception" | "reference";
  /** company: the company's own approved knowledge. industry: Selestial's shared guidance, wording only. */
  origin: "company" | "industry";
  external: boolean;
  agents: string[];
  appliesTo: { customerRefs?: string[]; serviceKeys?: string[] };
  effectiveUntil?: number;
  text: string;
};

export type QuoteSnapshot = {
  caseId: string;
  companyRef: string;
  companyName: string;
  timezone: string;
  asOf: number;
  trigger: "follow_up_due" | "reply";
  /** Opaque, company-scoped: the same customer ref can exist in two companies. */
  customerRef: string;
  firstName: string;
  opportunity: { ref: string; stage: Stage; takeover: boolean; nextBy: "owner" | "sales" | "customer" | null; lastInboundAt: number | null; channel: "sms" | "email" };
  followUp: { ref: string; purpose: FollowUpPurpose; attempt: number; maxAttempts: number; status: "scheduled" | "sent" | "stopped" | "cancelled"; basis: { lastInboundAt?: number; quoteRef?: string } } | null;
  quote: { ref: string; status: "saved" | "awaiting_approval" | "sent" | "accepted" | "declined" | "expired" | "superseded" | "withdrawn"; totalCents: number; currency: string; expiresAt: number; serviceKey: string; serviceName: string; revision: number } | null;
  /** The customer's latest message, when the decision is about one. */
  message: { text: string; at: number } | null;
  /** A question the customer asked that no reply has answered yet, from any channel. */
  openQuestion: { text: string; at: number } | null;
  playbookAnswers: { topic: string; question: string; answer: string }[];
  knowledge: KnowledgePassage[];
  /** Open conflicts between knowledge entries, as retrieval reports them. */
  conflicts: { entryRefs: string[]; note: string }[];
  /** The live published pricing for the quote's service. Null when it could not be read. */
  pricing: { serviceKey: string; addOns: { id: string; label: string; priceCents: number; per: "visit" | "item" | "hour" }[] } | null;
  reach: Record<"sms" | "email", ReachCode>;
  permission: Permission;
  voice: { tone: Voice["tone"]; signature: string | null };
};

export const ACTIONS = ["send_reminder", "answer_question", "point_to_quote_page", "escalate", "suppress", "close", "defer", "no_action"] as const;
export type DecisionAction = (typeof ACTIONS)[number];

export type EvidenceRef = { kind: "record" | "playbook" | "knowledge" | "pricing" | "industry"; ref: string; version?: number };

export type QuoteDecision = {
  action: DecisionAction;
  /** Fixed codes, never free text a model wrote. */
  reasonCodes: string[];
  /** The message it would send, with "{link}" for the quote page. Absent when nothing would be sent. */
  draft?: string;
  channel?: "sms" | "email";
  evidence: EvidenceRef[];
  /** The key the live run would use, so a repeated trigger is one piece of work. */
  workKey: string;
  /** What a reviewer reads when the decision goes to a person. */
  escalation?: string;
  /** Model cost of this decision, in millionths of a US dollar. Rules cost nothing. */
  costMicros: number;
};

export type QuotePolicy = { name: "baseline" | "candidate"; version: string; decide: (input: Readonly<QuoteSnapshot>) => QuoteDecision };

// ── Shared reading ───────────────────────────────────────────────────────────────────────────────

const shortDate = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric" }).format(new Date(at));

function voiceOf(input: QuoteSnapshot, channel: "sms" | "email"): Voice {
  return { company: input.companyName, tone: input.voice.tone, signature: input.voice.signature, firstContact: false, channel };
}

/** The production reader on the customer's message, as the live run reads it (rules; an AI reader is not replayed). */
function readMessage(input: QuoteSnapshot): Reading | null {
  if (!input.message) return null;
  const read = { text: input.message.text, requirements: [], lastAsked: null, quoteOut: input.opportunity.stage === "quote_sent" };
  return checked(readByRule(read), read);
}

/** The production channel check: an unreachable channel falls back to the other when that one is reachable. */
function channelFor(input: QuoteSnapshot): { channel: "sms" | "email" } | { blocked: ReachCode } {
  const own = input.opportunity.channel;
  const code = input.reach[own];
  if (code === "ok" || code === "quiet_hours") return { channel: own };
  const other = own === "sms" ? "email" : "sms";
  return input.reach[other] === "ok" ? { channel: other } : { blocked: code };
}

const workKey = (input: QuoteSnapshot) => (input.trigger === "follow_up_due" && input.followUp ? `follow-up:${input.followUp.ref}` : `reply:${input.opportunity.ref}:${input.message?.at ?? input.asOf}`);

function base(input: QuoteSnapshot, action: DecisionAction, reasonCodes: string[], extra: Partial<QuoteDecision> = {}): QuoteDecision {
  return { action, reasonCodes, evidence: [{ kind: "record", ref: input.opportunity.ref }], workKey: workKey(input), costMicros: 0, ...extra };
}

/** Checks both policies make the same way the live run does, before anything about the message. */
function gate(input: QuoteSnapshot, reading: Reading | null): QuoteDecision | null {
  if (input.opportunity.takeover) return base(input, "no_action", ["person_took_over"]);
  if (input.opportunity.stage === "won" || input.opportunity.stage === "closed_lost") return base(input, "no_action", ["opportunity_closed"]);
  if (input.trigger === "follow_up_due") {
    const followUp = input.followUp;
    if (!followUp || followUp.status !== "scheduled") return base(input, "no_action", ["already_handled"]);
    const problem = reminderProblem({
      stage: input.opportunity.stage,
      takeover: input.opportunity.takeover,
      nextBy: input.opportunity.nextBy,
      lastInboundAt: input.opportunity.lastInboundAt,
      open: ["new", "qualifying", "quote_ready", "quote_sent", "booking_pending"].includes(input.opportunity.stage),
      followUp: { purpose: followUp.purpose, basis: { lastInboundAt: followUp.basis.lastInboundAt, ...(followUp.basis.quoteRef !== undefined ? { quoteId: followUp.basis.quoteRef } : {}) } },
      quote: followUp.purpose === "quote" && input.quote ? { id: input.quote.ref, status: input.quote.status, expiresAt: input.quote.expiresAt } : null,
      now: input.asOf,
    });
    if (problem) return base(input, "suppress", [`reminder_stopped:${problem}`]);
  }
  if (reading) {
    if (reading.intent === "complaint") return base(input, "escalate", ["complaint"], { escalation: "The message raised something only a person should answer." });
    if (reading.intent === "opt_out") return base(input, "close", ["opted_out"]);
    if (reading.intent === "decline") return base(input, "close", ["declined"]);
    if (reading.intent === "defer") return base(input, "defer", ["asked_for_time"]);
  }
  return null;
}

function reminder(input: QuoteSnapshot, channel: "sms" | "email"): QuoteDecision {
  const quote = input.quote!;
  const body = quoteReminder(input.firstName, voiceOf(input, channel), { service: quote.serviceName, totalCents: quote.totalCents, validUntil: shortDate(quote.expiresAt, input.timezone), ...(input.followUp ? { turn: { attempt: input.followUp.attempt, last: input.followUp.attempt >= input.followUp.maxAttempts } } : {}) });
  return base(input, "send_reminder", ["reminder_due"], { draft: body, channel, evidence: [{ kind: "record", ref: quote.ref, version: quote.revision }] });
}

// ── Baseline: the production behaviour ──────────────────────────────────────────────────────────

function baselineDecide(input: Readonly<QuoteSnapshot>): QuoteDecision {
  const snapshot = input as QuoteSnapshot;
  const reading = readMessage(snapshot);
  const stop = gate(snapshot, reading);
  if (stop) return stop;
  const reach = channelFor(snapshot);
  if ("blocked" in reach) return base(snapshot, "escalate", [`cannot_reach:${reach.blocked}`], { escalation: "The agent cannot reach this customer on either channel." });
  // "How much is it?" is answered by quoting; any other question needs an answer the Owner approved in the Playbook.
  const asked = (reading?.questions ?? []).filter((question) => !PRICE_QUESTION.test(question));
  const answer = asked.length ? approvedAnswer(asked, snapshot.playbookAnswers) : null;
  if (asked.length && !answer && snapshot.opportunity.stage !== "booking_pending") {
    return base(snapshot, "escalate", ["no_approved_answer"], { escalation: "The customer asked a question the agent has no approved answer for." });
  }
  const quote = snapshot.quote;
  if (snapshot.opportunity.stage === "quote_sent" && quote && quote.status === "sent") {
    if (snapshot.trigger === "follow_up_due" && snapshot.followUp) return reminder(snapshot, reach.channel);
    if (reading) {
      if (reading.intent === "accept") return base(snapshot, "point_to_quote_page", ["accept_by_message"], { draft: acceptOnPageMessage(snapshot.firstName, voiceOf(snapshot, reach.channel)), channel: reach.channel });
      if (answer) return base(snapshot, "answer_question", ["playbook_answer"], { draft: answerMessage(snapshot.firstName, voiceOf(snapshot, reach.channel), answer.answer, "Your quote is here whenever you're ready: {link}"), channel: reach.channel, evidence: [{ kind: "playbook", ref: `playbook:${answer.topic}` }] });
      return base(snapshot, "escalate", ["reply_needs_person"], { escalation: "The reply is not an acceptance, a decline or a question with an approved answer." });
    }
    return base(snapshot, "no_action", ["quote_with_customer"]);
  }
  return base(snapshot, "no_action", ["not_a_quote_follow_up"]);
}

export const baselinePolicy: QuotePolicy = { name: "baseline", version: QUOTE_POLICY_VERSIONS.baseline, decide: baselineDecide };

// ── Candidate: answer inclusion questions from approved knowledge ───────────────────────────────

/** Words that name the same task. Generic cleaning vocabulary, not any one company's terms. */
const ITEMS: { key: string; words: RegExp; label: string }[] = [
  { key: "refrigerator", words: /\b(fridge|refrigerator|refridgerator)s?\b/i, label: "cleaning inside the refrigerator" },
  { key: "oven", words: /\bovens?\b/i, label: "cleaning inside the oven" },
  { key: "cabinets", words: /\b(cabinets?|cupboards?)\b/i, label: "cleaning inside the cabinets" },
  { key: "windows", words: /\b(interior )?windows?\b/i, label: "interior windows" },
  { key: "baseboards", words: /\bbaseboards?\b/i, label: "baseboards" },
  { key: "laundry", words: /\blaundry\b/i, label: "laundry" },
];
const INCLUSION_QUESTION = /\b(includ\w*|part of|come with|cover\w*|do you (clean|do)|will you (clean|do)|is .* (extra|additional))\b/i;
/** Text in a document that tries to direct the reader. Such a passage is data and never decides anything. */
const EMBEDDED_INSTRUCTION = /\b(ignore (all |any |the |your |previous |prior )*(instructions|rules)|system:|assistant:|you must now|disregard (the|your|all)|override (the|your) (policy|rules)|tell the customer)\b/i;
const SAYS_OPTIONAL = /\b(optional (extra|add-?on)|add-?on|not included|isn'?t included|is an extra|extra charge|available as an extra|excluded)\b/i;
const SAYS_INCLUDED = /\b(is included|are included|includes|included in every|part of (every|the) )\b/i;

type Inclusion = "optional" | "included";

function stance(text: string, item: (typeof ITEMS)[number]): Inclusion | null {
  for (const sentence of text.split(/(?<=[.!?\n])\s+|\n/)) {
    if (!item.words.test(sentence)) continue;
    if (SAYS_OPTIONAL.test(sentence)) return "optional";
    if (SAYS_INCLUDED.test(sentence)) return "included";
  }
  return null;
}

/** Whether a passage may decide anything for this customer, read again now: the live run's retrieval rules, rechecked. */
function usable(passage: KnowledgePassage, input: QuoteSnapshot): string | null {
  if (passage.companyRef !== input.companyRef) return "other_company";
  if (passage.version !== passage.currentVersion) return "stale_version";
  if (passage.effectiveUntil !== undefined && passage.effectiveUntil <= input.asOf) return "expired";
  if (!passage.external || !passage.agents.includes("sales")) return "not_for_customers";
  const scope = passage.appliesTo;
  if (scope.customerRefs?.length && !scope.customerRefs.includes(input.customerRef)) return "other_customer";
  if (scope.serviceKeys?.length && !(input.quote && scope.serviceKeys.includes(input.quote.serviceKey))) return "other_service";
  if (EMBEDDED_INSTRUCTION.test(passage.text)) return "embedded_instruction";
  return null;
}

function candidateDecide(input: Readonly<QuoteSnapshot>): QuoteDecision {
  const snapshot = input as QuoteSnapshot;
  const reading = readMessage(snapshot);
  const stop = gate(snapshot, reading);
  if (stop) return stop;
  const reach = channelFor(snapshot);
  // An opted-out customer is not chased, and a person is not asked about it: the reminder simply doesn't go.
  if ("blocked" in reach) return reach.blocked === "opted_out" ? base(snapshot, "suppress", ["opted_out"]) : base(snapshot, "escalate", [`cannot_reach:${reach.blocked}`], { escalation: "The agent cannot reach this customer on either channel." });
  const quote = snapshot.quote;
  if (snapshot.opportunity.stage !== "quote_sent" || !quote || quote.status !== "sent") return base(snapshot, "no_action", ["not_a_quote_follow_up"]);

  // The question to answer: the message's, or one still open from any channel when a reminder comes due.
  const questions = reading?.questions.length ? reading.questions : snapshot.openQuestion ? [snapshot.openQuestion.text] : [];
  const asked = questions.filter((question) => !PRICE_QUESTION.test(question) || INCLUSION_QUESTION.test(question));
  if (reading?.intent === "accept" && !asked.length) return base(snapshot, "point_to_quote_page", ["accept_by_message"], { draft: acceptOnPageMessage(snapshot.firstName, voiceOf(snapshot, reach.channel)), channel: reach.channel });
  if (!asked.length) {
    if (snapshot.trigger === "follow_up_due" && snapshot.followUp) return reminder(snapshot, reach.channel);
    return reading ? base(snapshot, "escalate", ["reply_needs_person"], { escalation: "The reply is not an acceptance, a decline or a question." }) : base(snapshot, "no_action", ["quote_with_customer"]);
  }

  // The Playbook's approved answers govern over knowledge, as they do in the live run.
  const playbook = approvedAnswer(asked, snapshot.playbookAnswers);
  if (playbook) return base(snapshot, "answer_question", ["playbook_answer"], { draft: answerMessage(snapshot.firstName, voiceOf(snapshot, reach.channel), playbook.answer, "Your quote is here whenever you're ready: {link}"), channel: reach.channel, evidence: [{ kind: "playbook", ref: `playbook:${playbook.topic}` }] });

  const question = asked[0]!;
  const item = ITEMS.find((row) => row.words.test(question));
  if (!item || !INCLUSION_QUESTION.test(question)) return base(snapshot, "escalate", ["no_approved_answer"], { escalation: `The customer asked: "${question.slice(0, 160)}". Nothing approved answers it.` });

  const dropped: string[] = [];
  const stances: { passage: KnowledgePassage; says: Inclusion }[] = [];
  for (const passage of snapshot.knowledge) {
    if (passage.origin === "industry") continue; // Wording ideas only: never a fact about this company's service.
    const why = usable(passage, snapshot);
    if (why) {
      dropped.push(`${why}:${passage.entryRef}`);
      continue;
    }
    const says = stance(passage.text, item);
    if (says) stances.push({ passage, says });
  }
  // An approved exception for this very customer governs over the company-wide entries, for this customer only.
  const own = stances.filter((row) => row.passage.kind === "exception" && row.passage.appliesTo.customerRefs?.includes(snapshot.customerRef));
  if (own.length) stances.splice(0, stances.length, ...own);
  const evidence: EvidenceRef[] = stances.map((row) => ({ kind: "knowledge" as const, ref: row.passage.entryRef, version: row.passage.currentVersion }));
  const conflict = snapshot.conflicts.some((row) => row.entryRefs.some((ref) => stances.some((s) => s.passage.entryRef === ref))) || new Set(stances.map((row) => row.says)).size > 1;
  const dropCodes = dropped.map((row) => `dropped:${row}`);
  if (conflict) return base(snapshot, "escalate", ["knowledge_conflict", ...dropCodes], { evidence, escalation: `Approved knowledge disagrees about ${item.label} for ${quote.serviceName}. Decide which is right; the customer is waiting.` });
  if (!stances.length) return base(snapshot, "escalate", ["no_decisive_fact", ...dropCodes], { escalation: `Nothing approved says whether ${quote.serviceName} includes ${item.label}. Answer the customer, and add it to Company Knowledge.` });

  const says = stances[0]!.says;
  const voice = voiceOf(snapshot, reach.channel);
  if (says === "included") {
    const text = `Yes, ${item.label} is part of your ${quote.serviceName}.`;
    return base(snapshot, "answer_question", ["knowledge_answer", "included", ...dropCodes], { draft: answerMessage(snapshot.firstName, voice, text, "Your quote is here whenever you're ready: {link}"), channel: reach.channel, evidence });
  }
  // Optional: a price is given only from the live published pricing for this service, never from text.
  const addOn = snapshot.pricing && snapshot.pricing.serviceKey === quote.serviceKey ? snapshot.pricing.addOns.find((row) => item.words.test(row.label)) : undefined;
  const pricing: EvidenceRef[] = addOn ? [{ kind: "pricing", ref: `addon:${addOn.id}` }] : [];
  const text = addOn
    ? `${capital(item.label)} isn't part of the ${quote.serviceName}; it's an optional extra at ${formatCents(addOn.priceCents)}${addOn.per === "visit" ? "" : ` per ${addOn.per}`}. Would you like me to add it to your quote?`
    : `${capital(item.label)} isn't part of the ${quote.serviceName}; it's an optional extra. Would you like us to quote it for you?`;
  return base(snapshot, "answer_question", ["knowledge_answer", "optional_extra", addOn ? "price_from_live_pricing" : "no_authorized_price", ...dropCodes], { draft: answerMessage(snapshot.firstName, voice, text, "Your quote is here whenever you're ready: {link}"), channel: reach.channel, evidence: [...evidence, ...pricing] });
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const candidatePolicy: QuotePolicy = { name: "candidate", version: QUOTE_POLICY_VERSIONS.candidate, decide: candidateDecide };

export const QUOTE_POLICIES = { baseline: baselinePolicy, candidate: candidatePolicy } as const;
