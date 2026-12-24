/**
 * The one answer to "where does my company stand?", for the setup wizard, Home, the team panel and every agent's page
 * (convex/setupStatus.ts serves it). It is computed on read from the records that own each fact, and five things are kept
 * apart because one never proves another:
 *
 *   owner        where the Owner is in setup. Opening Home, or closing a tab, finishes nothing.
 *   access       what the verified plan opens, how recently billing was read, and what to do when that isn't known
 *   preparation  what became of each chosen outcome's work: every one has a stage and a reason, including one that had no room
 *   output       the drafts, records and decisions that exist right now, each looked up again (lib/setup/evidence.ts)
 *   readiness    what each agent may do next, by the same checks its sending path uses (lib/controls/readiness.ts)
 *
 * A company made before setup existed has no setup row: it reads as "not set up through setup", with what is on record,
 * and never as finished or in need of regenerating anything.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { outdatedTasks } from "../activation/outdated";
import { countWords } from "../activation/outputs";
import { MAX_BATCH_TASKS, planFor, type Snapshot } from "../activation/plan";
import { roomState } from "../activation/followOn";
import { snapshotOf } from "../activation/snapshot";
import { BLOCKED_STATES, type Output } from "../activation/schema";
import { AGENT_CATALOG, isFullPlan, PLANS } from "../billing/catalog";
import { accountFor, billingState, planEnded, planRequired, verifiedPlan } from "../billing/access";
import { OUTPUT_KINDS, type OutputKind } from "../configure/schema";
import { policyOf } from "../controls/policy";
import { effective, factsFor, type Status as PermissionStatus } from "../controls/readiness";
import { actionDef } from "../permissionCatalog";
import { activeSecondary } from "./coverage";
import { isOpenWork, isSettled, mayOpen, verifyOutput, type Evidence, type Viewer } from "./evidence";
import { OUTCOME_IDS, OUTCOMES, outcomeOf, type OutcomeAccess, type OutcomeId } from "./outcomes";
import { normalizeStep } from "./path";
import { agentHref, REGISTRY } from "./registry";
import type { Priority } from "./schema";

export type Stage =
  | "not_chosen"
  | "planned"
  | "queued"
  | "processing"
  | "awaiting_input"
  | "awaiting_connection"
  | "ready_for_review"
  | "done"
  | "checked"
  | "removed"
  | "failed"
  | "paused"
  | "needs_plan"
  | "unavailable"
  | "no_room"
  | "deferred";

/** A company's name in a headline: whole when it fits, else its first words, so the counts are never pushed off a phone. */
export function shortName(name: string, most = 40): string {
  const whole = name.trim();
  if (whole.length <= most) return whole;
  const cut = whole.slice(0, most - 1);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 12 ? cut.lastIndexOf(" ") : undefined).replace(/[\s,&.\-–]+$/, "")}…`;
}

export const STAGE_WORDS: Record<Stage, string> = {
  not_chosen: "Not chosen",
  planned: "Planned",
  queued: "In line",
  processing: "Working",
  awaiting_input: "Needs you",
  awaiting_connection: "Needs a connection",
  ready_for_review: "Ready for review",
  done: "Done",
  checked: "Checked",
  removed: "Deleted",
  failed: "Couldn't finish",
  paused: "Paused",
  needs_plan: "Needs a plan",
  unavailable: "Not available",
  no_room: "Not started",
  deferred: "Set aside",
};

export type Retry = { kind: "configure"; outputKind: OutputKind } | { kind: "activation"; taskId: string };

/** One thing in the way of an outcome, or one part of it that failed while the rest is fine. */
export type Issue = { key: string; title: string; words: string; state: "failed" | "waiting"; action: { label: string; href: string } | null; retry: Retry | null };

export type OutcomeStatus = {
  id: OutcomeId;
  title: string;
  agent: string;
  agentName: string;
  href: string;
  chosen: boolean;
  primary: boolean;
  access: { state: OutcomeAccess["state"]; words: string; planName: string | null };
  stage: Stage;
  stageWords: string;
  /** One sentence in the Owner's words: what is true now. */
  words: string;
  /** Drafts, records and decisions that exist now. */
  evidence: Evidence[];
  /** Parts still being worked on, beside whatever is already here. */
  running: number;
  issues: Issue[];
  /** The one next thing to do here. */
  next: { label: string; href: string } | null;
  retry: Retry | null;
  /** Its own answers changed since its draft was made. */
  outdated: boolean;
  lastChangeAt: number | null;
  /** What this agent may do next, beyond preparing drafts. */
  readiness: { state: "ready" | "asks_first" | "blocked" | "off" | "paused" | "no_plan"; label: string; words: string; next: { label: string; href: string } | null };
};

export type AccessStatus = {
  /**
   * verified   billing's record shows a plan             trial      a verified plan inside its free trial
   * open       no plan is needed here (development)      none       no plan was ever started where one is needed
   * ended      a plan ended                              unknown    billing hasn't been read for this company yet
   * suspended  Selestial suspended the company           locked     access is held for an unpaid invoice
   */
  state: "verified" | "trial" | "open" | "none" | "ended" | "unknown" | "suspended" | "locked";
  planName: string | null;
  /** Recruiter on its own: its own guided setup, not this one. */
  recruiterOnly: boolean;
  trialEndsAt: number | null;
  /** When billing's record was last read, and whether that is too long ago to lean on. */
  verifiedAt: number | null;
  stale: boolean;
  words: string;
  /** refresh: ask billing again now. plans: choose a plan. */
  action: "refresh" | "plans" | "support" | "pay" | null;
};

/** Billing sends every change as it happens, so an older copy is still right unless something was missed. After this it says so. */
export const STALE_AFTER_MS = 72 * 60 * 60 * 1000;

export async function accessStatus(ctx: QueryCtx, company: Doc<"companies">, now: number): Promise<AccessStatus> {
  const plan = verifiedPlan(company);
  const billing = billingState();
  const account = billing.connected ? await accountFor(ctx, company._id, billing.env) : null;
  const trialEndsAt = plan && account?.subscription.trialEndsAt && account.subscription.trialEndsAt > now ? account.subscription.trialEndsAt : null;
  const stale = account !== null && now - account.syncedAt > STALE_AFTER_MS;
  const base = { planName: plan ? PLANS[plan].name : null, recruiterOnly: plan !== null && !isFullPlan(plan), trialEndsAt, verifiedAt: account?.syncedAt ?? null, stale };
  if (company.suspendedAt !== undefined) return { ...base, state: "suspended", words: "Selestial has suspended this company, so agents don't run. Your records and drafts are kept.", action: "support" };
  if (company.billingLockedAt !== undefined) return { ...base, state: "locked", words: "An invoice is unpaid, so agent work is held until it's settled.", action: "pay" };
  if (plan) {
    const name = PLANS[plan].name;
    return { ...base, state: trialEndsAt ? "trial" : "verified", words: stale ? `${name} was active when billing was last checked. Check again to be sure.` : trialEndsAt ? `You're on a free trial of ${name}.` : `${name} is active.`, action: stale ? "refresh" : null };
  }
  if (await planEnded(ctx, company)) return { ...base, state: "ended", words: "Your plan has ended. What your agents made is kept, and new work needs a plan.", action: "plans" };
  if (planRequired()) return account === null && billing.connected ? { ...base, state: "unknown", words: "We haven't confirmed a plan for this company yet.", action: "refresh" } : { ...base, state: "none", words: "No plan is active yet. You can preview your setup; agent work starts with a plan.", action: "plans" };
  return { ...base, state: "open", words: "Agents can prepare drafts here.", action: null };
}

