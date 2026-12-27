/**
 * The one entitlement policy (docs/recruiter/13-purchase-onboarding.md, "Entitlements").
 *
 * Five things decide whether something may happen, and each is answered by its own source of truth. This file
 * only puts the first two together, from the live catalog, so every screen and every server check reads the
 * same answer:
 *
 *   1. subscription   what the verified plan includes (catalog.ts, the copy of Autumn's record)   ← here
 *   2. release        whether the agent exists at all (catalog.ts agentReleased)                   ← here
 *   3. permission     what this member may do (builders, roles, areas)                             ← not here
 *   4. onboarding     whether an included agent is set up yet (recruiterOnboardings)               ← passed in
 *   5. readiness      integrations and credits or messaging balance (their own modules)           ← not here
 *
 * Nothing in this file reads a URL parameter, a browser value or a checkout return: a purchase counts only
 * once billing sync has copied it onto the company (convex/lib/billing/reserve.ts syncAccount).
 *
 * The capability matrix below names every surface an agent can be reached through, and which server check
 * stops a company whose plan leaves the agent out. convex/entitlements.test.ts walks the matrix.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { planEnded, planRequired, verifiedPlan } from "./access";
import { AGENT_CATALOG, AGENT_IDS, agentReleased, companyIncludesAgent, isFullPlan, planIncludesAgent, planOnSale, PLAN_IDS, PLANS, type AgentId, type PlanId } from "./catalog";
import { RELEASE_DEFAULTS, type ReleasablePlanId, type ReleaseState } from "../subscriptions/plans";
import { releaseStates } from "../subscriptions/release";

/**
 * What one agent is for one company.
 *
 *  included        on the verified plan (or an explicit grant), released, set up (or nothing to set up)
 *  awaiting_setup  on the plan and released, but its own setup is not finished
 *  upgrade         released, not on this plan, and a plan anyone can buy today includes it: `plan` names the cheapest
 *  waitlist        released, not on this plan, and the only plans that include it are waitlisted or invitation-only
 *                  (today none: every released agent is on Operate). No price and no checkout: join the waitlist
 *  unavailable     released, not on this plan, and no plan includes it that is sold or waitlisted
 *  not_released    not released yet: no plan or purchase opens it, and nothing says an upgrade would
 *  needs_plan      the company has no verified plan where one is required (live billing, or the plan ended): nothing
 *                  is opened for free. Choosing or restoring a plan is the next step, never an upgrade to one agent
 *  open            the company has no verified plan yet and none is required (local development and the sandbox):
 *                  the screens behave as before, and AI work still needs a plan through billing
 */
export type AgentState = "included" | "awaiting_setup" | "upgrade" | "waitlist" | "unavailable" | "not_released" | "needs_plan" | "open";

/** A plan an agent could be reached through. `monthlyCents` only for a plan anyone can buy: a waitlisted price is never sent. */
export type TargetPlan = { id: PlanId; name: string; monthlyCents: number | null };

export type AgentAccess = {
  agent: AgentId;
  name: string;
  state: AgentState;
  /** For "upgrade": the cheapest plan open to buy that includes the agent. For "waitlist": the plan to join the waitlist for. */
  plan: TargetPlan | null;
  /** One short line for a label or tooltip. */
  label: string;
  /** Whether new agent work may start (executable controls, chat tools, scheduled steps). */
  executable: boolean;
};

/** Who may buy each plan now (lib/subscriptions/release.ts releaseStates). Missing plans read their code default. */
export type Releases = Partial<Record<ReleasablePlanId, ReleaseState>>;

/** What the caller knows beyond the company row: live release states, and whether a missing plan must be chosen first. */
export type AccessContext = { releases?: Releases; noPlan?: "open" | "needs_plan" };

const stateOf = (plan: PlanId, releases: Releases | undefined): ReleaseState | "static" => {
  if (plan === "recruiter") return "static";
  if (!releases) return "static";
  return releases[plan] ?? RELEASE_DEFAULTS[plan];
};

