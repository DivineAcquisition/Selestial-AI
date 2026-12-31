/**
 * Agent readiness: one answer, for one agent and one company, to "what can it do right now, and what is stopping
 * more?" (docs/intelligence/02-completion-audit.md, Phase 1). Onboarding, the agent pages, Settings and the support
 * tools all read this, so a blocker is named the same way everywhere and never has to be discovered.
 *
 * It only puts together answers other modules already own, each from its own source of truth:
 *
 *   plan          lib/billing/entitlements.ts agentAccessFor (verified plan, release)
 *   setup         the agent's own setup record (Recruiter: recruiterOnboardings)
 *   connections   what each action needs (actionReadiness.ts), and for Recruiter a hiring inbox and a published form
 *   permissions   the Owner's authority settings (lib/controls/policy.ts policyOf, lib/permissionCatalog.ts)
 *   runtime       the per-agent rollout flag (agents/runtime/settings.ts)
 *   credits       Selestial's copy of the billing record, or the free Recruiter setup allowance
 *   pauses        the Owner's pause, the Owner's stop-all switch, and Selestial's own stop and daily ceiling
 *
 * Nothing here changes anything, calls a provider or estimates: a check that cannot be answered from the record says
 * so ("unknown") rather than passing.
 */
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { companyKilled, companySpentToday, COMPANY_DAILY_CAP_MICROS, globallyPaused, runtimeEnabled, runtimeOffered } from "../agents/runtime/settings";
import { RECRUITER_SETUP_ALLOWANCE } from "../lib/billing/allowance";
import { accountFor, billingState } from "../lib/billing/access";
import { AGENT_CATALOG, type AgentId } from "../lib/billing/catalog";
import { accessContextFor, agentAccessFor, type AgentState as PlanState } from "../lib/billing/entitlements";
import { capabilityOf } from "../lib/controls/capabilities";
import { policyOf } from "../lib/controls/policy";
import { ACTIONS, rank } from "../lib/permissionCatalog";
import { effectiveStatus, onboardingOf } from "../lib/recruiter/onboarding";
import type { Agent } from "../lib/statuses";
import { modelReady } from "../agents/runtime/takeover";
import { actionReadiness, type ActionReadiness } from "./actionReadiness";

export const CHECK_KEYS = ["plan", "setup", "connections", "permissions", "runtime", "model", "credits", "owner_pause", "selestial_pause"] as const;
export type CheckKey = (typeof CHECK_KEYS)[number];

/**
 * ok: nothing to do. limited: the agent works, with less than it could. blocked: this stops the agent's own steps.
 * not_needed: this agent has nothing to set up here. unknown: the record cannot say (billing not connected, say).
 */
export type CheckState = "ok" | "limited" | "blocked" | "not_needed" | "unknown";

export type Check = {
  key: CheckKey;
  label: string;
  state: CheckState;
  /** One plain sentence: what is true, and what to do about it when something is. */
  words: string;
  /** The page where the Owner fixes it, when there is one. */
  action: { label: string; href: string } | null;
};

/**
 * ready: everything it needs is in place. limited: it works, with named limitations. needs_setup: included, but a step
 * is missing before it does its own work. paused: an Owner or Selestial stopped it. not_included: the plan leaves it
 * out. not_released: no plan opens it yet.
 */
export type ReadinessStatus = "ready" | "limited" | "needs_setup" | "paused" | "not_included" | "not_released";

export type Readiness = {
  agent: Agent;
  name: string;
  status: ReadinessStatus;
  /** The one line a card shows. */
  headline: string;
  checks: Check[];
  /** What it can do immediately, in plain words. */
  canNow: string[];
  /** What is stopping more, in plain words, most important first. */
  blockers: string[];
  /** Each thing it does, and where that one stands (actionReadiness.ts). */
  work: ActionReadiness[];
};