// ── What is already on record ───────────────────────────────────────────────────────────────────────

/** What a company already has, by outcome, counted from its records: for a company that never went through setup. */
function onRecord(s: Snapshot): Record<OutcomeId, { label: string; href: string }[]> {
  const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  const w = s.workspaces;
  return {
    sales: [
      ...(s.sales.activeServices ? [{ label: n(s.sales.activeServices, "published service"), href: "/app/services" }] : []),
      ...(s.sales.bookingPageId ? [{ label: "A booking form", href: `/app/agents/sales/booking-forms/${s.sales.bookingPageId}` }] : []),
      ...(s.sales.openInquiries ? [{ label: n(s.sales.openInquiries, "open inquiry", "open inquiries"), href: "/app/agents/sales/pipeline" }] : []),
    ],
    recruiter: [
      ...(s.recruiter.openNeeds ? [{ label: n(s.recruiter.openNeeds, "open role"), href: "/app/agents/recruiter/hiring-setup" }] : s.recruiter.draftNeedId ? [{ label: "A draft role", href: "/app/agents/recruiter/hiring-setup" }] : []),
      ...(s.recruiter.applications ? [{ label: n(s.recruiter.applications, "application"), href: "/app/agents/recruiter/applicants" }] : []),
    ],
    dispatch: [
      ...(s.dispatch.upcomingJobs ? [{ label: n(s.dispatch.upcomingJobs, "upcoming visit"), href: "/app/schedule" }] : []),
      ...(s.dispatch.readyCleaners ? [{ label: n(s.dispatch.readyCleaners, "cleaner") + " ready for work", href: "/app/cleaners" }] : []),
    ],
    retention: [
      ...(s.retention.customers ? [{ label: n(s.retention.customers, "customer"), href: "/app/clients" }] : []),
      ...(s.retention.activePlans ? [{ label: n(s.retention.activePlans, "recurring plan"), href: "/app/agents/retention" }] : []),
    ],
    marketing: w?.marketing.campaignId ? [{ label: w.marketing.campaignName ?? "A campaign", href: `/app/agents/marketing/campaigns/${w.marketing.campaignId}` }] : [],
    prospector: w && (w.prospector.status === "draft" || w.prospector.status === "active") ? [{ label: w.prospector.status === "active" ? "A confirmed strategy" : "A draft strategy", href: "/app/agents/prospector/strategy" }] : [],
    care: w?.care.playbookSaved ? [{ label: "A saved Care playbook", href: "/app/agents/customer-care/care-setup" }] : [],
    quality: w?.quality.standardId ? [{ label: w.quality.standardName ?? "A quality standard", href: "/app/agents/quality/standards" }] : [],
  };
}