/**
 * Where an agent can be reached from a plan that leaves it out: the cheapest plan anyone can buy today that includes it,
 * or else the plan whose waitlist to join. Recruiter (a single-agent plan) is never an upgrade target. Without live
 * release states the code's on-sale list is read, as before.
 */
export function upgradeTargetFor(agent: AgentId, releases?: Releases): { kind: "upgrade" | "waitlist"; plan: PlanId } | null {
  const plans = PLAN_IDS.filter((plan) => plan !== "recruiter" && planIncludesAgent(plan, agent)).sort((a, b) => PLANS[a].monthlyCents - PLANS[b].monthlyCents);
  const buyable = plans.find((plan) => {
    const state = stateOf(plan, releases);
    return state === "static" ? planOnSale(plan) : state === "public";
  });
  if (buyable) return { kind: "upgrade", plan: buyable };
  const waitlisted = plans.find((plan) => {
    const state = stateOf(plan, releases === undefined ? {} : releases);
    return state === "waitlist" || state === "invitation_only";
  });
  return waitlisted ? { kind: "waitlist", plan: waitlisted } : null;
}

/** The cheapest plan anyone can buy today that includes the agent, or null. */
export function eligiblePlanFor(agent: AgentId, releases?: Releases): PlanId | null {
  const target = upgradeTargetFor(agent, releases);
  return target?.kind === "upgrade" ? target.plan : null;
}

const LABELS: Record<AgentState, string> = {
  included: "Included",
  awaiting_setup: "Included · finish setup",
  upgrade: "Available on an upgraded plan",
  waitlist: "On a waitlisted plan",
  unavailable: "Not available on a plan right now",
  not_released: "Not released yet",
  needs_plan: "Choose a plan",
  open: "Included",
};

const target = (plan: PlanId, priced: boolean): TargetPlan => ({ id: plan, name: PLANS[plan].name, monthlyCents: priced ? PLANS[plan].monthlyCents : null });

/**
 * Questions 1 and 2 (and 4, when the caller knows it) for one agent. `setUp` says whether the agent's own setup
 * is finished; pass `true` for an agent that has none to finish.
 */
export function agentAccessFor(company: Pick<Doc<"companies">, "plan"> & Partial<Pick<Doc<"companies">, "agentBonuses">>, agent: AgentId, setUp = true, context: AccessContext = {}): AgentAccess {
  const name = AGENT_CATALOG[agent].name;
  const base = { agent, name, plan: null };
  if (!agentReleased(agent)) return { ...base, state: "not_released", label: LABELS.not_released, executable: false };
  const plan = verifiedPlan(company);
  if (!plan) {
    if (context.noPlan === "needs_plan") return { ...base, state: "needs_plan", label: LABELS.needs_plan, executable: false };
    return { ...base, state: "open", label: LABELS.open, executable: true };
  }
  if (companyIncludesAgent(plan, company.agentBonuses, agent)) {
    return setUp ? { ...base, state: "included", label: LABELS.included, executable: true } : { ...base, state: "awaiting_setup", label: LABELS.awaiting_setup, executable: true };
  }
  const found = upgradeTargetFor(agent, context.releases);
  if (!found) return { ...base, state: "unavailable", label: LABELS.unavailable, executable: false };
  if (found.kind === "waitlist") return { ...base, state: "waitlist", label: `${PLANS[found.plan].name} waitlist`, executable: false, plan: target(found.plan, false) };
  return { ...base, state: "upgrade", label: `Available with ${PLANS[found.plan].name}`, executable: false, plan: target(found.plan, true) };
}

export type Entitlements = {
  plan: PlanId | null;
  planName: string | null;
  /** Recruiter on its own: full-platform records are view and export only. */
  recruiterOnly: boolean;
  /** No verified plan where one is required: every agent reads "needs_plan" and the next step is choosing a plan. */
  needsPlan: boolean;
  agents: AgentAccess[];
  /** The plan an upgrade would move to for the agents marked "upgrade", if any is on sale. */
  upgradePlan: TargetPlan | null;
};

