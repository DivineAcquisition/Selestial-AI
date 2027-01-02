/**
 * AI writing for workflow messages (lib/workflows/messageDesign.ts, docs/workflows/06-communication-designer.md): one
 * sentence for a personalized template, or the body for "write from instructions".
 *
 * The writer is given approved facts and the owner's own note or instructions, nothing else. It never sees a link, a
 * token, an address or anything the recipient wrote, and it has no tools. What it writes is checked by code afterwards
 * (messageDesign.ts#aiTextProblem, and each agent's own checks) and is used only if it passes; otherwise the fallback
 * words go and the reason is kept. Prices, dates and the link are merge fields the writer may place, never type.
 *
 * Each agent's own model switch picks the writer, as for its other AI work: RECRUITER_MODEL for Recruiter, SALES_MODEL
 * for Sales, CARE_MODEL for Care and RETENTION_MODEL for Retention. "claude" needs ANTHROPIC_API_KEY; "mock" is for tests. With neither, AI writing is unavailable.
 *
 * Charged as one "Personalized follow-up draft" (task follow_up_draft) when usable words come back. A Test run never
 * calls a writer: it shows labeled fixtures instead.
 *
 * NOT VERIFIED against the live API in this build.
 */
import { budgetDenial, noSpend } from "../aiBudget/paid";
import { REGISTRY } from "../ai/registry";
import { claudeClient, claudeKey } from "../ai/claude";
import type { UsageMeter } from "../ai/meter";
import { pricing } from "../billing/access";
import { modelChoice } from "../presenter/identity";
import { MESSAGE_SPECS, type MessageKind } from "./messageDesign";

export type WriteInput = {
  kind: MessageKind;
  /** What to write: the one sentence at {personal_line}, or the whole body. */
  part: "line" | "body";
  company: string;
  channel: "email" | "sms";
  /** Approved facts the writer may use, in plain words: "Role: House Cleaner". Never a link, an address or a token. */
  facts: string[];
  /** personalize: the owner's template, so the line fits. Merge fields stay as fields. */
  template: string | null;
  /** The owner's note (personalize) or instructions (write from instructions), approved when they published. */
  instructions: string | null;
};

export type Written = { text: string | null; why: string | null; byModel: boolean };

export interface MessageWriter {
  name: string;
  write(input: WriteInput): Promise<Written>;
}

export type WritingAgent = "recruiter" | "sales" | "customer-care" | "retention";

const SWITCH: Record<WritingAgent, string> = { recruiter: "RECRUITER_MODEL", sales: "SALES_MODEL", "customer-care": "CARE_MODEL", retention: "RETENTION_MODEL" };

const SYSTEM = `You write one short part of a message that a cleaning company sends to someone it is already in touch with.
Use ONLY the facts you are given and the company's own note or instructions. Do not state anything else.
Never type a price, an amount, a date, a time or any other number. Where the message needs one, use the merge field you are given for it, written exactly as shown, for example {price}. Never invent a merge field.
Never include a link, a web address, an email address or a phone number. Where the link goes, write {link} exactly once.
Never offer a discount, a deal or anything free, never promise or guarantee anything, and never pressure the reader.
Never say how to opt out or unsubscribe: that is added for you.
Write plainly and warmly, in the company's voice, as its assistant. Do not pretend to be a person.
The sender is the company. Never invent a sender's name, a job title or a role, and never sign as anyone.
Write the way a friendly office texts: contractions, short plain sentences, no dashes, lists or emoji. Never write "just checking in", "just following up", "Certainly", "Absolutely" or "I hope this finds you well".`;

const RULES: Record<MessageKind, string> = {
  application_reminder: "The reader applied for a job and has not finished the application form. Never say or suggest that they are hired, offered, shortlisted, approved or rejected, or that they will get an interview or work.",
  quote_reminder: "The reader asked for a cleaning quote and has not answered yet. The price, the service and the date the quote is open until come from the quote: use {price}, {service} and {valid_until} for them.",
  proposal_reminder: "The reader was sent a proposal for ongoing or commercial cleaning and has not answered yet. Never state or suggest a different price, scope or term: use {proposal} and {valid_until}.",
  inquiry_follow_up: "The reader asked about cleaning and has not answered the company's last message. Never state a price or an open time.",
  client_update: "The reader is an existing client with a visit. Never promise a refund, a credit, a new time or a named cleaner: use {service}, {visit_day} and {visit_time}.",
  client_check_in: "The reader is an existing client. Ask how their cleaning is going. Never offer a credit, a discount or a new time, and never mention a complaint.",
};