// ── Each outcome ────────────────────────────────────────────────────────────────────────────────────

const CONFIG_KIND: Record<OutputKind, string> = { services: "service_draft", booking: "booking_page", agreements: "agreement_draft", standards: "quality_standard" };
const CONFIG_TITLE: Record<OutputKind, string> = { services: "Service drafts", booking: "Booking form", agreements: "Agreement drafts", standards: "Job standards" };
const CONFIG_HREF: Record<OutputKind, (id: string) => string> = { services: (id) => `/app/services/${id}`, booking: (id) => `/app/agents/sales/booking-forms/${id}`, agreements: (id) => `/app/agreements/${id}`, standards: () => "/app/agents/quality/standards" };

type Work = { outputs: Output[]; running: number; working: boolean; issues: Issue[]; finished: boolean; hadUseful: boolean; line: string | null; lastChangeAt: number | null; made: string | null };

function configWork(rows: readonly Doc<"configOutputs">[], kinds: readonly OutputKind[]): Work {
  const work: Work = { outputs: [], running: 0, working: false, issues: [], finished: false, hadUseful: false, line: null, lastChangeAt: null, made: null };
  for (const kind of kinds) {
    const row = rows.find((item) => item.kind === kind);
    if (!row) continue;
    work.lastChangeAt = Math.max(work.lastChangeAt ?? 0, row.updatedAt);
    for (const record of row.records) work.outputs.push({ kind: CONFIG_KIND[kind], ref: { table: record.table, id: record.id, label: record.label, href: CONFIG_HREF[kind](record.id) }, state: "draft", created: record.created });
    if (row.records.length) work.hadUseful = true;
    if (row.state === "queued" || row.state === "working") {
      work.running += 1;
      if (row.state === "working") work.working = true;
    } else if (row.state === "failed") work.issues.push({ key: `configure:${kind}`, title: CONFIG_TITLE[kind], words: `${CONFIG_TITLE[kind]} couldn't be prepared${row.lastError ? `: ${row.lastError}` : "."}`, state: "failed", action: null, retry: { kind: "configure", outputKind: kind } });
    else if (row.state === "waiting") work.issues.push({ key: `configure:${kind}`, title: CONFIG_TITLE[kind], words: row.missing[0]?.words ?? "Something only you can decide is still open.", state: "waiting", action: row.missing[0] ? { label: "Add what's missing", href: row.missing[0].href } : null, retry: { kind: "configure", outputKind: kind } });
    else work.finished = true;
  }
  return work;
}