/** Everything `summarize` needs, read from the record by `factsFor`. Kept plain so the rules are testable alone. */
export type Facts = {
  agent: Agent;
  name: string;
  plan: PlanState;
  planLabel: string;
  /** Null when the agent has nothing to set up. */
  setup: { done: boolean; words: string; href: string } | null;
  connections: { key: string; ok: boolean; okWords: string; missingWords: string; href: string; blocks: boolean }[];
  /** Implemented catalog actions for this agent, by level. */
  actions: { label: string; level: string; outsider: boolean }[];
  runtime: { offered: boolean; enabled: boolean };
  credits:
    | { kind: "not_connected" }
    | { kind: "no_record" }
    | { kind: "balance"; remaining: number; free: boolean }
    | { kind: "not_charged" };
  /** The free initial Recruiter setup: units left of the cap, when it applies. */
  allowance: { used: number; cap: number } | null;
  ownerPaused: boolean;
  companyStopped: boolean;
  selestialPaused: boolean;
  dailyCapReached: boolean;
  /** Each action's own standing. Absent in older callers: the agent's own checks then speak for it. */
  work?: ActionReadiness[];
  /** Whether a model can answer the agents now. Absent: not looked at. */
  modelReady?: boolean;
};

const AGENT_PAGE = (agent: Agent) => `/app/agents/${agent}`;
const PERMISSIONS_PAGE = "/app/settings/agents";
const PLAN_PAGE = "/app/settings/billing";

/** The rules. Pure. */
const A_NAME = /^(AI|Selestial|Google|Gmail|Meta|Facebook|Instagram|Quo|HighLevel|Stripe|Square|Jobber|QuickBooks|Telnyx|Sales|Dispatch|Care|Quality|Retention|Recruiter|Marketing|Prospector)\b/;
/** A sentence said inside another: only its first letter changes, and not when it starts with a name. */
const inside = (words: string) => (A_NAME.test(words) ? words : words.charAt(0).toLowerCase() + words.slice(1)).replace(/\.$/, "");

