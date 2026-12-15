/**
 * What chat needs to read and edit a workflow (docs/workflows/07-chat-authoring.md): its records and checks (the
 * same definition the screen saves through), its contract, its settings in words, the scoped edit a request may
 * make, and the notes and Test run the screen shows. Each workflow module builds its own entry from the functions
 * its screen already uses (workflows.ts, workflowsSales.ts, workflowsRecruiter.ts), so a draft prepared in chat is
 * checked, saved, tested and reviewed exactly like one made on the screen.
 *
 * Agents run the whole builder for people (docs/workflows/08-running-work.md): drafting, testing, publishing,
 * pausing, resuming and deleting. Publishing, resuming and deleting go through the same functions as the screen and
 * need the Owner's approval of the exact change, bound to the draft version or revision they act on.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Area } from "../areas";
import type { MemberAccess } from "../builders";
import type { Field } from "../chat/fields";
import { userError } from "../errors";
import { messageDesignValidator, type MessageDesign } from "./messageDesign";
import type { WorkflowContract } from "./catalog";
import type { WorkflowDef } from "./store";

/** One case of a Test run, as chat reports it. */
export type TestedCase = { title: string; passed: boolean; outcome: string; broken: string[] };

export type WorkflowAuthoring<S> = {
  def: WorkflowDef<S>;
  contract: WorkflowContract;
  /** The short name chat and the tools use: callout_cover, quote_follow_up, application_reminders. */
  name: string;
  /** The agent's name as people read it. */
  agentName: string;
  /** The Workflows section, where the draft is reviewed, tested and published. */
  href: string;
  /** The access area the screen needs (Recruiter's is recruiting). */
  area?: Area;
  /** Needs a full plan, as the screen does (not the Recruiter-only plan). */
  fullPlan: boolean;
  /** Each setting in words, in the order the screen shows them. */
  words: (settings: S) => { label: string; value: string }[];
  /** The settings a chat request may change, each optional: only those named change. */
  edit: Record<string, Field>;
  /** The draft after the request: the named settings changed, every other setting kept. Throws the words a person reads. */
  apply: (current: S, input: Record<string, unknown>) => S;
  /** What the owner should know before publishing (the screen's "Good to know"), read from the company now. */
  notes: (ctx: QueryCtx | MutationCtx, company: Doc<"companies">, settings: S) => Promise<string[]>;
  /** The free Test run on these settings, kept like the screen's (sends, charges and changes nothing else). */
  test: (ctx: MutationCtx & MemberAccess, settings: S, draft: Doc<"workflowDrafts"> | null) => Promise<{ passed: boolean; cases: TestedCase[] }>;
  /** The screen's Publish: the reviewed draft version, a passing Test run of exactly it, Workflows switched on. */
  publish: (ctx: MutationCtx & MemberAccess, draftVersion: number, note?: string) => Promise<{ revision: number }>;
  /** The company field the published rule is stored in, removed when the workflow is deleted. */
  rule: "coverRule" | "quoteRule" | "applicationReminderRule" | "complaintRule" | "returnOfferRule";
};

/** A Test run's cases in the words chat reports, from any workflow's runs. */
export function testedCases(runs: readonly { title: string; passed: boolean; outcome: { words: string }; broken: string[] }[]): TestedCase[] {
  return runs.map((run) => ({ title: run.title, passed: run.passed, outcome: run.outcome.words, broken: run.broken }));
}

/** The wording a request may set, as the model sees it. The same checks as the editor run on save. */
export const MESSAGE_EDIT: Field = {
  type: "object",
  optional: true,
  description:
    "The reminder's wording. mode standard: the agent's own words (nothing else needed). exact: the person's subject and body, word for word. personalize: the person's subject and body with {personal_line} where AI adds one checked sentence, and instructions for that sentence. instructions: the person's subject and instructions; AI writes the body. Only use words the person gave. Merge fields go in braces, for example {first_name} and {link}; prices, dates and links are always merge fields, never typed.",
  properties: {
    mode: { type: "string", enum: ["standard", "exact", "personalize", "instructions"] },
    subject: { type: "string", optional: true, max: 200 },
    body: { type: "string", optional: true, max: 1200 },
    instructions: { type: "string", optional: true, max: 600 },
  },
};

/** The wording a request asked for, or the current one when it named none. */
export function editedMessage(current: MessageDesign | undefined, input: Record<string, unknown>): MessageDesign | undefined {
  if (input.message === undefined) return current;
  const raw = input.message as Record<string, unknown>;
  const design = { mode: raw.mode, ...(raw.subject !== undefined ? { subject: raw.subject } : {}), ...(raw.body !== undefined ? { body: raw.body } : {}), ...(raw.instructions !== undefined ? { instructions: raw.instructions } : {}) };
  // The same shape the screen sends; anything else is refused before the workflow's own checks.
  if (!["standard", "exact", "personalize", "instructions"].includes(String(design.mode))) throw userError("The wording's mode must be standard, exact, personalize or instructions.");
  return design as typeof messageDesignValidator.type;
}