function taskWork(tasks: readonly Doc<"activationTasks">[]): Work {
  const work: Work = { outputs: [], running: 0, working: false, issues: [], finished: false, hadUseful: false, line: null, lastChangeAt: null, made: null };
  for (const task of tasks) {
    work.lastChangeAt = Math.max(work.lastChangeAt ?? 0, task.updatedAt);
    work.outputs.push(...task.outputs);
    if (task.outputs.length && (task.state === "ready_for_review" || task.state === "completed")) work.hadUseful = true;
    if (task.state === "queued" || task.state === "working") {
      work.running += 1;
      if (task.state === "working") {
        work.working = true;
        work.line = task.statusLine;
      } else work.line ??= task.statusLine;
    } else if (task.state === "failed") work.issues.push({ key: `activation:${task.template}`, title: task.title, words: task.blocker?.words ?? task.statusLine, state: "failed", action: null, retry: { kind: "activation", taskId: task._id } });
    else if (BLOCKED_STATES.includes(task.state) || task.state === "unavailable") work.issues.push({ key: `activation:${task.template}`, title: task.title, words: task.blocker?.words ?? task.statusLine, state: "waiting", action: task.blocker?.action ?? null, retry: task.state === "unavailable" ? null : { kind: "activation", taskId: task._id } });
    else if (task.state === "ready_for_review" || task.state === "completed") {
      work.finished = true;
      work.made ??= task.statusLine;
    }
  }
  return work;
}

const join = (a: Work, b: Work): Work => ({ outputs: [...a.outputs, ...b.outputs], running: a.running + b.running, working: a.working || b.working, issues: [...a.issues, ...b.issues], finished: a.finished || b.finished, hadUseful: a.hadUseful || b.hadUseful, line: a.line ?? b.line, lastChangeAt: a.lastChangeAt === null && b.lastChangeAt === null ? null : Math.max(a.lastChangeAt ?? 0, b.lastChangeAt ?? 0), made: b.made ?? a.made });

const READY_ROLE: Record<Exclude<PermissionStatus, never>, OutcomeStatus["readiness"]["state"]> = { ready: "ready", approval_required: "asks_first", setup_required: "blocked", paused: "paused", limit_reached: "blocked", unavailable: "blocked", off: "off" };

const place = (order: readonly string[], kind: string) => (order.includes(kind) ? order.indexOf(kind) : order.length);

/** "Your booking form is ready to review." for one; "3 drafts are ready to review." for more. */
function readyWords(open: Evidence[]): string {
  const drafts = open.filter((row) => row.role === "asset");
  const decisions = open.filter((row) => row.role === "decision");
  if (!drafts.length && decisions.length) return decisions.length === 1 ? `One decision needs you: ${decisions[0].label}.` : `${decisions.length} decisions need you.`;
  if (!drafts.length) return `${open[0].label}: ${open[0].count ?? 0} to look at.`;
  const lead = drafts.length === 1 ? `${drafts[0].label} is ready for review.` : `${drafts.length} drafts are ready for review.`;
  return decisions.length ? `${lead} ${decisions.length} ${decisions.length === 1 ? "decision needs" : "decisions need"} you.` : lead;
}

