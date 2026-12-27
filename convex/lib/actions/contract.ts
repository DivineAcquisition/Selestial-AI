/**
 * Shared application actions (docs/chat/configuration-actions.md). One action is one validated business operation
 * that the workspace's own controls, Company Chat and an agent's runtime all reach through an adapter for their
 * context, so the same request is checked, carried out and recorded the same way wherever it was asked.
 *
 * An action declares, before anything runs:
 *   - a stable id and the domain that owns it;
 *   - its input, as one Field that is both the JSON Schema a model sees and the check every input passes;
 *   - the least role, the plan entitlement and the access area it needs;
 *   - which agents may start it from their own conversations (their lane), and whether Company Chat may;
 *   - the connections it needs (none, for setup: Gmail and texting are never needed to prepare or publish);
 *   - its risk (read, draft, live, external_send, money) and its approval (none, or the exact preview);
 *   - the revision of the records it changes, so a late request never overwrites newer work;
 *   - its preview, its execution, how a repeat is recognized, how the result is verified against what was saved,
 *     and how it is undone where that is supported.
 *
 * Nothing here is a generic database write or a way to call an internal function by name: each action is a named
 * business operation, and the adapters can only offer what this registry lists.
 *
 * Identity: every execution carries the member who asked (or approved) and their role, read again at that moment.
 * A run with no person behind it (an agent working on its own) never gets one invented for it: actions that change
 * setup are refused there.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { memberMayUse, outsideAreaWords, type Area } from "../areas";
import { agentVerdict, verifiedPlan } from "../billing/access";
import { isFullPlan } from "../billing/catalog";
import { RECRUITER_ONLY_WORDS, type MemberAccess } from "../builders";
import { check, InputError, type Field } from "../chat/fields";
import type { IntegrationId } from "../integrations";
import type { Role } from "../roles";
import type { Agent } from "../statuses";
import { mayWorkflow, POWER_WORDS, type WorkflowPower } from "../workflows/powers";

export type Domain = "recruiter" | "services" | "booking" | "agreements" | "communications" | "dispatch" | "knowledge" | "workflows";

/** Where a request came from. The adapter sets it; an action never takes it from a model's input. */
export type Origin =
  | { kind: "controls" }
  | { kind: "company_chat"; conversationId: Id<"conversations">; chatRunId: Id<"chatRuns"> }
  /** A person's message in an agent's own chat, or Selestial AI handing that person's task to the agent. */
  | { kind: "agent_chat"; agent: Agent; agentRunId: Id<"agentRuns"> }
  /** An agent working on its own (an event, a schedule). There is no person to act for. */
  | { kind: "background"; agent: Agent; agentRunId: Id<"agentRuns"> }
  /**
   * One approved step of a configuration plan (lib/plans), carried out by the plan's executor for the person who
   * approved it. `agent` is set when the plan was prepared in that agent's chat, so its lane still applies.
   */
  | { kind: "plan"; planId: Id<"configurationPlans">; agent?: Agent };

export type ActionCtx = MutationCtx & {
  company: Doc<"companies">;
  /** The person this is done for: who asked, or for an approved step, who approved it. Never invented. */
  member: Doc<"members">;
  role: Role;
  origin: Origin;
};

/**
 * read: changes nothing. draft: changes only clearly marked drafts and preferences nobody outside sees yet.
 * live: changes what applicants, customers or cleaners see or what runs on its own. external_send / money: reaches
 * someone outside or moves money (none of the configuration actions do; they stay with their own agents' tools).
 */
export type ActionRisk = "read" | "draft" | "live" | "external_send" | "money";

export type ActionPreview = {
  summary: string;
  lines: string[];
  /** What it changes, in plain words, for the review package. */
  effects: Effects;
  /** The state the preview was made from. An approval applies only while this is unchanged. */
  bindsTo: string;
};

/** What a reviewer needs to know before approving (docs/chat/configuration-actions.md, "Review"). */
export type Effects = {
  becomesPublic: boolean;
  sendsMessages: boolean;
  spendsMoney: boolean;
  /** Records or workflows the change touches beyond itself. */
  affects: string[];
  /** What cannot be undone by Selestial, in words; empty when everything can. */
  irreversible: string[];
};

export type Described = { summary: string; lines: string[]; effects: Effects };

export type ActionResult =
  | { ok: true; summary: string; data: Record<string, unknown>; link?: { href: string; label: string }; verified?: { ok: boolean; detail: string } }
  | { ok: false; why: string; conflict?: boolean; data?: Record<string, unknown> };

