/**
 * What an agent runtime tool is. A tool declares, before anything runs:
 *  - its agent (its lane: a run of one agent is never given another agent's tools);
 *  - its input, as one Field that is both the JSON Schema the model sees and the check every input passes;
 *  - its risk tier: read, internal_write, external_send or money;
 *  - the catalog action (convex/lib/permissionCatalog.ts) whose level decides it. Every external_send and money
 *    tool has one, and a test holds that it exists and is marked for outsiders or money as the tier says;
 *  - the integration it needs, if any.
 *
 * `review` reads the records again and checks what the model chose (a price, a time, a recipient). It can refuse,
 * or hold the call for a person's approval whatever the level ("the price does not match your pricing rules").
 * `execute` carries it out through the same business functions the rest of Selestial uses, inside the same
 * transaction as the gate, with an idempotency key, so it happens at most once.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { Field } from "../../lib/chat/fields";
import type { IntegrationId } from "../../lib/integrations";
import type { Agent } from "../../lib/statuses";
import type { Risk } from "./schema";

export type ToolCtx = MutationCtx & {
  company: Doc<"companies">;
  run: Doc<"agentRuns">;
  /** Names this one use. The same key is never carried out twice. */
  idempotencyKey: string;
  now: number;
  /** Set only while carrying out an approved proposal: the person who approved it, who is then the one acting. */
  approvedBy?: Id<"members">;
};

export type Review = {
  /** What will happen, in words the owner reads on the approval card and in the activity feed. */
  summary: string;
  /** Never allowed, whatever the level. */
  refuse?: string;
  /** Needs a person's approval this time, whatever the level, and why. */
  propose?: string;
  /** Who the send reaches (an email address or phone number), for the injection rule and the activity feed. */
  recipient?: string;
  /** The recipient is the record's own contact (the applicant, the client, the cleaner), read from the record. */
  recipientOnRecord?: boolean;
  /** Money this call moves, for the per-action and per-day limits. */
  amountCents?: number;
  /** A time-sensitive approval (a call-out replacement): the owner is notified at once. */
  urgent?: boolean;
  /** Only the Owner may decide the approval this call waits on (a price the rules did not produce). Money always is. */
  ownerOnly?: boolean;
  /** Everything the person approves, word for word (an email as it will go), up to WHOLE_CHARS. Shown under the summary, never cut. */
  whole?: string;
  /**
   * What the preview a person approves is bound to: a Company Chat preview's bindsTo, or what the summary says and the
   * words rest on (the visit's time and pay, the quote's price, the conversation as it stood). Kept with the proposal;
   * when the approval is carried out the review runs again, and if this changed, nothing is done.
   */
  bindsTo?: string;
  /**
   * The input as it is approved, when the model named records by a filter ("every one older than 30 days"): the same
   * call naming exactly the records the summary counts, so a record that arrives later is never part of the approval.
   */
  frozen?: Record<string, unknown>;
  /**
   * `propose` is set only because nobody asked for this in chat (use_app_action), so an Owner's standing grant for this
   * exact Selestial action may cover it (lib/controls/grants.ts). Never set for any other reason to ask.
   */
  grantable?: true;
};

/**
 * What a tool shows the person in agent chat beside its result: records as cards, a few numbers, a small chart,
 * or pictures. For the screen only; the model reads `result`. Pictures in `images` are also shown to the model.
 */