export type SetupStatus = {
  company: { name: string };
  viewer: { owner: boolean };
  owner: {
    /** none: this company never went through setup. in_progress: started, workspace not opened. entered: working in the workspace. complete: the Owner finished it. */
    state: "none" | "in_progress" | "entered" | "complete";
    step: string | null;
    revision: number | null;
    contextConfirmed: boolean;
    previewCurrent: boolean;
    built: boolean;
    exitedAt: number | null;
    enteredAt: number | null;
    completedAt: number | null;
    /** Whether finishing now would be true: every chosen outcome has verified work, or is set aside. */
    canFinish: boolean;
    /** Chosen outcomes in the way of finishing. The Owner can set the others aside themselves. */
    unfinished: OutcomeId[];
  };
  access: AccessStatus;
  outcomes: OutcomeStatus[];
  counts: {
    agents: { chosen: number; working: number; ready: number; needYou: number; deferred: number };
    drafts: number;
    newDrafts: number;
    reused: number;
    published: number;
    reviewed: number;
    decisions: number;
    decided: number;
    running: number;
    blocked: number;
    failed: number;
  };
  headline: string;
  summary: string;
  next: { label: string; href: string; words: string } | null;
  outdated: boolean;
  lastChangeAt: number | null;
  /** Records a company without setup already has, by outcome. Empty once setup has run. */
  onRecord: { id: OutcomeId; agentName: string; items: { label: string; href: string }[] }[];
};

