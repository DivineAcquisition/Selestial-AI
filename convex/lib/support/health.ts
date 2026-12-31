/**
 * Account health (docs/support/00-architecture.md, Phase 2): how each part of a company's Selestial set-up
 * stands, read from what Selestial already recorded. Nothing here calls a provider. "Check again"
 * (convex/supportHealth.ts) asks a provider once through the same work the scheduled checks use, and the row
 * changes when that work writes its result.
 *
 * Every row says when its facts were last confirmed (`checkedAt`) and whether that is older than it should be
 * (`stale`), so a person never takes an old reading for a current one. Rows are built from a fixed list of
 * fields per area: no message content, customer records, credentials or tokens are read.
 *
 * Detail depends on who is looking:
 *  - "owner": everything the company may see.
 *  - "manager": the same, except billing amounts and invoices (Managers have no billing authority).
 *  - "staff": Selestial's support team, for one company in the staff queue: the owner's view plus incidents
 *    that have no owner card (billing and platform kinds), with internal state words.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { accountFor, billingState, planEnded, verifiedPlan } from "../billing/access";
import { AGENT_CATALOG } from "../billing/catalog";
import { KIND_LABELS } from "../operations/catalog";
import { stateWords } from "../operations/incidents";
import { ownerCard } from "../operations/owner";
import type { Area } from "./requestCatalog";

type Ctx = QueryCtx | MutationCtx;

export const HEALTH_KEYS = ["email", "texting", "apps", "imports", "billing", "agents", "setup"] as const;
export type HealthKey = (typeof HEALTH_KEYS)[number];

/** good: working. working: under way, nothing to do. attention: someone should look. problem: something is stopped. neutral: not set up. */
export type Tone = "good" | "working" | "attention" | "problem" | "neutral";
export type Detail = "owner" | "manager" | "staff";

/**
 * What a part's own records say is wrong, as a fixed code, so a screen can say it in fixed words and never has to
 * read the sentences below to tell a rejected registration from one still in review. Null when the part is healthy,
 * not set up or under way. Open incidents don't change it: they have their own cards (`issues`).
 */
export const FINDINGS = [
  "email_reconnect",
  "email_unreadable",
  "email_stale",
  "email_retrying",
  "texting_rejected",
  "texting_interrupted",
  "texting_needs_you",
  "texting_failed",
  "texting_stale",
  "apps_reconnect",
  "apps_unfinished",
  "import_stopped",
  "import_decisions",
  "account_locked",
  "plan_ended",
  "payment_failed",
  "credits_out",
  "plan_ending",
  "credits_low",
  "messaging_funds",
  "billing_unread",
  "work_failed",
  "work_blocked",
  "agents_paused",
] as const;
export type Finding = (typeof FINDINGS)[number];

export type HealthIssue = { title: string; affected: string; href: string | null; state: string };

export type HealthRow = {
  key: HealthKey;
  label: string;
  tone: Tone;
  summary: string;
  finding: Finding | null;
  /** Short facts, one per line: which inbox, which step, what the provider said (in words meant for a person). */
  details: string[];
  /** Open problems Selestial's own checks found for this part (incidents), as the company sees them. */
  issues: HealthIssue[];
  /** When the facts above were last confirmed with the provider or by Selestial's own check. Null: never. */
  checkedAt: number | null;
  /** The facts are older than they should be for this part. */
  stale: boolean;
  /** Where it is fixed or set up, and the words on that link. */
  fix: { label: string; href: string } | null;
  /** The help library guide for this part (lib/tutorials/library.ts). */
  guide: string | null;
  /** "Check again" can ask the provider for this part, for this viewer. */
  canCheck: boolean;
  /** Why "Check again" isn't offered, when it isn't, in a sentence. */
  noCheck: string | null;
};

export const HEALTH_LABELS: Record<HealthKey, string> = {
  email: "Email connection",
  texting: "Phone and texting",
  apps: "Other connected apps",
  imports: "Importing records",
  billing: "Plan and billing",
  agents: "Agents",
  setup: "Setup",
};