export type Display =
  | { kind: "records"; title?: string; items: { title: string; subtitle?: string; badge?: string; href?: string }[] }
  | { kind: "stats"; title?: string; items: { label: string; value: string }[] }
  | {
      kind: "chart";
      title: string;
      unit?: string;
      points: { label: string; value: number }[];
      /** The dates the numbers cover, and where they come from, in words. */
      period?: string;
      source?: string;
      /** The same figures as a table, with the totals the tool worked out. Without it, the points are the table. */
      breakdown?: { columns: string[]; rows: string[][]; total?: string[] };
      /** What is not known, said instead of drawn as zero. */
      missing?: string[];
    }
  | { kind: "images"; title?: string; storageIds: Id<"_storage">[] }
  /** A configuration plan (lib/plans): the card opens the plan panel, where the person reviews and approves it. */
  | { kind: "plan"; planId: Id<"configurationPlans"> }
  /** Shared work with other agents (agents/collab): the card reads it live, for whoever may see it. */
  | { kind: "collab"; conversationId: Id<"agentConversations"> };

/** The longest preview kept whole on an approval. A longer one is refused before it is asked, never cut. */
export const WHOLE_CHARS = 6000;
/** How an approval that carries its whole preview begins. */
const WHOLE_LEAD = "Exactly this, once:\n\n";
/** What an approval's `authorizes` says for a review, and the whole preview read back from it. */
export const authorizesFor = (review: Pick<Review, "summary" | "whole">, lead = "Exactly this, once: "): string => (review.whole ? `${WHOLE_LEAD}${review.whole}` : `${lead}${review.summary}`.slice(0, 2000));
export const wholeOf = (authorizes: string | undefined): string | null => (authorizes?.startsWith(WHOLE_LEAD) ? authorizes.slice(WHOLE_LEAD.length) : null);

/** The most pictures one tool result shows the model. */
export const MAX_TOOL_IMAGES = 10;

export type Executed =
  | {
      ok: true;
      summary: string;
      result?: unknown;
      display?: Display[];
      /** Pictures the model looks at with the result (a visit's photos). The company's own files only. */
      images?: Id<"_storage">[];
    }
  | { ok: false; why: string };

export type AgentTool = {
  name: string;
  /** "any": a shared tool (memory) every agent may use, always internal. */
  agent: Agent | "any";
  description: string;
  input: Field & { type: "object" };
  risk: Risk;
  /** The catalog action. Required for external_send and money; optional for internal writes; never for reads. */
  action?: string;
  /**
   * For a tool that hands work to a service which decides each action itself (Marketing's step queue, which calls
   * authorityFor and asks for approval on its own): every catalog action it can carry out. The tool refuses an action
   * outside the run's allowedActions (`allowedByRun`); the gate's own level check doesn't apply, so `action` is unset.
   */
  actions?: readonly string[];
  integration?: IntegrationId;
  /** Offered, and usable, only while agents may work together for the company (agents/collab/settings.ts). */
  together?: true;
  /** Hidden from the model unless this returns true (an integration not connected, a feature off). */
  available?: (ctx: MutationCtx, company: Doc<"companies">) => Promise<boolean>;
  review?: (ctx: ToolCtx, input: Record<string, unknown>) => Promise<Review>;
  execute: (ctx: ToolCtx, input: Record<string, unknown>) => Promise<Executed>;
};

/** Whether a run started under a contract (an objective step, a handoff) may take this catalog action. */
export function allowedByRun(run: Pick<Doc<"agentRuns">, "allowedActions">, action: string): boolean {
  return !run.allowedActions || run.allowedActions.includes(action);
}

export function defineTool(tool: AgentTool): AgentTool {
  if (tool.actions?.length && tool.action) throw new Error(`Tool ${tool.name} names one action or several, not both.`);
  if (tool.actions?.length && tool.risk !== "internal_write") throw new Error(`Tool ${tool.name} hands work to a service and must be an internal write.`);
  if ((tool.risk === "external_send" || tool.risk === "money") && !tool.action) throw new Error(`Tool ${tool.name} sends or moves money and must name its catalog action.`);
  if (tool.risk === "read" && tool.action) throw new Error(`Tool ${tool.name} only reads and must not name an action.`);
  if (tool.agent === "any" && tool.risk !== "read" && tool.risk !== "internal_write") throw new Error(`Shared tool ${tool.name} must be internal.`);
  return tool;
}