/** Every agent, for the sidebar, the dock, Home, chat, search and the agent pages. */
export function entitlementsOf(company: Pick<Doc<"companies">, "plan"> & Partial<Pick<Doc<"companies">, "agentBonuses">>, setUp: Partial<Record<AgentId, boolean>> = {}, context: AccessContext = {}): Entitlements {
  const plan = verifiedPlan(company);
  const agents = AGENT_IDS.map((agent) => agentAccessFor(company, agent, setUp[agent] ?? true, context));
  const upgrade = agents.find((row) => row.state === "upgrade")?.plan ?? null;
  return { plan, planName: plan ? PLANS[plan].name : null, recruiterOnly: plan !== null && !isFullPlan(plan), needsPlan: plan === null && context.noPlan === "needs_plan", agents, upgradePlan: upgrade };
}

/**
 * What an entitlement answer needs beyond the company row: who may buy each plan now (so an upgrade names a plan
 * checkout would accept, and a waitlisted plan never shows a price), and whether a company with no verified plan must
 * choose one first. With live billing, or once a plan has ended, no plan opens nothing (lib/billing/access.ts agentMayAct).
 */
export async function accessContextFor(ctx: QueryCtx | MutationCtx, company: Doc<"companies">): Promise<AccessContext> {
  const releases = await releaseStates(ctx);
  if (verifiedPlan(company)) return { releases };
  return { releases, noPlan: planRequired() || (await planEnded(ctx, company)) ? "needs_plan" : "open" };
}

// ── The capability matrix ─────────────────────────────────────────────────────────────────────────

/**
 * How a surface is enforced on the server. Each kind names the check every function of that kind passes
 * through, so a direct URL, a script or a chat request meets the same refusal.
 */
export const ENFORCEMENT = {
  agent_work: "Paid agent work opens an execution (lib/billing/executions.ts openExecution → billing.planCheck → agentVerdict).",
  agent_steps: "An agent's own steps ask authorityFor (lib/authority.ts), which answers record-only when agentMayAct says the plan leaves the agent out.",
  chat_tools: "Company Chat offers a specialist tool only when specialistBlock (lib/chat/tools.ts) passes, and refuses it again when called.",
  full_platform_writes: "Writes marked fullPlan in lib/builders.ts refuse a Recruiter-only company; reads and exports stay open.",
  messages: "The message ledger (lib/messagingBilling/ledger.ts) sends only recruiting purposes on the Recruiter plan.",
  public_pages: "Booking pages need a full plan (lib/booking/readiness.ts, bookingPublic.ts); application pages need only Recruiter.",
} as const;
export type Enforcement = keyof typeof ENFORCEMENT;

export type Surface = {
  /** What the surface is, in words. */
  what: string;
  /** The agent it belongs to, or "platform" for a full-platform record area, or "recruiting" for Recruiter's own dependencies. */
  owner: AgentId | "platform" | "shared";
  /** Path prefixes in the app that open it. */
  paths: readonly string[];
  /** How the server holds it to the plan. Shared dependencies list how they stay open to Recruiter. */
  enforcement: readonly Enforcement[];
  /** On the Recruiter plan: what a Recruiter-only company may do here. */
  recruiterPlan: "full" | "view_and_export" | "locked";
};

/**
 * Every surface, once. Pages, actions, scheduled jobs, chat tools, notifications and search results all
 * resolve to one of these through `surfaceForPath`, so the same answer is used everywhere.
 */