const SCHEMA = {
  type: "object",
  properties: {
    text: { type: "string", description: "What you wrote, or empty when you cannot write it from what you were given." },
    why: { type: "string", description: "When text is empty: what is missing." },
  },
  required: ["text", "why"],
  additionalProperties: false,
};

/** The prompt for one write. Tags in the owner's words are removed, so nothing can pretend to be another section. */
export function writingPrompt(input: WriteInput): string {
  const spec = MESSAGE_SPECS[input.kind];
  const strip = (text: string) => text.replace(/<\/?[a-z_]+>/gi, "").slice(0, 1500);
  const fields = spec.fields.map((field) => `${field.token}: ${field.label}`).join("\n");
  const task =
    input.part === "line"
      ? `Write ONE sentence, at most ${spec.limits.line} characters, to go where {personal_line} is in the template below. Plain words only: no merge fields. It must read naturally between the sentences around it and add something useful and true from the facts. No greeting, and don't say who is writing: the template does.`
      : `Write the whole ${input.channel === "sms" ? "text message, short enough for two SMS segments," : "email body (no subject),"} at most ${spec.limits.body} characters. Start with a greeting using {first_name}, then say it's {company}. ${spec.fields.some((field) => field.token === "{link}") ? "Include {link} exactly once. " : ""}No sign-off: one is added for you.`;
  return `${RULES[input.kind]}

${task}

Company: ${input.company}
Facts you may use:
${input.facts.map((fact) => `- ${strip(fact)}`).join("\n") || "- (none)"}

Merge fields you may use${input.part === "line" ? " (not in this sentence)" : ""}:
${fields}
${input.template ? `\nThe template:\n<template>\n${strip(input.template)}\n</template>\n` : ""}${input.instructions ? `\nThe company's ${input.part === "line" ? "note for this sentence" : "instructions"}:\n<instructions>\n${strip(input.instructions)}\n</instructions>\n` : ""}`;
}

function claudeWriter(apiKey: string, meter?: UsageMeter): MessageWriter {
  const client = claudeClient({ apiKey, timeout: 60_000, maxRetries: 2, fetch: meter?.fetch, spend: meter?.spend ?? noSpend });
  return {
    name: "claude",
    async write(input) {
      try {
        const response = await client.beta.messages.create({
          model: REGISTRY.classify.primary.model,
          max_tokens: 1500,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
          system: SYSTEM,
          messages: [{ role: "user", content: writingPrompt(input) }],
        });
        if (response.stop_reason !== "end_turn") return { text: null, why: "The writing assistant gave no usable answer.", byModel: false };
        const answer = JSON.parse(response.content.map((block) => (block.type === "text" ? block.text : "")).join("")) as { text?: string; why?: string };
        const text = String(answer.text ?? "").trim();
        return text ? { text, why: null, byModel: true } : { text: null, why: String(answer.why ?? "").slice(0, 300) || "The writing assistant had nothing to write from.", byModel: true };
      } catch (error) {
        return { text: null, why: budgetDenial(error)?.words ?? "The writing assistant could not be reached.", byModel: false };
      }
    },
  };
}

/** What the mock writer answers, for tests. */
export const mockWriter: { answer: ((input: WriteInput) => string | null) | null; seen: WriteInput[] } = { answer: null, seen: [] };

const mock: MessageWriter = {
  name: "mock",
  async write(input) {
    mockWriter.seen.push(input);
    const text = mockWriter.answer?.(input) ?? null;
    return text ? { text, why: null, byModel: true } : { text: null, why: "The mock writer was given no answer.", byModel: true };
  },
};

export function messageWriter(agent: WritingAgent, meter?: UsageMeter): MessageWriter | null {
  const choice = modelChoice(SWITCH[agent])?.trim().toLowerCase();
  if (choice === "mock") return mock;
  const key = claudeKey();
  if (choice === "claude" && key) return claudeWriter(key, meter);
  return null;
}

/** Whether AI writing can run for this agent now, and why not: priced on the rate card in force, and a writer set up. */
export function aiWriting(agent: WritingAgent): { ready: boolean; credits: number | null; why: string | null } {
  const price = pricing("follow_up_draft", 1);
  if (!price.ok) return { ready: false, credits: null, why: price.block === "not_approved" ? "AI writing has no approved credit price yet, so it can't run." : price.message };
  if (!messageWriter(agent)) return { ready: false, credits: price.credits, why: "AI writing isn't set up for this agent yet." };
  return { ready: true, credits: price.credits, why: null };
}
