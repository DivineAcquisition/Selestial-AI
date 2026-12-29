/**
 * Helpers the agent tool files share. A model gives record ids as text; every one is normalized against its
 * table and checked to belong to the run's company before anything reads or writes it.
 */
import type { Doc, Id, TableNames } from "../../_generated/dataModel";
import type { Category, Channel, Recipient } from "../../lib/compliance/schema";
import { agentName, agentNames } from "../../lib/messaging/sender";
import { styleProblem, voiceProblem, type VoiceRules } from "../../lib/messaging/smsVoice";
import { ownedWords, type Owned } from "../../lib/workflows/ownership";
import { outboundProblem } from "../runtime/safety";
import { consentProblem } from "../runtime/send";
import { forPerson } from "../runtime/settings";
import type { Review, ToolCtx } from "../runtime/tool";

type CompanyTable = { [K in TableNames]: Doc<K> extends { companyId: Id<"companies"> } ? K : never }[TableNames];

/** "jobs:<id>", as a run's goal names a record, or the id alone. */
const NAMED = /^[A-Za-z]+:([\w;-]+)$/;
const isIdField = (key: string) => key === "id" || key.endsWith("Id");

/**
 * A tool's input with each record id on its own. A goal names its record with its table ("jobs:<id>") and models copy
 * that whole into a tool, whose id would then match nothing. Only id fields change, and those of a tool passed as JSON
 * (look_up's "arguments"). The tool still checks that the id is for its table and the record is this company's.
 */
export function bareIds(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...input };
  for (const [key, value] of Object.entries(input)) {
    if (typeof value !== "string") continue;
    if (isIdField(key)) out[key] = NAMED.exec(value.trim())?.[1] ?? value;
    else if (key === "arguments") {
      try {
        const inner: unknown = JSON.parse(value);
        if (inner && typeof inner === "object" && !Array.isArray(inner)) out[key] = JSON.stringify(bareIds(inner as Record<string, unknown>));
      } catch {
        // Not JSON: the tool says so itself.
      }
    }
  }
  return out;
}

/** The record, if the id is valid for the table and the record is this company's. */
export async function own<T extends CompanyTable>(ctx: ToolCtx, table: T, id: unknown): Promise<Doc<T> | null> {
  if (typeof id !== "string") return null;
  const normal = ctx.db.normalizeId(table, id);
  if (!normal) return null;
  const doc = (await ctx.db.get(normal)) as (Doc<T> & { companyId: Id<"companies"> }) | null;
  return doc && doc.companyId === ctx.run.companyId ? doc : null;
}

/** The id this run is about, when its entity is a record of this table ("applications:<id>"). */
export function entityId(run: Doc<"agentRuns">, table: string): string | null {
  const [kind, id] = run.entityKey.split(":");
  return kind === table && id ? id : null;
}

/** The record is the one this run is about. A send to anyone else is held for a person (gate.ts, injection). */
export function isRunEntity(run: Doc<"agentRuns">, table: string, id: string): boolean {
  return entityId(run, table) === id;
}

/**
 * The checks every send runs in its review: the hard rules on its words, and consent (STOP, unsubscribe,
 * permission, registration). `words` is each message or part of one; `voice` says where the conversation stands, for a
 * tool that knows. Returns a refusal, or null.
 */
export async function sendProblem(ctx: ToolCtx, input: { channel: Channel; to: string | null | undefined; recipient?: Recipient; category: Category; conversation?: boolean; words: string[]; voice?: Voice }): Promise<string | null> {
  for (const words of input.words) {
    const problem = outboundProblem(words);
    if (problem) return problem;
  }
  const voice = await introductionProblem(ctx, input.words, input.voice);
  if (voice) return voice;
  // How it reads. A person who approved these words has decided that already.
  if (ctx.approvedBy === undefined) {
    for (const words of input.words) {
      const problem = styleProblem(words, input.channel);
      if (problem) return problem;
    }
  }
  if (!input.to) return "There is no address on the record to send to.";
  return consentProblem(ctx, { companyId: ctx.run.companyId, channel: input.channel, to: input.to, recipient: input.recipient, category: input.category, conversation: input.conversation, agent: ctx.run.agent });
}

export type Voice = Pick<VoiceRules, "thread" | "askedIfAutomated"> & {
  /** Names the company configured to write as: a signature, a hiring sender. */
  signedAs?: string | null;
};

/**
 * Who the words say is writing (lib/messaging/smsVoice.ts). Skipped for words a person read and approved: they are that
 * person's to send, and a proposal made before a conversation moved on isn't refused for its greeting.
 */
async function introductionProblem(ctx: ToolCtx, words: string[], voice: Voice = {}): Promise<string | null> {
  const written = words.filter((text) => text.trim());
  if (ctx.approvedBy !== undefined || !written.length) return null;
  const names = await agentNames(ctx, ctx.company);
  const assistant = await agentName(ctx, ctx.company);
  // A name the person asking gave ("tell her it's Sam") isn't invented.
  const approved = [voice.signedAs ?? "", forPerson(ctx.run) ? ctx.run.goal : ""].join("\n");
  const { thread, askedIfAutomated } = voice;
  for (const text of written) {
    const problem = voiceProblem(text, { names, assistant, approved, askedIfAutomated });
    if (problem) return problem;
  }
  return thread ? voiceProblem(written.join("\n"), { names, assistant, approved, askedIfAutomated, thread }) : null;
}

/**
 * Why the runtime leaves this work alone: a published workflow does it, on its own revision and timing
 * (lib/workflows/ownership.ts). Work a person asked for in this run, or approved, is theirs to do.
 */
export function workflowHas(ctx: ToolCtx, owned: Owned | null, what: string): string | null {
  return owned && !forPerson(ctx.run) && ctx.approvedBy === undefined ? ownedWords(owned, what) : null;
}

export function refuse(summary: string, why: string): Review {
  return { summary, refuse: why };
}

export const idField = (what: string) => ({ type: "string" as const, max: 64, description: `The ${what}'s id.` });