export function summarize(facts: Facts): Readiness {
  const checks: Check[] = [];
  const push = (key: CheckKey, label: string, state: CheckState, words: string, action: Check["action"] = null) => checks.push({ key, label, state, words, action });

  // 1. Plan.
  const included = facts.plan === "included" || facts.plan === "awaiting_setup" || facts.plan === "open";
  if (facts.plan === "not_released") push("plan", "Included in your plan", "blocked", `${facts.name} is not released yet.`);
  else if (facts.plan === "needs_plan") push("plan", "Included in your plan", "blocked", "No active plan is confirmed for this company, so agent work waits for one.", { label: "Choose a plan", href: PLAN_PAGE });
  else if (!included) push("plan", "Included in your plan", "blocked", `${facts.name} isn't part of your plan. ${facts.planLabel}.`, { label: facts.plan === "waitlist" ? "Join the waitlist" : "See plans", href: PLAN_PAGE });
  else if (facts.plan === "open") push("plan", "Included in your plan", "unknown", "No plan is confirmed yet, so agent work waits for one.", { label: "Choose a plan", href: PLAN_PAGE });
  else push("plan", "Included in your plan", "ok", `${facts.name} is included in your plan.`);

  // 2. Setup.
  if (!facts.setup) push("setup", "Initial setup", "not_needed", "Nothing to set up first.");
  else if (facts.setup.done) push("setup", "Initial setup", "ok", facts.setup.words);
  else push("setup", "Initial setup", "blocked", facts.setup.words, { label: "Finish setup", href: facts.setup.href });

  // 3. Connections.
  // What the actions need (texting, email, prices, an inbox…), said once each. It stops the agent only when nothing it
  // does would be left.
  const work = facts.work ?? [];
  const waiting = work.filter((row) => row.status === "setup_required");
  const open = work.filter((row) => row.status === "ready" || row.status === "approval_required" || row.status === "limit_reached");
  const setupWords = [...new Set(waiting.map((row) => row.words.replace(/^Blocked: /, "")))];
  if (waiting.length) {
    const missing = facts.connections.filter((row) => !row.ok);
    const fix = waiting.find((row) => row.next)?.next;
    const labels = waiting.length === 1 ? `"${waiting[0]!.label}" waits` : `${waiting.length} of the ${work.length} things it does wait`;
    push("connections", "Connections", missing.some((row) => row.blocks) || open.length === 0 ? "blocked" : "limited", [...missing.map((row) => row.missingWords), `${labels}: ${setupWords.slice(0, 2).join(" ")}`].join(" "), missing[0] ? { label: "Connect", href: missing[0].href } : fix ? { label: fix.label, href: fix.href } : null);
  } else if (facts.connections.length === 0) push("connections", "Connections", "not_needed", "No connection is needed to start.");
  else {
    const missing = facts.connections.filter((row) => !row.ok);
    const blocking = missing.filter((row) => row.blocks);
    if (missing.length === 0) push("connections", "Connections", "ok", facts.connections.map((row) => row.okWords).join(" "));
    else push("connections", "Connections", blocking.length ? "blocked" : "limited", missing.map((row) => row.missingWords).join(" "), { label: "Connect", href: missing[0]!.href });
  }

  // 4. Permissions: what the Owner lets it do. All off means it only keeps records.
  const working = facts.actions.filter((row) => row.level !== "off");
  const asking = working.filter((row) => row.outsider && rank(row.level as never) <= rank("propose"));
  if (facts.actions.length === 0) push("permissions", "Permissions", "not_needed", "It has no actions to set.");
  else if (working.length === 0) push("permissions", "Permissions", "blocked", "Every action is switched off, so it only keeps records.", { label: "Review permissions", href: PERMISSIONS_PAGE });
  else if (asking.length > 0) push("permissions", "Permissions", "limited", `${asking.length === 1 ? "One action" : `${asking.length} actions`} that reach${asking.length === 1 ? "es" : ""} people ${asking.length === 1 ? "asks" : "ask"} you first, so ${asking.length === 1 ? "it waits" : "they wait"} for your approval.`, { label: "Review permissions", href: PERMISSIONS_PAGE });
  else push("permissions", "Permissions", "ok", "Permissions are set; it acts within them and reports back.");

  // 5. Runtime: the agent's own reasoning loop. Off means its built-in workflows run, and nothing else.
  if (!facts.runtime.offered) push("runtime", "Agent runtime", "not_needed", "This agent works through its built-in workflows only.");
  else if (facts.runtime.enabled) push("runtime", "Agent runtime", "ok", "It can reason through new work, within its permissions.");
  else push("runtime", "Agent runtime", "limited", "Its built-in workflows run, but its own reasoning is off, so it does not take on new kinds of work.", { label: "Turn on", href: AGENT_PAGE(facts.agent) });

  // 5b. The model behind it. Selestial's side: nothing for the Owner to fix, and the built-in workflows go on.
  if (facts.modelReady === false && facts.runtime.offered) push("model", "AI model", "limited", "Selestial's AI model isn't answering right now. Built-in workflows go on; new reasoning waits, and picks up by itself.");
  else push("model", "AI model", facts.modelReady ? "ok" : "not_needed", facts.modelReady ? "Answering." : "Not checked here.");

  // 6. Credits, or the free allowance.
  const free = facts.allowance && facts.allowance.used < facts.allowance.cap ? facts.allowance : null;
  if (facts.credits.kind === "not_connected") push("credits", "Credits", "unknown", "Billing is not connected here, so credits are not checked.");
  else if (facts.credits.kind === "not_charged") push("credits", "Credits", "not_needed", "This agent's work does not use credits.");
  else if (facts.credits.kind === "no_record") push("credits", "Credits", free ? "ok" : "unknown", free ? `Its first setup work is free (${free.cap - free.used} of ${free.cap} left).` : "No credit balance is on file yet.", free ? null : { label: "Plan & usage", href: PLAN_PAGE });
  else if (facts.credits.remaining > 0) push("credits", "Credits", "ok", `${facts.credits.remaining.toLocaleString("en-US")} credits available${facts.credits.free ? " on Recruiter Free" : ""}.`);
  else if (free) push("credits", "Credits", "limited", `No credits left; its first setup work is still free (${free.cap - free.used} of ${free.cap} left). Other AI work waits for credits.`, { label: "Add credits", href: PLAN_PAGE });
  else push("credits", "Credits", "blocked", facts.credits.free ? "Recruiter Free's credits are used up for this month. Nothing is bought automatically." : "No credits left. Nothing is bought automatically.", { label: "Add credits", href: PLAN_PAGE });

  // 7 and 8. Pauses.
  if (facts.ownerPaused) push("owner_pause", "Paused by you", "blocked", `You paused ${facts.name}. It takes no steps until you resume it.`, { label: "Resume", href: AGENT_PAGE(facts.agent) });
  else if (facts.companyStopped) push("owner_pause", "Paused by you", "blocked", "You stopped all agent actions for the company.", { label: "Agent settings", href: PERMISSIONS_PAGE });
  else push("owner_pause", "Paused by you", "ok", "Not paused.");
  if (facts.selestialPaused) push("selestial_pause", "Paused by Selestial", "blocked", "Selestial has paused all agent actions for now. Nothing is lost; work resumes when it lifts.");
  else if (facts.dailyCapReached) push("selestial_pause", "Paused by Selestial", "blocked", "Today's limit for agent work is reached. The agents pick up again tomorrow.");
  else push("selestial_pause", "Paused by Selestial", "ok", "Not paused.");

  const by = (key: CheckKey) => checks.find((row) => row.key === key)!;
  const blockers = checks.filter((row) => row.state === "blocked" || row.state === "limited").sort((a, b) => (a.state === b.state ? 0 : a.state === "blocked" ? -1 : 1)).map((row) => row.words);

  let status: ReadinessStatus;
  if (facts.plan === "not_released") status = "not_released";
  else if (by("plan").state === "blocked") status = "not_included";
  else if (by("owner_pause").state === "blocked" || by("selestial_pause").state === "blocked") status = "paused";
  else if (by("setup").state === "blocked" || by("connections").state === "blocked" || by("permissions").state === "blocked" || by("credits").state === "blocked") status = "needs_setup";
  else if (checks.some((row) => row.state === "limited" || row.state === "unknown")) status = "limited";
  else status = "ready";

  const canNow: string[] = [];
  if (status !== "not_released" && status !== "not_included") {
    for (const row of facts.connections) if (row.ok && !row.blocks) canNow.push(row.okWords);
    if (status !== "paused") {
      if (free) canNow.push(`Prepare its first setup work for free (${free.cap - free.used} of ${free.cap} left).`);
      if (working.length > 0 && by("credits").state !== "blocked") canNow.push(asking.length ? "Prepare work and ask you before anything reaches a customer, cleaner or applicant." : "Carry out its work within your permissions and report back.");
    }
  }

  const headline = (() => {
    switch (status) {
      case "not_released":
        return `${facts.name} is not released yet.`;
      case "not_included":
        return `${facts.name} isn't part of your plan.`;
      case "paused":
        return blockers[0] ?? `${facts.name} is paused.`;
      case "needs_setup":
        return blockers[0] ?? `${facts.name} needs one more step.`;
      case "limited":
        return by("permissions").state === "limited" && by("runtime").state !== "limited" && blockers.length === 1 ? `${facts.name} is ready; it asks you before anything reaches people.` : `${facts.name} is working, with limits: ${blockers[0] ? inside(blockers[0]) : "some checks can't be confirmed"}.`;
      case "ready":
        return `${facts.name} is ready to work.`;
    }
  })();

  if (status !== "not_released" && status !== "not_included" && status !== "paused") {
    for (const row of work) if (row.partly && !canNow.includes(row.partly)) canNow.push(row.partly);
  }

  return { agent: facts.agent, name: facts.name, status, headline, checks, canNow, blockers, work };
}