export type AppAction = {
  id: string;
  /** The tool name both chats show the model. The same in Company Chat and in an agent's chat. */
  tool: string;
  domain: Domain;
  /** What a person sees while it runs, for example "Saving the role draft". */
  label: string;
  description: string;
  input: Extract<Field, { type: "object" }>;
  minimumRole: Role;
  /** A higher least role for some inputs (an Owner-only agreement type). Never lower than minimumRole. */
  minimumRoleFor?: (input: Record<string, unknown>) => Role;
  /** Workflows: who may do this is the Owner's choice (lib/workflows/powers.ts), and it decides instead of the role. */
  power?: WorkflowPower;
  /** The plan entitlement, read with the same verdict the agent's own screens use. Null: any plan. */
  entitlement: Agent | null;
  area?: Area;
  /** The agents that may start this from their own chat. The runtime adapter offers it only to them. */
  agents: readonly Agent[];
  /** Whether Company Chat offers it. */
  companyChat: boolean;
  connections: readonly IntegrationId[];
  risk: ActionRisk;
  approval: "none" | "exact_preview";
  /** The permission catalog action whose level the runtime gate reads (lib/permissionCatalog.ts). Required when an agent may run it and it changes something. */
  catalogAction?: string;
  /** For an action many agents may run: each one's own catalog action. It decides instead of `catalogAction`. */
  catalogActionFor?: (agent: Agent) => string;
  /**
   * Some inputs of this draft action also take effect at once (building a workflow and publishing it in one request,
   * the Owner's direction of December 22, 2026: no second approval when the person asked for it). Such an input needs
   * a person's own request, so an agent working on its own and a plan never give one; the action checks the rest.
   */
  takesEffect?: (input: Record<string, unknown>) => boolean;
  /** False: never a step of a configuration plan. */
  inPlans?: false;
  /** How a repeat is recognized: by the request (the same message or run asking again) and the input. */
  idempotency: "request_and_input";
  /** What undoing it means, in words: an undo the workspace offers, publishing the previous version, or nothing. */
  reversal: string;
  /** The revision of the records this changes, now: a number or a hash of what identifies their state. Null when there is nothing yet. */
  revision?: (ctx: ActionCtx, input: Record<string, unknown>) => Promise<number | string | null>;
  /**
   * Which record the revision is of, when the domain has many (one service, one booking form). A plan keeps one
   * expected revision per domain and record. Without it the whole domain shares one (Recruiter's one workspace).
   */
  scope?: (input: Record<string, unknown>) => string;
  /** Needs a full plan (not the Recruiter-only plan), as the workspace's own controls do. */
  fullPlan?: boolean;
  preview?: (ctx: ActionCtx, input: Record<string, unknown>) => Promise<{ ok: true; preview: ActionPreview } | { ok: false; why: string }>;
  /**
   * For a configuration plan's review: what this draft change will do, before and after, read from the records now.
   * Live actions use `preview` instead. Without it the review lists the input in words.
   */
  describe?: (ctx: ActionCtx, input: Record<string, unknown>) => Promise<Described>;
  execute: (ctx: ActionCtx, input: Record<string, unknown>) => Promise<ActionResult>;
  /** Reads what was saved and says whether it is what the action reported. */
  verify?: (ctx: ActionCtx, input: Record<string, unknown>, result: Extract<ActionResult, { ok: true }>) => Promise<{ ok: boolean; detail: string }>;
};

export function defineAction(action: AppAction): AppAction {
  if (action.risk !== "read" && action.agents.length > 0 && !action.catalogAction && !action.catalogActionFor) throw new Error(`Action ${action.id} changes something an agent may ask for and must name its catalog action.`);
  if (action.takesEffect && action.risk !== "draft") throw new Error(`Action ${action.id}: only a draft action may name inputs that also take effect.`);
  if (action.risk === "read" && (action.catalogAction || action.catalogActionFor)) throw new Error(`Action ${action.id} only reads and must not name a catalog action.`);
  if (action.risk === "live" && action.approval !== "exact_preview") throw new Error(`Action ${action.id} changes live behavior and must be approved from its exact preview.`);
  if (action.approval === "exact_preview" && !action.preview) throw new Error(`Action ${action.id} needs approval and must have a preview.`);
  if (action.risk === "external_send" || action.risk === "money") throw new Error(`Action ${action.id}: sends and money stay with their own agents' tools, not configuration actions.`);
  return action;
}

/** A Supervisor is no more than Office here, and is refused before any of this by the company builders. */
const ROLE_RANK: Record<Role, number> = { supervisor: 0, office: 0, manager: 1, owner: 2 };

const ONLY_WORDS: Record<Role, string> = { owner: "Only the Owner can do this.", manager: "Only Owners and Managers can do this.", office: "", supervisor: "" };

/** The least role this action needs for this input. */
export function leastRole(action: AppAction, input?: Record<string, unknown>): Role {
  const forInput = input && action.minimumRoleFor ? action.minimumRoleFor(input) : action.minimumRole;
  return ROLE_RANK[forInput] > ROLE_RANK[action.minimumRole] ? forInput : action.minimumRole;
}

export function roleAtLeast(role: Role, least: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[least];
}

/**
 * Selestial's switch for an incident: with SELESTIAL_CHAT_CONFIGURATION=paused on the deployment, nothing that changes
 * setup runs from Company Chat, an agent's chat or a plan; reads still answer and the workspace's own screens still
 * work. Approved plan steps wait and carry on when it is lifted.
 */