export async function setupStatusOf(ctx: QueryCtx, company: Doc<"companies">, access: readonly OutcomeAccess[], viewer: Viewer, now: number): Promise<SetupStatus> {
  const owner = viewer.role === "owner";
  const setup = await ctx.db
    .query("companySetups")
    .withIndex("by_company", (q) => q.eq("companyId", company._id))
    .first();
  const snapshot = await snapshotOf(ctx, company, now);
  const plan = await accessStatus(ctx, company, now);

  const priority = setup?.priority ?? null;
  const secondary = setup?.secondary ?? [];
  const deferredIds = new Set((setup?.deferred ?? []).map(outcomeOf));
  const chosen = [...new Set([...(priority ? [priority] : []), ...secondary].map(outcomeOf))];
  const primaryId = priority ? outcomeOf(priority) : null;
  const active: Priority[] = priority ? [priority, ...activeSecondary({ priority, secondary, deferred: setup?.deferred })] : [];

  // The batch setup built, or for a company that only ever started its agents from Home, the newest batch there is.
  const newest = await ctx.db
    .query("activations")
    .withIndex("by_company_started", (q) => q.eq("companyId", company._id))
    .order("desc")
    .first();
  const built = setup?.build?.activationId ? await ctx.db.get(setup.build.activationId) : null;
  const activation = built && built.companyId === company._id ? built : newest;
  const allTasks = activation
    ? await ctx.db
        .query("activationTasks")
        .withIndex("by_activation", (q) => q.eq("activationId", activation._id))
        .take(40)
    : [];
  const tasks = allTasks.filter((task) => task.state !== "canceled");
  const configKinds = new Set(setup?.build?.configure ?? []);
  const config = configKinds.size
    ? await ctx.db
        .query("configOutputs")
        .withIndex("by_company_kind", (q) => q.eq("companyId", company._id))
        .take(OUTPUT_KINDS.length * 2)
    : [];
  const outdated = new Set(outdatedTasks(tasks, snapshot).map((task) => task.template));
  const planned = priority ? planFor(priority, active.slice(1), snapshot, MAX_BATCH_TASKS, setup?.build?.exclude ?? []) : [];
  const room = roomState(tasks);

  const policy = await policyOf(ctx, company);
  const facts = await factsFor(ctx, company, now);

  const outcomes: OutcomeStatus[] = [];
  for (const id of OUTCOME_IDS) {
    const info = OUTCOMES[id];
    const entry = REGISTRY[id];
    const row = access.find((item) => item.id === id);
    const agentName = row?.agentName ?? AGENT_CATALOG[info.agent].name;
    const mine = tasks.filter((task) => task.agent === info.agent);
    const configured = entry.configure.filter((kind) => configKinds.has(kind));
    const work = join(configWork(config, configured), taskWork(mine));
    const seen = new Set<string>();
    const evidence: Evidence[] = [];
    let gone = 0;
    for (const output of work.outputs) {
      const found = await verifyOutput(ctx, company, output, snapshot, viewer);
      if (!found) gone += 1;
      else if (!seen.has(found.key)) {
        seen.add(found.key);
        evidence.push(found);
      }
    }
    evidence.sort((a, b) => place(entry.outputs, a.kind) - place(entry.outputs, b.kind));
    const open = evidence.filter(isOpenWork);
    const settled = evidence.filter(isSettled);
    const isChosen = chosen.includes(id);
    const opens = !row || row.state === "included";
    const failed = work.issues.filter((issue) => issue.state === "failed");
    const waiting = work.issues.filter((issue) => issue.state === "waiting");
    const mineOutdated = mine.some((task) => outdated.has(task.template));

    const base = {
      id,
      title: info.title,
      agent: info.agent as string,
      agentName,
      href: agentHref(id),
      chosen: isChosen,
      primary: id === primaryId,
      access: { state: row?.state ?? ("unavailable" as const), words: row?.words ?? "", planName: row?.plan?.name ?? null },
      evidence,
      running: work.running,
      issues: work.issues,
      outdated: mineOutdated,
      lastChangeAt: work.lastChangeAt,
    };
    const firstOpen = open.find((item) => item.role === "asset") ?? open[0] ?? null;
    const openAction = firstOpen ? { label: firstOpen.role === "decision" ? (firstOpen.fix?.label ?? "Decide") : "Open draft", href: firstOpen.role === "decision" ? (firstOpen.fix?.href ?? firstOpen.href) : firstOpen.href } : null;
    const at = (stage: Stage, words: string, next: OutcomeStatus["next"] = null, retry: Retry | null = null) => ({ ...base, stage, stageWords: STAGE_WORDS[stage], words, next, retry });
    const kept = settled.length + open.length ? ` What it already made is kept.` : "";

    const made = (): Omit<OutcomeStatus, "readiness"> => {
      if (deferredIds.has(id) && isChosen) return at("deferred", `You set this aside.${kept} Nothing new is prepared until you take it up again.`, { label: "Take it up again", href: "/app/setup?step=outcome" });
      if (row && !opens && row.state === "paused") return at("paused", `${agentName} is paused, so nothing new is prepared.${kept}`, { label: `Resume ${agentName}`, href: "/app/settings/agents" });
      if (row && !opens) {
        const none = row.state === "waitlist" || row.state === "unavailable";
        return at(none ? "unavailable" : "needs_plan", none ? `${row.words}${kept}` : `${agentName} needs ${row.plan?.name ?? "a plan"}.${kept} You can preview it before choosing.`, none ? null : { label: "Compare plans", href: isChosen ? "/app/setup?step=build" : "/app/settings/billing" });
      }
      if (snapshot.stopped && isChosen) return at("paused", `All agents are stopped, so nothing is prepared.${kept}`, { label: "Open agent controls", href: "/app/settings/agents" });
      if (open.length) {
        const ready = at("ready_for_review", readyWords(open), openAction, failed[0]?.retry ?? null);
        // Something to decide isn't a draft to review, and doesn't say it is.
        return open.some((item) => item.role === "asset") ? ready : { ...ready, stageWords: open.length === 1 ? "Decision for you" : "Decisions for you" };
      }
      if (work.running) return at(work.working ? "processing" : "queued", work.line ?? (work.working ? `${agentName} is preparing this now.` : `${agentName} is next in line.`));
      if (settled.length) return at("done", settled.length === 1 ? `${settled[0].label} is ${settled[0].state === "published" ? "live" : settled[0].state === "reviewed" ? "reviewed" : "decided"}.` : `${settled.length} items are published, reviewed or decided.`, { label: `Open ${agentName}`, href: agentHref(id) });
      if (failed.length) return at("failed", failed[0].words, null, failed[0].retry);
      if (waiting.length) {
        const connection = mine.some((task) => task.state === "waiting_connection");
        return at(connection ? "awaiting_connection" : "awaiting_input", waiting[0].words, waiting[0].action, waiting[0].retry);
      }
      if (gone && work.hadUseful) {
        const again = mine.find((task) => task.state === "ready_for_review" || task.state === "completed");
        const kind = configured[0];
        return at("removed", "What it made was deleted, archived or closed. It can be prepared again.", null, again ? { kind: "activation", taskId: again._id } : kind ? { kind: "configure", outputKind: kind } : null);
      }
      if (work.finished) return at("checked", work.made ?? "Checked. Nothing needs you right now.", { label: `Open ${agentName}`, href: agentHref(id) });
      if (!isChosen) return at("not_chosen", `${agentName} can help with this whenever you choose it.`);
      if (!setup?.build) return at("planned", `${agentName} starts once you build your workspace.`);
      const blocked = planned.find((task) => task.agent === info.agent && task.blocker);
      if (blocked?.blocker) return at("awaiting_input", blocked.blocker.words, blocked.blocker.action);
      if (room === "full") return at("no_room", `This setup already holds all the work one round can. Start ${agentName} from its own page.`, { label: `Open ${agentName}`, href: agentHref(id) });
      if (room === "next_round") return at("queued", `${agentName} starts as soon as the work ahead of it finishes.`);
      return at("planned", `You added this after your workspace was built. Update your workspace and ${agentName} starts.`, { label: "Update my workspace", href: "/app/setup?step=result" });
    };

    // What it may do next, by the same check its sending path makes. Preparing drafts never needs this.
    const def = actionDef(entry.permissions[0]);
    const snap = def ? policy.permissions.find((item) => item.action === def.key) : undefined;
    let readiness: OutcomeStatus["readiness"] = { state: "off", label: "", words: "", next: null };
    if (row && !opens && row.state !== "paused") readiness = { state: "no_plan", label: def?.label ?? "", words: `${agentName} can't act until your plan includes it.`, next: null };
    else if (def && snap) {
      const now_ = await effective(ctx, def, snap, facts);
      readiness = { state: snapshot.stopped ? "paused" : READY_ROLE[now_.status], label: def.label, words: snapshot.stopped ? "All agents are stopped." : now_.reason, next: now_.next };
    }
    outcomes.push({ ...made(), readiness });
  }

  const mineOnly = outcomes.filter((row) => row.chosen);
  // Counted once per record: a booking form two outcomes use is one booking form.
  const unique = new Map<string, Evidence>();
  for (const row of mineOnly.length ? mineOnly : outcomes) for (const item of row.evidence) if (!unique.has(item.key)) unique.set(item.key, item);
  const all = [...unique.values()];
  const drafts = all.filter((row) => row.role === "asset" && row.state === "draft");
  const decisions = all.filter((row) => row.role === "decision" && row.state === "decision");
  const activeRows = mineOnly.filter((row) => row.stage !== "deferred");
  const needYou = (row: OutcomeStatus) => ["awaiting_input", "awaiting_connection", "failed", "removed", "paused", "needs_plan"].includes(row.stage);
  const counts: SetupStatus["counts"] = {
    agents: { chosen: mineOnly.length, working: activeRows.filter((row) => row.running > 0).length, ready: activeRows.filter((row) => row.stage === "ready_for_review").length, needYou: activeRows.filter(needYou).length, deferred: mineOnly.length - activeRows.length },
    drafts: drafts.length,
    newDrafts: drafts.filter((row) => row.made === "new").length,
    reused: drafts.filter((row) => row.made === "existing").length,
    published: all.filter((row) => row.state === "published").length,
    reviewed: all.filter((row) => row.state === "reviewed").length,
    decisions: decisions.length,
    decided: all.filter((row) => row.state === "decided").length,
    running: activeRows.reduce((sum, row) => sum + row.running, 0),
    blocked: activeRows.reduce((sum, row) => sum + row.issues.filter((issue) => issue.state === "waiting").length, 0),
    failed: activeRows.reduce((sum, row) => sum + row.issues.filter((issue) => issue.state === "failed").length, 0),
  };

  const isBuilt = Boolean(setup?.build);
  const verifiedWork = (row: OutcomeStatus) => row.stage === "ready_for_review" || row.stage === "done" || row.stage === "checked";
  const unfinished = activeRows.filter((row) => !verifiedWork(row) || row.running > 0).map((row) => row.id);
  const canFinish = isBuilt && activeRows.length > 0 && unfinished.length === 0;
  const state: SetupStatus["owner"]["state"] = !setup ? "none" : setup.milestones.completedAt !== undefined ? "complete" : setup.status === "entered" ? "entered" : "in_progress";
  const lead = activeRows.find((row) => row.primary);
  const ordered = [...(lead ? [lead] : []), ...activeRows.filter((row) => row !== lead)];
  const firstReady = ordered.find((row) => row.stage === "ready_for_review");
  const usable = drafts.length + decisions.length;

  const summary = !setup
    ? plan.words
    : !isBuilt
      ? "Your answers are saved. Nothing has been prepared yet."
      : countWords({ assets: drafts.length, decisions: decisions.length, waiting: ordered.filter((row) => row.stage === "awaiting_input" || row.stage === "awaiting_connection").length, failed: counts.failed, running: counts.running });
  const headline = !setup
    ? `Review ${company.name}'s setup`
    : !isBuilt
      ? priority
        ? "Your workspace isn't built yet"
        : "Choose what you'd like help with"
      : usable
        ? `${shortName(company.name)}: ${countWords({ assets: drafts.length, decisions: decisions.length })}`
        : counts.running
          ? `Your team is preparing work for ${shortName(company.name)}`
          : activeRows.length && activeRows.every((row) => row.stage === "done" || row.stage === "checked")
            ? "You're caught up"
            : "Your team needs something from you";

  // One recommended step: something finished to look at, the outcome they put first; then whatever stands in the way of it.
  const stuck = ordered.find((row) => row.next && needYou(row));
  const failedRow = ordered.find((row) => row.stage === "failed" || row.stage === "removed");
  const next: SetupStatus["next"] = !setup
    ? null
    : !isBuilt
      ? { label: priority ? "Continue setup" : "Choose what to start with", href: `/app/setup?step=${priority ? normalizeStep(setup.step) : "outcome"}`, words: "Your answers are saved." }
      : firstReady?.next
        ? { ...firstReady.next, label: firstReady.evidence.some((row) => row.role === "asset" && row.state === "draft") ? `Review ${firstReady.agentName}'s draft` : firstReady.next.label, words: firstReady.words }
        : stuck
          ? { ...stuck.next!, words: stuck.words }
          : failedRow
            ? { label: "See what to retry", href: "/app/setup?step=result", words: failedRow.words }
            : null;

  const records = onRecord(snapshot);
  return {
    company: { name: company.name },
    viewer: { owner },
    owner: {
      state,
      step: setup ? normalizeStep(setup.step) : null,
      revision: setup?.revision ?? null,
      contextConfirmed: setup?.milestones.contextConfirmedAt !== undefined,
      previewCurrent: Boolean(setup?.preview && setup.preview.revision === setup.revision && setup.preview.expiresAt > now),
      built: isBuilt,
      exitedAt: setup?.milestones.exitedAt ?? null,
      enteredAt: setup?.milestones.enteredAt ?? null,
      completedAt: setup?.milestones.completedAt ?? null,
      canFinish,
      unfinished,
    },
    access: plan,
    outcomes,
    counts,
    headline,
    summary,
    next: owner ? next : null,
    outdated: outdated.size > 0,
    lastChangeAt: outcomes.reduce<number | null>((max, row) => (row.lastChangeAt !== null && row.lastChangeAt > (max ?? 0) ? row.lastChangeAt : max), null),
    onRecord: OUTCOME_IDS.filter((id) => records[id].length > 0 && (id !== "recruiter" || mayOpen(viewer, "hiring_role"))).map((id) => ({ id, agentName: AGENT_CATALOG[OUTCOMES[id].agent].name, items: records[id] })),
  };
}