const GUIDES: Record<HealthKey, string | null> = {
  email: "help-connect-email",
  texting: "help-phone-messaging",
  apps: "help-connection-problems",
  imports: "help-import-records",
  billing: "help-manage-subscription",
  agents: "help-agent-controls",
  setup: "help-activate-first-agent",
};

/** Which parts of the account a Help & Support area is about: what a request in that area carries. */
export const AREA_HEALTH: Record<Area, HealthKey[]> = {
  recruiter: ["agents", "email"],
  sales: ["agents", "texting"],
  dispatch: ["agents", "texting"],
  retention: ["agents"],
  quality: ["agents"],
  care: ["agents", "email", "texting"],
  email_connection: ["email"],
  phone_texting: ["texting"],
  imports: ["imports"],
  services_pricing: [],
  clients_properties: [],
  cleaners: [],
  calendar: ["apps"],
  agreements: [],
  finance: ["apps"],
  billing_plan: ["billing"],
  team_access: [],
  developer_access: ["billing"],
  other: [],
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How old a reading may be before it is called out. Each matches how often Selestial checks it on its own. */
export const STALE_AFTER: Record<HealthKey, number> = {
  // Inboxes are read every 10 minutes.
  email: 2 * HOUR,
  // An active campaign is checked daily; registration in progress every 30 minutes (the operations check flags 12 hours).
  texting: 36 * HOUR,
  apps: 2 * DAY,
  imports: Infinity,
  // Billing syncs every few minutes while active.
  billing: DAY,
  agents: Infinity,
  setup: Infinity,
};

const TONE_RANK: Record<Tone, number> = { neutral: 0, good: 1, working: 2, attention: 3, problem: 4 };
export function worse(a: Tone, b: Tone): Tone {
  return TONE_RANK[b] > TONE_RANK[a] ? b : a;
}

function row(key: HealthKey, parts: Partial<HealthRow> & Pick<HealthRow, "tone" | "summary">): HealthRow {
  return { key, label: HEALTH_LABELS[key], finding: null, details: [], issues: [], checkedAt: null, stale: false, fix: null, guide: GUIDES[key], canCheck: false, noCheck: null, ...parts };
}

function latest(values: (number | undefined | null)[]): number | null {
  const real = values.filter((value): value is number => typeof value === "number" && value > 0);
  return real.length ? Math.max(...real) : null;
}

// ── Each part ──────────────────────────────────────────────────────────────────────────────────────

const MAILBOX_WORDS: Record<Doc<"mailboxConnections">["status"], string> = { connected: "Connected", expired: "Reconnect needed", error: "Not answering", disconnected: "Disconnected" };
const PROVIDER_WORDS: Record<Doc<"mailboxConnections">["provider"], string> = { gmail: "Gmail", microsoft: "Outlook", mock: "Test inbox" };

async function email(ctx: Ctx, companyId: Id<"companies">, now: number): Promise<HealthRow> {
  const all = await ctx.db
    .query("mailboxConnections")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(20);
  const inboxes = all.filter((inbox) => inbox.provider !== "mock" && inbox.status !== "disconnected");
  const fix = { label: "Open email connections", href: "/app/settings/integrations?tool=gmail" };
  if (!inboxes.length) return row("email", { tone: "neutral", summary: "No inbox is connected.", fix: { label: "Connect email", href: fix.href }, noCheck: "Connect an inbox first." });
  let tone: Tone = "good";
  const details: string[] = [];
  for (const inbox of inboxes) {
    const state = inbox.status === "connected" && inbox.failures > 0 ? `Connected, ${inbox.failures} recent read${inbox.failures === 1 ? "" : "s"} failed` : MAILBOX_WORDS[inbox.status];
    details.push(`${PROVIDER_WORDS[inbox.provider]} · ${inbox.address}: ${state}${inbox.problem && inbox.status !== "connected" ? `. ${inbox.problem}` : ""}`);
    tone = worse(tone, inbox.status === "expired" || inbox.status === "error" ? "problem" : inbox.failures > 0 ? "attention" : "good");
  }
  const reading = inboxes.filter((inbox) => inbox.status === "connected" || inbox.status === "error");
  const checkedAt = latest(reading.map((inbox) => inbox.lastSyncAt));
  const stale = reading.length > 0 && (checkedAt === null || now - checkedAt > STALE_AFTER.email);
  if (stale) tone = worse(tone, "attention");
  const expired = inboxes.filter((inbox) => inbox.status === "expired").length;
  const summary =
    tone === "problem"
      ? expired
        ? `${expired === 1 ? "An inbox needs" : `${expired} inboxes need`} reconnecting. Agents can't read new mail there.`
        : "Selestial can't read an inbox right now."
      : tone === "attention"
        ? stale
          ? "Connected, but not read recently."
          : "Connected. Some recent reads failed and are being tried again."
        : `${inboxes.length === 1 ? "Your inbox is" : `All ${inboxes.length} inboxes are`} connected.`;
  return row("email", {
    tone,
    summary,
    finding: tone === "problem" ? (expired ? "email_reconnect" : "email_unreadable") : tone === "attention" ? (stale ? "email_stale" : "email_retrying") : null,
    details,
    checkedAt,
    stale,
    fix: expired ? { label: "Reconnect", href: fix.href } : fix,
    canCheck: reading.length > 0,
    noCheck: reading.length ? null : "An inbox that needs reconnecting can't be read until it is reconnected.",
  });
}

/** The first detail of a registration that wasn't approved, when nobody recorded why. Said, never guessed at. */
export const NO_REASON = "No reason was recorded.";

const IN_PROGRESS = new Set(["requested", "approved", "provisioning", "waiting_on_carriers"]);

async function texting(ctx: Ctx, companyId: Id<"companies">, now: number): Promise<HealthRow> {
  const request = await ctx.db
    .query("textingRequests")
    .withIndex("by_company_requested", (q) => q.eq("companyId", companyId))
    .order("desc")
    .first();
  const fix = { label: "Open texting", href: "/app/texting" };
  if (!request || request.status === "cancelled" || request.status === "released") return row("texting", { tone: "neutral", summary: "Texting isn't set up.", fix: { label: "Set up texting", href: "/app/texting" }, noCheck: "Texting isn't set up." });
  const checkedAt = latest([request.lastCheckedAt, request.activeAt]);
  const number = request.phoneNumber ? [`Number: ${request.phoneNumber}`] : [];
  if (request.status === "active") {
    const stale = checkedAt === null || now - checkedAt > STALE_AFTER.texting;
    return row("texting", { tone: stale ? "attention" : "good", summary: stale ? "Texting is on, but its registration wasn't checked recently." : "Texting is on.", finding: stale ? "texting_stale" : null, details: number, checkedAt, stale, fix, canCheck: Boolean(request.campaignId), noCheck: request.campaignId ? null : "Selestial has no carrier registration to check for this number." });
  }
  const notChecked = "Selestial checks registrations in progress with the carriers every 30 minutes on its own.";
  if (IN_PROGRESS.has(request.status)) {
    const stale = request.status === "waiting_on_carriers" && (checkedAt === null || now - checkedAt > 12 * HOUR);
    return row("texting", {
      tone: stale ? "attention" : "working",
      summary: stale ? "Registration is waiting on the carriers and hasn't been checked recently." : "Registration is in progress.",
      finding: stale ? "texting_stale" : null,
      details: [...(request.step ? [request.step] : []), ...number],
      checkedAt,
      stale,
      fix: { label: "See progress", href: "/app/texting?step=progress" },
      noCheck: notChecked,
    });
  }
  if (request.status === "needs_you") return row("texting", { tone: "attention", summary: "Registration needs something from you.", finding: "texting_needs_you", details: [request.needs?.words ?? request.problem ?? "Open texting to see what's needed.", ...number], checkedAt, fix: { label: "Finish registration", href: "/app/texting" }, noCheck: notChecked });
  if (request.status === "interrupted") return row("texting", { tone: "problem", summary: "The carriers paused texting for this number.", finding: "texting_interrupted", details: [...(request.problem ? [request.problem] : []), ...number], checkedAt, fix: { label: "See progress", href: "/app/texting?step=progress" }, canCheck: Boolean(request.campaignId) });
  if (request.status === "rejected") return row("texting", { tone: "problem", summary: "Registration wasn't approved.", finding: "texting_rejected", details: [request.note?.trim() ? `Reason: ${request.note.trim()}` : NO_REASON, ...(request.problem ? [request.problem] : [])], checkedAt, fix, noCheck: "A decision on a registration isn't checked again; Selestial's team can help with a new one." });
  return row("texting", { tone: "problem", summary: "Registration stopped with a problem. Selestial's team has been told.", finding: "texting_failed", details: request.problem ? [request.problem] : [], checkedAt, fix, noCheck: "Selestial's team picks this up; checking again won't change it." });
}

async function apps(ctx: Ctx, companyId: Id<"companies">, now: number): Promise<HealthRow> {
  const details: string[] = [];
  let tone: Tone = "neutral";
  const checked: (number | undefined)[] = [];
  let canCheck = false;
  const google = (await ctx.db.query("googleConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).take(10)).filter((c) => c.status !== "disconnected");
  for (const connection of google) {
    details.push(`Google${connection.feature ? ` (${connection.feature.replace(/_/g, " ")})` : ""}: ${connection.status === "connected" ? "Connected" : "Reconnect needed"}`);
    tone = worse(tone, connection.status === "connected" ? "good" : "problem");
    checked.push(connection.lastRefreshAt);
  }
  const quickbooks = (await ctx.db.query("quickbooksConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).take(3)).filter((c) => c.status !== "disconnected");
  for (const connection of quickbooks) {
    details.push(`QuickBooks: ${connection.status === "connected" ? "Connected" : "Reconnect needed"}`);
    tone = worse(tone, connection.status === "connected" ? "good" : "problem");
    canCheck = true;
  }
  const connectors = (await ctx.db.query("connectorConnections").withIndex("by_company_system", (q) => q.eq("companyId", companyId)).take(5)).filter((c) => c.status !== "disconnected");
  for (const connection of connectors) {
    const name = connection.system === "housecall_pro" ? "Housecall Pro" : "Jobber";
    details.push(`${name}: ${connection.status === "connected" ? "Connected" : connection.status === "checking" ? "Being checked" : "Reconnect needed"}`);
    tone = worse(tone, connection.status === "connected" ? "good" : connection.status === "checking" ? "working" : "problem");
    checked.push(connection.lastReadAt);
  }
  const quo = (await ctx.db.query("quoConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).take(3)).filter((c) => c.status !== "disconnected");
  for (const connection of quo) {
    details.push(`Quo: ${connection.status === "ready" ? "Connected" : connection.status === "degraded" ? "Not working fully" : "Setup not finished"}`);
    tone = worse(tone, connection.status === "ready" ? "good" : connection.status === "degraded" ? "problem" : "attention");
    canCheck = true;
  }
  if (!details.length) return row("apps", { tone: "neutral", summary: "No other apps are connected.", fix: { label: "Open connected apps", href: "/app/settings/integrations" }, noCheck: "Nothing to check." });
  const checkedAt = latest(checked);
  return row("apps", {
    tone,
    summary: tone === "problem" ? "A connected app needs attention." : tone === "attention" ? "A connected app isn't fully set up." : "Your connected apps are working.",
    finding: tone === "problem" ? "apps_reconnect" : tone === "attention" ? "apps_unfinished" : null,
    details,
    checkedAt,
    stale: checkedAt !== null && now - checkedAt > STALE_AFTER.apps,
    fix: { label: "Open connected apps", href: "/app/settings/integrations" },
    canCheck,
    noCheck: canCheck ? null : "Google and Jobber or Housecall Pro are checked each time Selestial uses them.",
  });
}

/** States a migration row can be in that need the owner (lib/migration ROW_STATES). */
const NEEDS_DECISION = new Set(["error", "review", "held", "duplicate"]);

async function imports(ctx: Ctx, companyId: Id<"companies">): Promise<HealthRow> {
  const migration = await ctx.db
    .query("migrations")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .order("desc")
    .first();
  const fix = { label: "Open your import", href: "/app/migration" };
  if (!migration) return row("imports", { tone: "neutral", summary: "No import has been started.", fix: { label: "Bring in your records", href: "/app/migration" }, noCheck: "No import to check." });
  const run = await ctx.db
    .query("migrationRuns")
    .withIndex("by_migration", (q) => q.eq("migrationId", migration._id))
    .order("desc")
    .first();
  let waiting = 0;
  for (const states of Object.values(migration.summary ?? {})) for (const [state, count] of Object.entries(states)) if (NEEDS_DECISION.has(state)) waiting += count;
  const details = [...(waiting ? [`${waiting} record${waiting === 1 ? "" : "s"} need${waiting === 1 ? "s" : ""} a decision`] : []), ...migration.notes.filter((note) => note.tone === "attention").slice(0, 3).map((note) => note.words)];
  if (run?.status === "failed") return row("imports", { tone: "problem", summary: "The last import run stopped before it finished.", finding: "import_stopped", details: [...(run.problem ? [run.problem] : []), ...details], checkedAt: run.finishedAt ?? run.startedAt, fix, noCheck: "Open the import to start it again; nothing is imported twice." });
  if (migration.status === "importing") return row("imports", { tone: "working", summary: "Your import is running.", details, checkedAt: run?.startedAt ?? migration.updatedAt, fix, noCheck: "It's running now." });
  if (migration.status === "open") {
    const checking = migration.checking !== undefined;
    return row("imports", {
      tone: waiting ? "attention" : "working",
      summary: waiting ? "Your import is waiting on a few decisions." : "Your import is being prepared.",
      finding: waiting ? "import_decisions" : null,
      details: [...(migration.dirty ? ["Changed since it was last checked."] : []), ...details],
      checkedAt: migration.checkedAt ?? null,
      stale: migration.dirty,
      fix,
      canCheck: !checking,
      noCheck: checking ? "A check is running now." : null,
    });
  }
  return row("imports", { tone: waiting ? "attention" : "good", summary: migration.status === "released" ? "Your records are imported and in use." : "Your records are imported and being verified.", finding: waiting ? "import_decisions" : null, details, checkedAt: run?.finishedAt ?? migration.updatedAt, fix, noCheck: "The import is finished." });
}

async function billing(ctx: Ctx, company: Doc<"companies">, detail: Detail, now: number): Promise<HealthRow> {
  const fix = { label: "Open Plan & usage", href: "/app/settings/billing" };
  const ownerOnly = "Only the Owner can refresh billing.";
  if (company.billingLockedAt !== undefined) {
    return row("billing", { tone: "problem", summary: "The account is locked for an unpaid invoice.", finding: "account_locked", details: detail === "manager" ? ["The Owner can see the invoice and pay it."] : ["Paying the invoice unlocks the account. Selestial checks with Stripe again when you press Check again."], checkedAt: company.billingLockedAt, fix, canCheck: detail !== "manager", noCheck: detail === "manager" ? ownerOnly : null });
  }
  const state = billingState();
  if (!state.connected) return row("billing", { tone: "neutral", summary: "Billing isn't connected on this deployment.", noCheck: "Billing isn't connected here." });
  const account = await accountFor(ctx, company._id, state.env);
  const plan = verifiedPlan(company);
  if (!account) return row("billing", { tone: "neutral", summary: plan ? "Your plan is active. Billing details haven't been read yet." : "No plan has been chosen yet.", fix, canCheck: detail !== "manager", noCheck: detail === "manager" ? ownerOnly : null });
  let tone: Tone = plan ? "good" : "neutral";
  let summary = plan ? "Your plan is active." : "No plan is active.";
  const details: string[] = [];
  let finding: Finding | null = null;
  // The worst thing found names the row; between two as bad as each other, the first.
  const found = (at: Tone, code: Finding) => {
    if (finding === null || TONE_RANK[at] > TONE_RANK[tone]) finding = code;
    tone = worse(tone, at);
  };
  if (!plan && (await planEnded(ctx, company))) {
    found("problem", "plan_ended");
    summary = "Your subscription has ended. Agents keep what arrives but take no steps.";
  }
  if (account.subscription.pastDue) {
    found("problem", "payment_failed");
    // As the summary: a failed payment is what to act on, even once it has ended the plan.
    finding = "payment_failed";
    summary = "A payment failed. Update the payment method to keep the plan.";
  } else if (account.subscription.endsAt) {
    found("attention", "plan_ending");
    details.push(`The plan is set to end on ${new Date(account.subscription.endsAt).toISOString().slice(0, 10)}.`);
  }
  if (account.credits) {
    if (account.credits.remaining <= 0) {
      found("problem", "credits_out");
      details.push("No credits left: agents pause paid work until credits are added or the next period starts.");
    } else if (account.credits.granted > 0 && account.credits.remaining / account.credits.granted < 0.1) {
      found("attention", "credits_low");
      details.push("Credits are running low.");
    }
    if (detail !== "manager") details.push(`${account.credits.remaining.toLocaleString("en-US")} of ${account.credits.granted.toLocaleString("en-US")} credits left this period.`);
  }
  const messaging = account.notices.filter((notice) => notice.kind.startsWith("messaging_"));
  if (messaging.length) {
    found("attention", "messaging_funds");
    details.push(...(detail === "manager" ? ["Texting and calling funds need the Owner's attention."] : messaging.slice(-2).map((notice) => notice.text)));
  }
  if (account.syncProblem) {
    found("attention", "billing_unread");
    details.push("The last refresh from billing didn't finish.");
  }
  const stale = now - account.syncedAt > STALE_AFTER.billing;
  if (detail === "manager" && tone !== "good") details.push("The Owner sees the details in Plan & usage.");
  return row("billing", { tone, summary, finding, details, checkedAt: account.syncedAt, stale, fix: detail === "manager" ? null : fix, canCheck: detail !== "manager", noCheck: detail === "manager" ? ownerOnly : null });
}

async function agents(ctx: Ctx, company: Doc<"companies">, now: number): Promise<HealthRow> {
  const fix = { label: "Open agent controls", href: "/app/settings/agents" };
  const noCheck = "Agents report their own progress as they work.";
  const activation = await ctx.db
    .query("activations")
    .withIndex("by_company_started", (q) => q.eq("companyId", company._id))
    .order("desc")
    .first();
  const paused = company.pausedAgents.map((agent) => AGENT_CATALOG[agent]?.name ?? agent);
  const recent = now - 14 * DAY;
  // Newest failures first, by when they failed: a failed task keeps the run time it had (activation.ts finishTask).
  const failed = await ctx.db
    .query("activationTasks")
    .withIndex("by_company_state_updated", (q) => q.eq("companyId", company._id).eq("state", "failed").gte("updatedAt", recent))
    .order("desc")
    .take(20);
  const blocked: Doc<"activationTasks">[] = [];
  for (const state of ["waiting_info", "waiting_connection"] as const) blocked.push(...(await ctx.db.query("activationTasks").withIndex("by_company_state", (q) => q.eq("companyId", company._id).eq("state", state)).take(20)));
  if (!activation && !paused.length) return row("agents", { tone: "neutral", summary: "No agents have been activated yet.", fix: { label: "Activate your first agent", href: "/app/first-work" }, noCheck });
  let tone: Tone = "good";
  const details: string[] = [];
  if (failed.length) {
    tone = "problem";
    details.push(...failed.slice(0, 4).map((task) => `${AGENT_CATALOG[task.agent]?.name ?? task.agent}: ${task.title}. ${task.statusLine}`));
  }
  if (blocked.length) {
    tone = worse(tone, "attention");
    details.push(...blocked.slice(0, 4).map((task) => `${AGENT_CATALOG[task.agent]?.name ?? task.agent}: ${task.blocker?.words ?? task.statusLine}`));
  }
  if (paused.length) {
    tone = worse(tone, "attention");
    details.push(`Paused: ${paused.join(", ")}.`);
  }
  const summary = failed.length ? `${failed.length === 1 ? "A piece of agent work" : `${failed.length} pieces of agent work`} failed.` : blocked.length ? "Some agent work is waiting on you." : paused.length ? "Some agents are paused." : "Your agents are working normally.";
  const first = blocked.find((task) => task.blocker)?.blocker?.action;
  return row("agents", { tone, summary, finding: failed.length ? "work_failed" : blocked.length ? "work_blocked" : paused.length ? "agents_paused" : null, details, checkedAt: latest([...failed, ...blocked].map((task) => task.updatedAt)) ?? activation?.startedAt ?? null, fix: first ? { label: first.label, href: first.href } : failed.length ? { label: "See agent work", href: "/app/first-work" } : fix, noCheck });
}

async function setup(ctx: Ctx, companyId: Id<"companies">): Promise<HealthRow> {
  const progress = await ctx.db
    .query("companySetups")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
  const noCheck = "Setup progress updates as you go.";
  if (!progress) return row("setup", { tone: "neutral", summary: "Setup hasn't started.", fix: { label: "Start setup", href: "/app/setup" }, noCheck });
  if (progress.status === "in_progress") return row("setup", { tone: "attention", summary: "Setup isn't finished yet.", fix: { label: "Continue setup", href: "/app/setup" }, checkedAt: progress.milestones.resumedAt ?? progress.milestones.startedAt, noCheck });
  return row("setup", { tone: "good", summary: "Setup is finished.", checkedAt: progress.milestones.enteredAt ?? null, noCheck });
}

// ── Incidents: problems Selestial's own checks found ──────────────────────────────────────────────

/** Which row an incident belongs to. Platform incidents (Selestial's own systems) are staff's only. */
function keyOf(incident: Doc<"incidents">): HealthKey | null {
  if (incident.kind.startsWith("mailbox_")) return "email";
  if (incident.kind.startsWith("texting_")) return "texting";
  if (incident.kind.startsWith("google_") || incident.kind === "quickbooks_reconnect" || incident.kind === "connector_reconnect" || incident.kind === "company_account_stopped") return "apps";
  if (incident.area === "agents") return "agents";
  if (incident.area === "billing") return "billing";
  return null;
}

async function openIncidents(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"incidents">[]> {
  return await ctx.db
    .query("incidents")
    .withIndex("by_company_resolved", (q) => q.eq("companyId", companyId).eq("resolvedAt", 0))
    .order("desc")
    .take(50);
}

function attachIncidents(rows: HealthRow[], incidents: Doc<"incidents">[], detail: Detail) {
  for (const incident of incidents) {
    const key = keyOf(incident);
    const target = key ? rows.find((r) => r.key === key) : undefined;
    if (!target) continue;
    const card = ownerCard(incident);
    if (card) {
      target.issues.push({ title: card.title, affected: card.affected, href: card.action.kind === "link" ? card.action.href : null, state: detail === "staff" ? stateWords(incident.state) : card.done });
      target.tone = worse(target.tone, card.tone === "action" ? "problem" : "attention");
    } else if (detail === "staff") {
      // No owner card (billing reconciliation, for instance): staff see it, the company doesn't.
      target.issues.push({ title: KIND_LABELS[incident.kind], affected: incident.impact, href: null, state: stateWords(incident.state) });
    }
  }
}

/**
 * The account's health, part by part. `keys` limits it to the parts a request is about; the default is all
 * of them. Never more than one indexed read or two per part.
 */
export async function accountHealth(ctx: Ctx, company: Doc<"companies">, detail: Detail, keys: readonly HealthKey[] = HEALTH_KEYS, now = Date.now()): Promise<HealthRow[]> {
  const rows: HealthRow[] = [];
  for (const key of keys) {
    if (key === "email") rows.push(await email(ctx, company._id, now));
    else if (key === "texting") rows.push(await texting(ctx, company._id, now));
    else if (key === "apps") rows.push(await apps(ctx, company._id, now));
    else if (key === "imports") rows.push(await imports(ctx, company._id));
    else if (key === "billing") rows.push(await billing(ctx, company, detail, now));
    else if (key === "agents") rows.push(await agents(ctx, company, now));
    else rows.push(await setup(ctx, company._id));
  }
  attachIncidents(rows, await openIncidents(ctx, company._id), detail);
  return rows;
}

/** The overall word for a set of rows: the worst tone among them. */
export function overallTone(rows: readonly Pick<HealthRow, "tone">[]): Tone {
  return rows.reduce<Tone>((tone, r) => worse(tone, r.tone), "neutral");
}

// ── Snapshots on requests ─────────────────────────────────────────────────────────────────────────

/** What a request keeps of the account's health when it is sent: the rows for its area, as they read then. */
export type Snapshot = { at: number; rows: SnapshotRow[] };
export type SnapshotRow = { key: HealthKey; label: string; tone: Tone; summary: string; details: string[]; issues: string[]; checkedAt: number | null; stale: boolean };

export function snapshotOf(rows: HealthRow[], at: number): Snapshot {
  return {
    at,
    rows: rows.map((r) => ({ key: r.key, label: r.label, tone: r.tone, summary: r.summary, details: r.details.slice(0, 8), issues: r.issues.slice(0, 5).map((issue) => `${issue.title}: ${issue.state}`), checkedAt: r.checkedAt, stale: r.stale })),
  };
}

/** The snapshot a new request in `area` carries, or undefined when the area has no account parts. */
export async function requestSnapshot(ctx: Ctx, company: Doc<"companies">, area: Area, now = Date.now()): Promise<Snapshot | undefined> {
  const keys = AREA_HEALTH[area];
  if (!keys.length) return undefined;
  return snapshotOf(await accountHealth(ctx, company, "owner", keys, now), now);
}

/**
 * A snapshot as one member of the company may see it: the Owner in full, a Manager without billing amounts,
 * Office not at all (it went to Selestial's team only).
 */
export function snapshotFor(snapshot: Snapshot | undefined, role: "owner" | "manager" | "office" | "supervisor"): Snapshot | null {
  if (!snapshot || role === "office" || role === "supervisor") return null;
  if (role === "owner") return snapshot;
  return { at: snapshot.at, rows: snapshot.rows.map((r) => (r.key === "billing" ? { ...r, details: ["The Owner sees billing details in Plan & usage."] } : r)) };
}

/** The Help & Support area an incident is about, so a request opened from its card carries the right status. */
export function incidentArea(incident: Pick<Doc<"incidents">, "kind" | "area" | "provider">): Area {
  if (incident.kind.startsWith("mailbox_")) return "email_connection";
  if (incident.kind.startsWith("texting_")) return "phone_texting";
  if (incident.kind === "quickbooks_reconnect") return "finance";
  if (incident.kind === "company_account_stopped") return incident.provider === "square" ? "finance" : "phone_texting";
  if (incident.kind.startsWith("google_")) return "calendar";
  if (incident.kind === "connector_reconnect") return "imports";
  if (incident.area === "billing") return "billing_plan";
  return "other";
}