export function configurationPaused(): boolean {
  return process.env.SELESTIAL_CHAT_CONFIGURATION === "paused";
}

export const PAUSED_WORDS = "Changing setup from chat is paused by Selestial for now, so nothing was changed. The workspace's own screens still work.";

/**
 * Whether this member, in this company, from this origin, may carry out this action now. Asked again at every
 * execution, including after an approval, so a role, plan or access change in between is honored.
 */
export function authorize(ctx: Pick<ActionCtx, "company" | "member" | "role" | "origin">, action: AppAction, input?: Record<string, unknown>, options: { ignoreRole?: boolean } = {}): string | null {
  if (ctx.member.companyId !== ctx.company._id) return "That person isn't part of this company.";
  if (ctx.member.status !== "active") return "That person's access has ended.";
  if (ctx.origin.kind !== "controls" && action.risk !== "read" && configurationPaused()) return PAUSED_WORDS;
  // An agent working on its own (the Owner's direction of December 10, 2026) may prepare what a Manager could draft,
  // and nothing that takes effect: publishing, live settings and the Owner's own choices wait for a person.
  if (ctx.origin.kind === "background" && action.risk !== "read" && !(action.risk === "draft" && !roleAtLeast(leastRole(action, input), "owner"))) return "This changes setup, so it needs a person's request. Agents don't change setup on their own.";
  if (input && action.takesEffect?.(input) && (ctx.origin.kind === "background" || ctx.origin.kind === "plan")) return "This would take effect at once, so it needs a person's own request in chat.";
  // A person's request in an agent's chat is not tied to that agent's lane (the Owner's direction of December 11, 2026:
  // no static workflow limits): any agent does any action for the person who asked, as that person, with their role.
  // An agent on its own, or a plan step, keeps to the actions that name it.
  const agent = ctx.origin.kind === "background" || ctx.origin.kind === "plan" ? ctx.origin.agent : undefined;
  if (agent && !action.agents.includes(agent)) return "That isn't part of this agent's work.";
  if ((ctx.origin.kind === "company_chat" || (ctx.origin.kind === "plan" && !agent)) && !action.companyChat) return "Company Chat doesn't do this.";
  const least = leastRole(action, input);
  if (!options.ignoreRole && action.power) {
    if (!mayWorkflow(ctx.member, ctx.role, action.power)) return POWER_WORDS[action.power].refused;
  } else if (!options.ignoreRole && ROLE_RANK[ctx.role] < ROLE_RANK[least]) return ONLY_WORDS[least];
  if (action.area && !memberMayUse(ctx.member, ctx.role, action.area)) return outsideAreaWords(action.area);
  if (action.fullPlan) {
    const plan = verifiedPlan(ctx.company);
    if (plan && !isFullPlan(plan)) return RECRUITER_ONLY_WORDS;
  }
  if (action.entitlement) {
    const verdict = agentVerdict(ctx.company, action.entitlement);
    if (!verdict.ok) return verdict.message;
  }
  return null;
}

/**
 * The workspace's own functions take a signed-in member's access. An action carries the same facts (the member, read
 * again now, their role, the company), so it calls those functions as that member. Never a support session.
 */
export function asMemberAccess(ctx: ActionCtx): ActionCtx & MemberAccess {
  return Object.assign(Object.create(null), ctx, {
    db: ctx.db,
    scheduler: ctx.scheduler,
    storage: ctx.storage,
    auth: ctx.auth,
    companyId: ctx.company._id,
    identity: { subject: ctx.member.userId ?? "", tokenIdentifier: "", issuer: "" },
    support: null,
  }) as ActionCtx & MemberAccess;
}

export function checkActionInput(action: AppAction, input: unknown): { ok: true; input: Record<string, unknown> } | { ok: false; why: string } {
  try {
    return { ok: true, input: check(action.input, input) as Record<string, unknown> };
  } catch (error) {
    if (error instanceof InputError) return { ok: false, why: error.message };
    throw error;
  }
}

/** The words a thrown business error carries, or a fallback. */
export function errorWords(error: unknown, fallback: string): string {
  const message = (error as { data?: { message?: unknown } }).data?.message;
  if (typeof message === "string") return message;
  return fallback;
}

/**
 * Carries out one action: authorize, check the input, then execute and verify. Adapters add what their context
 * needs around this (a chat's step card, the runtime's gate and approval), never a different business rule.
 */
export async function performAction(ctx: ActionCtx, action: AppAction, rawInput: unknown): Promise<ActionResult> {
  const checked = checkActionInput(action, rawInput);
  if (!checked.ok) return { ok: false, why: authorize(ctx, action) ?? checked.why };
  const blocked = authorize(ctx, action, checked.input);
  if (blocked) return { ok: false, why: blocked };
  let result: ActionResult;
  try {
    result = await action.execute(ctx, checked.input);
  } catch (error) {
    return { ok: false, why: errorWords(error, "This step failed inside Selestial; nothing more was done for it.") };
  }
  if (result.ok && action.verify) result = { ...result, verified: await action.verify(ctx, checked.input, result) };
  return result;
}