export const SURFACES: readonly Surface[] = [
  // Recruiter and what it needs to finish hiring: open in full on the Recruiter plan.
  { what: "Recruiter: applicants, roles, forms, inbox, interviews, offers, onboarding", owner: "recruiter", paths: ["/app/agents/recruiter", "/app/recruiter-start"], enforcement: ["agent_work", "agent_steps"], recruiterPlan: "full" },
  { what: "Workforce agreements: preparation, review and signing", owner: "shared", paths: ["/app/agreements"], enforcement: [], recruiterPlan: "full" },
  { what: "Cleaners: onboarding and readiness", owner: "shared", paths: ["/app/cleaners"], enforcement: [], recruiterPlan: "full" },
  { what: "Calendar: interviews", owner: "shared", paths: ["/app/calendar"], enforcement: [], recruiterPlan: "full" },
  { what: "Approvals and decisions", owner: "shared", paths: ["/app/approvals", "/app/decisions"], enforcement: [], recruiterPlan: "full" },
  { what: "Objectives: what the team is working toward (each objective is limited to the agents on the plan)", owner: "shared", paths: ["/app/objectives"], enforcement: [], recruiterPlan: "full" },
  { what: "Settings, notifications, usage and billing", owner: "shared", paths: ["/app/settings", "/app/help", "/app/team"], enforcement: [], recruiterPlan: "full" },
  { what: "Integrations: Gmail and Google Workspace for the hiring inbox", owner: "shared", paths: ["/app/integrations"], enforcement: [], recruiterPlan: "full" },
  // Other agents: visible and locked; records they left behind can still be read.
  { what: "Sales", owner: "sales", paths: ["/app/agents/sales"], enforcement: ["agent_work", "agent_steps", "chat_tools", "full_platform_writes", "messages"], recruiterPlan: "locked" },
  { what: "Retention", owner: "retention", paths: ["/app/agents/retention"], enforcement: ["agent_work", "agent_steps", "chat_tools", "full_platform_writes", "messages"], recruiterPlan: "locked" },
  { what: "Dispatch", owner: "dispatch", paths: ["/app/agents/dispatch"], enforcement: ["agent_steps", "chat_tools", "full_platform_writes", "messages"], recruiterPlan: "locked" },
  { what: "Care", owner: "customer-care", paths: ["/app/agents/customer-care"], enforcement: ["agent_work", "agent_steps", "chat_tools", "full_platform_writes", "messages"], recruiterPlan: "locked" },
  { what: "Quality", owner: "quality", paths: ["/app/agents/quality"], enforcement: ["agent_work", "agent_steps", "chat_tools", "full_platform_writes"], recruiterPlan: "locked" },
  { what: "Marketing", owner: "marketing", paths: ["/app/agents/marketing"], enforcement: ["agent_work", "agent_steps", "chat_tools", "full_platform_writes"], recruiterPlan: "locked" },
  { what: "Prospector", owner: "prospector", paths: ["/app/agents/prospector"], enforcement: ["agent_work", "agent_steps", "chat_tools"], recruiterPlan: "locked" },
  // Full-platform records: view and export only on the Recruiter plan.
  { what: "Customers, properties, schedule, finance, services, imports", owner: "platform", paths: ["/app/clients", "/app/customers", "/app/records", "/app/schedule", "/app/finance", "/app/services", "/app/migration"], enforcement: ["full_platform_writes", "public_pages"], recruiterPlan: "view_and_export" },
  { what: "Company Chat and company knowledge", owner: "platform", paths: ["/app/chat", "/app/chats", "/app/agents/chat", "/app/knowledge"], enforcement: ["agent_work", "full_platform_writes"], recruiterPlan: "view_and_export" },
];

/** The surface a path opens, by its longest matching prefix, or null for a page no surface claims (Home, Inbox). */
export function surfaceForPath(pathname: string): Surface | null {
  let found: Surface | null = null;
  let length = 0;
  for (const surface of SURFACES) {
    for (const prefix of surface.paths) {
      if ((pathname === prefix || pathname.startsWith(`${prefix}/`)) && prefix.length > length) {
        found = surface;
        length = prefix.length;
      }
    }
  }
  return found;
}

/** The agent whose workspace a path opens, if any. */
export function agentForPath(pathname: string): AgentId | null {
  const match = /^\/app\/agents\/([a-z-]+)/.exec(pathname);
  const id = match?.[1];
  return id && (AGENT_IDS as readonly string[]).includes(id) ? (id as AgentId) : null;
}