/** The Recruiter's connections: a hiring inbox to find applications, and a published form to share. */
async function recruiterConnections(ctx: QueryCtx, companyId: Doc<"companies">["_id"]): Promise<Facts["connections"]> {
  const mailboxes = await ctx.db
    .query("mailboxConnections")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(20);
  const forms = await ctx.db
    .query("applicationForms")
    .withIndex("by_company_updated", (q) => q.eq("companyId", companyId))
    .take(50);
  return [
    { key: "form", ok: forms.some((form) => form.publishedVersion !== undefined), okWords: "Your application link is ready to share.", missingWords: "Publish your application form to get a link to share.", href: "/app/agents/recruiter/forms", blocks: false },
    { key: "inbox", ok: mailboxes.some((row) => row.status === "connected"), okWords: "Recruiter reads your hiring inbox for new applications.", missingWords: "Connect your hiring inbox to find existing applications.", href: "/app/settings/integrations?tool=gmail", blocks: false },
  ];
}

/** Reads the record for one agent. Bounded reads through indexes only. */
export async function factsFor(ctx: QueryCtx, company: Doc<"companies">, agent: Agent, now: number = Date.now()): Promise<Facts> {
  const id = agent as AgentId;
  const onboarding = agent === "recruiter" ? await onboardingOf(ctx, company._id) : null;
  const setupDone = agent === "recruiter" ? (onboarding ? effectiveStatus(onboarding, company) === "complete" : true) : true;
  const access = agentAccessFor(company, id, setupDone, await accessContextFor(ctx, company));
  const policy = await policyOf(ctx, company);
  const actions = ACTIONS.filter((def) => def.agent === agent && capabilityOf(def.key).implemented).map((def) => ({
    label: def.label,
    level: policy.permissions.find((row) => row.action === def.key)?.level ?? "off",
    outsider: def.outsider,
  }));
  const state = billingState();
  let credits: Facts["credits"] = { kind: "not_connected" };
  let allowance: Facts["allowance"] = null;
  if (state.connected) {
    const account = await accountFor(ctx, company._id, state.env);
    credits = !account || account.credits === null ? { kind: "no_record" } : { kind: "balance", remaining: account.credits.remaining, free: account.autumnPlanId === "recruiter_free" };
    if (agent === "recruiter") {
      // The free initial Recruiter setup (lib/billing/allowance.ts), read as it stands; only that module takes from it.
      const row = await ctx.db
        .query("billingAllowances")
        .withIndex("by_company_env_kind", (q) => q.eq("companyId", company._id).eq("env", state.env).eq("kind", "recruiter_setup"))
        .unique();
      allowance = { used: row?.used ?? 0, cap: row?.cap ?? RECRUITER_SETUP_ALLOWANCE.answers };
    }
  }
  return {
    agent,
    name: AGENT_CATALOG[id]?.name ?? agent,
    plan: access.state,
    planLabel: access.label,
    setup: agent === "recruiter" && onboarding ? { done: setupDone, words: setupDone ? "Hiring setup is finished." : "Finish hiring setup: the role, the application form and the agreement.", href: "/app/agents/recruiter/hiring-setup" } : null,
    connections: agent === "recruiter" ? await recruiterConnections(ctx, company._id) : [],
    actions,
    runtime: { offered: runtimeOffered(agent), enabled: await runtimeEnabled(ctx, company._id, agent) },
    credits,
    allowance,
    ownerPaused: company.pausedAgents.includes(agent),
    companyStopped: await companyKilled(ctx, company._id),
    selestialPaused: globallyPaused(),
    dailyCapReached: (await companySpentToday(ctx, company._id, now)) >= COMPANY_DAILY_CAP_MICROS,
    work: await actionReadiness(ctx, company, agent, now),
    modelReady: await modelReady(ctx, now),
  };
}

export async function readinessOf(ctx: QueryCtx, company: Doc<"companies">, agent: Agent, now: number = Date.now()): Promise<Readiness> {
  return summarize(await factsFor(ctx, company, agent, now));
}
