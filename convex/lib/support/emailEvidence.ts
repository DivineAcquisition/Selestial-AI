/**
 * What the email support agent may know about an account (docs/support/00-architecture.md, "Email support agent"): only
 * reads, only this company, only for the member who wrote, and only the fields named here. Each finding becomes a fixed
 * code and a sentence written by code. No customer, applicant, address, file name, message text, provider error, staff note
 * or id ever leaves this file, so nothing here can reach a model or an email.
 *
 * It reads what Selestial already recorded. It never asks a provider: a reading that is old says so instead.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { AGENT_CATALOG } from "../billing/catalog";
import { ownerCard } from "../operations/owner";
import type { Role } from "../roles";
import { runAssistantTool, scrub } from "./assistantTools";
import type { Claim, Evidence, Known, QuestionId, StepId, Topic } from "./emailPolicy";
import { accountHealth, NO_REASON, STALE_AFTER } from "./health";

type Ctx = QueryCtx | MutationCtx;
export type Look = { ctx: Ctx; company: Doc<"companies">; member: Doc<"members">; role: Role; now: number; known: Known; question: string };

const DAY = 24 * 60 * 60_000;

function fact(id: string, label: string, state: string, say: string, rest: Partial<Omit<Evidence, "id" | "label" | "state" | "say">> = {}): Evidence {
  return { id, label, state, say, claims: [], checkedAt: null, stale: false, steps: [], questions: [], ...rest };
}

/** A time in the company's own words, so the answer and the record give the same one. */
export function timeWords(at: number, timezone: string): string {
  const format = (zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));
  try {
    return format(timezone);
  } catch {
    return format("UTC");
  }
}

// ── Texting ──────────────────────────────────────────────────────────────────────────────────────

async function texting(look: Look): Promise<Evidence[]> {
  const [row] = await accountHealth(look.ctx, look.company, look.role === "owner" ? "owner" : "manager", ["texting"], look.now);
  const base = { checkedAt: row.checkedAt, stale: row.stale };
  const id = "texting.registration";
  const label = "Business texting registration";
  // "My number was rejected" can be a sign-in code, choosing a number, or the registration. Asked only when the record doesn't settle it.
  const unclear: QuestionId[] = look.known.says === "rejected" ? ["which_screen"] : ["error_text"];
  switch (row.finding) {
    case "texting_rejected": {
      const reason = row.details[0] && row.details[0] !== NO_REASON ? scrub(row.details[0].replace(/^Reason: /, "")) : null;
      return [
        fact(id, label, "rejected", `Your business texting registration was declined. ${reason ? "The latest update includes a reason." : "The latest update doesn't include a reason."}`, {
          ...base,
          claims: ["rejected"],
          ...(reason ? { cause: reason } : { unknown: "Which part of the registration needs changing." }),
          steps: ["check_texting_notice"],
          questions: reason ? [] : ["notice_reason"],
        }),
      ];
    }
    case "texting_needs_you":
      return [fact(id, label, "needs_answer", "Your business texting registration is waiting for an answer the carriers asked you for.", { ...base, claims: ["waiting"], steps: ["finish_texting"] })];
    case "texting_interrupted":
      return [fact(id, label, "interrupted", "The carriers paused texting for your number, and texts are on hold.", { ...base, claims: ["paused"], unknown: "Why the carriers paused it." })];
    case "texting_failed":
      return [fact(id, label, "stopped", "Your business texting registration stopped with a problem on our side.", { ...base, claims: ["problem", "failed"] })];
    case "texting_stale":
      return [fact(id, label, "not_checked", "Your business texting registration hasn't been checked with the carriers recently, so its current status isn't certain. No decision is recorded.", { ...base, stale: true, unknown: "Its status now.", steps: ["check_health"], questions: unclear })];
  }
  if (row.tone === "good") return [fact(id, label, "active", "Your business texting registration is approved and texting is on.", { ...base, claims: ["approved", "active", "healthy"], steps: ["check_health"], questions: unclear })];
  if (row.tone === "working") return [fact(id, label, "in_review", "Your business texting registration is still being reviewed. No decision is recorded yet.", { ...base, claims: ["in_review"], steps: look.known.says === "rejected" ? [] : ["await_carriers"], questions: look.known.says === "rejected" ? unclear : [] })];
  return [fact(id, label, "not_set_up", "Business texting isn't set up on your account yet.", { ...base, steps: ["finish_texting"], questions: look.known.says === "rejected" ? unclear : [] })];
}

// ── Email ────────────────────────────────────────────────────────────────────────────────────────

const PROVIDER = { gmail: "Gmail", microsoft: "Outlook" } as const;

async function email(look: Look): Promise<Evidence[]> {
  const all = await look.ctx.db
    .query("mailboxConnections")
    .withIndex("by_company", (q) => q.eq("companyId", look.company._id))
    .take(20);
  const connected = all.filter((box) => box.provider !== "mock" && box.status !== "disconnected");
  const boxes = connected.filter((box) => !look.known.provider || box.provider === look.known.provider);
  const named = look.known.provider ? PROVIDER[look.known.provider] : null;
  if (!boxes.length) return [fact("email.connection", "Email connection", "none", named ? `No ${named} inbox is connected to your account.` : "No inbox is connected to your account.", { steps: ["connect_app"], questions: connected.length && !named ? ["which_inbox"] : [] })];
  const worst = ["expired", "error", "connected"].flatMap((status) => boxes.filter((box) => box.status === status))[0];
  const provider = PROVIDER[worst.provider as keyof typeof PROVIDER] ?? "Your";
  const which = boxes.length > 1 ? `One of your ${boxes.length} ${named ?? ""} inboxes`.replace(/ +/g, " ") : `Your ${provider} inbox`;
  const read = worst.lastSyncAt ? `The last successful read was ${timeWords(worst.lastSyncAt, look.company.timezone)}.` : "No successful read is recorded.";
  const kinds = new Set(connected.map((box) => box.provider));
  const questions: QuestionId[] = [...(kinds.size > 1 ? (["which_inbox"] as const) : []), "direction"];
  const base = { checkedAt: worst.lastSyncAt ?? null, stale: worst.status === "connected" && (!worst.lastSyncAt || look.now - worst.lastSyncAt > STALE_AFTER.email) };
  const out = [
    worst.status === "expired"
      ? fact("email.connection", `${provider} connection`, "expired", `${which} needs reconnecting, so Selestial can't read new mail there. ${read} This is about receiving mail, not sending it.`, { ...base, claims: ["reconnect", "problem"], unknown: "Why the connection ended.", steps: ["reconnect_email"] })
      : worst.status === "error"
        ? fact("email.connection", `${provider} connection`, "unreadable", `${which} is connected, but Selestial can't read it right now. ${read}`, { ...base, claims: ["problem", "failed"], unknown: "Why it can't be read.", steps: ["reconnect_email"], questions })
        : worst.failures > 0
          ? fact("email.connection", `${provider} connection`, "retrying", `${which} is connected. Some recent reads failed and Selestial is trying them again. ${read}`, { ...base, claims: ["problem", "failed"], steps: ["check_health"], questions })
          : fact("email.connection", `${provider} connection`, base.stale ? "not_read" : "reading", `${which} is connected. ${read}`, { ...base, claims: ["healthy"], unknown: "What you see on your side.", steps: ["check_health"], questions: [...questions, "error_text"] }),
  ];
  return [...out, ...(await issues(look, "email", (kind) => kind.startsWith("mailbox_")))];
}

// ── Named connections ────────────────────────────────────────────────────────────────────────────

const APP: Record<string, string> = { google_calendar: "Google Calendar", google_drive: "Google Drive", google_sheets: "Google Sheets", google_ads: "Google Ads", quickbooks: "QuickBooks", jobber: "Jobber", housecall_pro: "Housecall Pro", quo: "Quo" };
const FEATURE: Record<string, Doc<"googleConnections">["feature"]> = { google_calendar: "calendar", google_drive: "drive", google_sheets: "sheets", google_ads: "ads" };

/** The state of one named app, from its own connection record: "connected", "reconnect", "unfinished" or "none". */
async function connectionOf(look: Look, app: string): Promise<{ state: "connected" | "reconnect" | "unfinished" | "none"; checkedAt: number | null }> {
  const { ctx, company } = look;
  if (FEATURE[app]) {
    const rows = await ctx.db.query("googleConnections").withIndex("by_company_feature", (q) => q.eq("companyId", company._id).eq("feature", FEATURE[app])).take(5);
    const row = rows.find((item) => item.status !== "disconnected");
    return row ? { state: row.status === "connected" ? "connected" : "reconnect", checkedAt: row.lastRefreshAt ?? null } : { state: "none", checkedAt: null };
  }
  if (app === "quickbooks") {
    const row = (await ctx.db.query("quickbooksConnections").withIndex("by_company", (q) => q.eq("companyId", company._id)).take(3)).find((item) => item.status !== "disconnected");
    return row ? { state: row.status === "connected" ? "connected" : "reconnect", checkedAt: row.lastRefreshAt ?? null } : { state: "none", checkedAt: null };
  }
  if (app === "quo") {
    const row = (await ctx.db.query("quoConnections").withIndex("by_company", (q) => q.eq("companyId", company._id)).take(3)).find((item) => item.status !== "disconnected");
    return row ? { state: row.status === "ready" ? "connected" : row.status === "degraded" ? "reconnect" : "unfinished", checkedAt: null } : { state: "none", checkedAt: null };
  }
  const row = (await ctx.db.query("connectorConnections").withIndex("by_company_system", (q) => q.eq("companyId", company._id)).take(5)).find((item) => item.status !== "disconnected" && item.system === app);
  return row ? { state: row.status === "connected" ? "connected" : row.status === "checking" ? "unfinished" : "reconnect", checkedAt: row.lastReadAt ?? null } : { state: "none", checkedAt: null };
}

async function apps(look: Look, app: string | null): Promise<Evidence[]> {
  if (!app) {
    const found: { app: string; state: string }[] = [];
    for (const name of Object.keys(APP)) {
      const { state } = await connectionOf(look, name);
      if (state === "reconnect" || state === "unfinished") found.push({ app: name, state });
    }
    // Exactly one app in trouble settles which one it is; more, or none, doesn't.
    if (found.length !== 1) return [fact("apps.connections", "Connected apps", found.length ? "several" : "none_found", found.length ? `${found.length} connected apps need a look.` : "None of your connected apps has a recorded problem.", { claims: found.length ? ["problem"] : [], questions: ["which_app"] })];
    return apps(look, found[0].app);
  }
  const { state, checkedAt } = await connectionOf(look, app);
  const name = APP[app];
  const base = { checkedAt, stale: state === "connected" && checkedAt !== null && look.now - checkedAt > STALE_AFTER.apps };
  const row =
    state === "none"
      ? fact(`app.${app}`, name, "none", `${name} isn't connected to your account.`, { ...base, steps: ["connect_app"], questions: ["error_text"] })
      : state === "reconnect"
        ? fact(`app.${app}`, name, "reconnect", `${name} needs reconnecting. This is about your own connection.`, { ...base, claims: ["reconnect", "problem"], unknown: "Why the connection ended.", steps: ["reconnect_app"] })
        : state === "unfinished"
          ? fact(`app.${app}`, name, "unfinished", `The ${name} connection was started but isn't finished.`, { ...base, claims: ["waiting"], steps: ["reconnect_app"], questions: ["error_text"] })
          : fact(`app.${app}`, name, "connected", `${name} is connected, with no recorded problem.`, { ...base, claims: ["healthy"], unknown: "What you see on your side.", steps: ["check_health"], questions: ["error_text"] });
  const kinds = FEATURE[app] ? (kind: string) => kind.startsWith("google_") : app === "quickbooks" ? (kind: string) => kind === "quickbooks_reconnect" : (kind: string) => kind === "connector_reconnect";
  return [row, ...(await issues(look, "apps", kinds))];
}

// ── Issues Selestial itself opened, for this company only ────────────────────────────────────────

async function issues(look: Look, part: string, ofKind: (kind: string) => boolean): Promise<Evidence[]> {
  const open = await look.ctx.db
    .query("incidents")
    .withIndex("by_company_resolved", (q) => q.eq("companyId", look.company._id).eq("resolvedAt", 0))
    .order("desc")
    .take(20);
  const incident = open.find((row) => ofKind(row.kind) && ownerCard(row) !== null);
  if (!incident) return [];
  return [fact(`issue.${part}`, "Open issue", incident.kind, "Selestial noticed this problem too and has it open as an issue on your account.", { claims: ["problem"], checkedAt: incident.lastCheckedAt })];
}

// ── Imports ──────────────────────────────────────────────────────────────────────────────────────

const WAITING = new Set(["error", "review", "held", "duplicate"]);

async function imports(look: Look): Promise<Evidence[]> {
  const migration = await look.ctx.db
    .query("migrations")
    .withIndex("by_company", (q) => q.eq("companyId", look.company._id))
    .order("desc")
    .first();
  const label = "Import";
  if (!migration) return [fact("import.run", label, "none", "No import has been started on your account.", { steps: ["open_guide"], questions: ["what_part"] })];
  const run = await look.ctx.db
    .query("migrationRuns")
    .withIndex("by_migration", (q) => q.eq("migrationId", migration._id))
    .order("desc")
    .first();
  let waiting = 0;
  for (const states of Object.values(migration.summary ?? {})) for (const [state, count] of Object.entries(states)) if (WAITING.has(state)) waiting += count;
  const review = waiting ? `${waiting} ${waiting === 1 ? "record is" : "records are"} waiting for your review.` : null;
  const checkedAt = run?.finishedAt ?? run?.startedAt ?? migration.checkedAt ?? null;
  if (run?.status === "failed") return [fact("import.run", label, waiting ? "stopped_review" : "stopped", `The last import run stopped before it finished.${review ? ` ${review}` : ""}`, { claims: ["failed", "problem"], unknown: "Why it stopped.", checkedAt, steps: waiting ? ["review_import", "restart_import"] : ["restart_import"] })];
  if (migration.status === "importing" || run?.status === "running") {
    const progress = run && run.total > 0 ? ` ${run.done} of ${run.total} records are done.` : "";
    // A run whose worker stopped renewing its lease isn't moving, whatever its status says.
    const still = run !== null && run.leaseUntil < look.now - 10 * 60_000;
    return [fact("import.run", label, still ? "not_moving" : "running", still ? `Your import is marked as running, but it hasn't moved recently.${progress}` : `Your import is running now.${progress}`, { claims: still ? ["problem"] : [], unknown: still ? "Why it isn't moving." : undefined, checkedAt, stale: still, steps: still ? [] : ["check_health"], questions: [] })];
  }
  if (review) return [fact("import.run", label, "review", `Your import isn't stuck on our side: ${review}`, { claims: ["waiting"], checkedAt, stale: migration.dirty, steps: ["review_import"] })];
  if (migration.status === "open") return [fact("import.run", label, "preparing", "Your import is still being prepared and hasn't been started.", { claims: ["waiting"], checkedAt, stale: migration.dirty, steps: ["review_import"], questions: ["error_text"] })];
  return [fact("import.run", label, "finished", "Your last import finished, with nothing waiting for review.", { claims: ["healthy"], checkedAt, steps: ["check_health"], questions: ["error_text"] })];
}

// ── Recruiter's invitations: counts and states, never who ────────────────────────────────────────

async function recruiterInvite(look: Look): Promise<Evidence[]> {
  const { ctx, company, now } = look;
  const label = "Recruiter's invitations";
  const out: Evidence[] = [];
  const paused = company.pausedAgents.includes("recruiter");
  if (paused) out.push(fact("recruiter.paused", "Recruiter", "paused", "Recruiter is paused, so it isn't sending invitations.", { claims: ["paused"], checkedAt: now, steps: ["resume_agent"] }));
  const pending = (
    await ctx.db
      .query("approvals")
      .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", company._id).eq("status", "pending"))
      .take(200)
  ).filter((row) => row.agent === "recruiter" && row.action === "recruiter.send_invitation");
  if (pending.length) out.push(fact("recruiter.approval", label, "waiting_approval", `${pending.length} ${pending.length === 1 ? "invitation is" : "invitations are"} waiting for your approval, so ${pending.length === 1 ? "it hasn't" : "they haven't"} been sent.`, { claims: ["waiting"], checkedAt: now, steps: ["decide_approval"] }));
  const recent = (
    await ctx.db
      .query("messages")
      .withIndex("by_company_queued", (q) => q.eq("companyId", company._id).gte("queuedAt", now - 7 * DAY))
      .order("desc")
      .take(500)
  ).filter((row) => row.purpose === "application_invitation");
  const last = recent[0];
  if (last) {
    const at = (value: number | undefined) => (value ? ` ${timeWords(value, company.timezone)}` : "");
    const state: [string, string, Claim[]] =
      last.status === "delivered"
        ? ["delivered", `The most recent invitation was delivered${at(last.deliveredAt)}.`, ["sent", "delivered"]]
        : last.status === "sent"
          ? ["sent", `The most recent invitation was sent${at(last.sentAt)}. Whether it arrived isn't confirmed.`, ["sent"]]
          : last.status === "queued" || last.status === "held" || last.status === "sending"
            ? ["queued", "The most recent invitation is queued and hasn't been sent yet.", ["queued", "waiting"]]
            : last.status === "unconfirmed"
              ? ["unconfirmed", "It isn't confirmed whether the most recent invitation went out.", ["problem"]]
              : ["failed", "The most recent invitation failed and wasn't sent.", ["failed", "problem"]];
    out.push(fact("recruiter.message", label, state[0], state[1], { claims: state[2], checkedAt: last.deliveredAt ?? last.sentAt ?? last.queuedAt ?? null, ...(state[0] === "failed" ? { unknown: "Why it failed." } : {}), steps: out.length ? [] : ["check_health"], questions: state[0] === "delivered" || state[0] === "sent" ? ["error_text"] : [] }));
  }
  const inbox = await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", company._id)).take(20);
  if (inbox.some((box) => box.status === "expired")) out.push(fact("recruiter.inbox", "Hiring inbox", "expired", "An inbox needs reconnecting, and Recruiter depends on it to read and send mail.", { claims: ["reconnect", "problem"], checkedAt: now, steps: ["reconnect_email"] }));
  return out.length ? out : [fact("recruiter.none", label, "nothing_recorded", "No invitation is recorded in the last week, and nothing is waiting for approval.", { checkedAt: now, unknown: "Which invitation you mean.", steps: ["check_health"] })];
}

// ── Plan, agents, guides ─────────────────────────────────────────────────────────────────────────

const BILLING: Record<string, [string, readonly Claim[]]> = {
  account_locked: ["Your account is locked for an unpaid invoice.", ["problem"]],
  plan_ended: ["Your subscription has ended, so agents aren't taking steps.", ["problem"]],
  payment_failed: ["Your last plan payment failed.", ["failed", "problem"]],
  credits_out: ["No credits are left, so agents pause paid work.", ["paused", "problem"]],
  plan_ending: ["Your plan is set to end.", ["problem"]],
  credits_low: ["Your credits are running low.", ["problem"]],
  messaging_funds: ["Your texting and calling funds need attention.", ["problem"]],
  billing_unread: ["Your billing details couldn't be refreshed recently.", ["problem"]],
};

async function billing(look: Look): Promise<Evidence[]> {
  const [row] = await accountHealth(look.ctx, look.company, "owner", ["billing"], look.now);
  const [say, claims] = row.finding && BILLING[row.finding] ? BILLING[row.finding] : row.tone === "good" ? ["Your plan is active, with no recorded problem.", ["active", "healthy"] as const] : ["No plan details are recorded yet.", [] as const];
  return [fact("billing.plan", "Plan and usage", row.finding ?? row.tone, say, { claims, checkedAt: row.checkedAt, stale: row.stale, steps: ["open_plan"] })];
}

async function agents(look: Look): Promise<Evidence[]> {
  const [row] = await accountHealth(look.ctx, look.company, look.role === "owner" ? "owner" : "manager", ["agents"], look.now);
  const names = look.company.pausedAgents.map((agent) => AGENT_CATALOG[agent]?.name ?? agent);
  const steps: Record<string, [string, readonly Claim[], StepId]> = {
    work_failed: ["Some agent work failed.", ["failed", "problem"], "open_first_work"],
    work_blocked: ["Some agent work is waiting on something from you.", ["waiting"], "open_first_work"],
    agents_paused: [`${names.length === 1 ? `${names[0]} is` : `${names.join(", ")} are`} paused, so ${names.length === 1 ? "it isn't" : "they aren't"} taking steps.`, ["paused"], "resume_agent"],
  };
  const found = row.finding ? steps[row.finding] : undefined;
  if (found) return [fact("agents.work", "Agents", row.finding!, found[0], { claims: found[1], checkedAt: look.now, steps: [found[2]] })];
  return [fact("agents.work", "Agents", "normal", "No agent is paused, and no failed or blocked work is recorded.", { claims: ["healthy"], checkedAt: look.now, unknown: "Which piece of work you mean.", steps: ["check_health"], questions: ["what_part"] })];
}

/** The best published guide, through the assistant's own search, so an unpublished one can never be used. */
async function guide(look: Look): Promise<Evidence[]> {
  const found = await runAssistantTool({ ctx: look.ctx, company: look.company, member: look.member, role: look.role, now: look.now }, "search_guides", { query: look.question.slice(0, 200) });
  if (found.isError) return [];
  const parsed = JSON.parse(found.content) as { guides?: { title?: string; steps?: string[] }[] };
  const best = parsed.guides?.[0];
  if (!best?.title || !best.steps?.length) return [];
  return [fact("guide.best", "Published guide", `guide:${best.title}`, `The guide "${best.title}" covers this: ${best.steps.slice(0, 6).join(" ")}`.slice(0, 900), { checkedAt: look.now, steps: ["open_guide"] })];
}

/** The least that could answer it: only the topics the message is about, each from its own records. */
export async function investigate(look: Look, topics: readonly Topic[]): Promise<Evidence[]> {
  const out: Evidence[] = [];
  for (const topic of topics) {
    if (topic === "texting") out.push(...(await texting(look)));
    else if (topic === "email") out.push(...(await email(look)));
    else if (topic === "calendar") out.push(...(await apps(look, "google_calendar")));
    else if (topic === "apps") out.push(...(await apps(look, look.known.app)));
    else if (topic === "imports") out.push(...(await imports(look)));
    else if (topic === "recruiter_invite") out.push(...(await recruiterInvite(look)));
    // Billing facts are the Owner's; a Manager's question about them goes to a person before this runs.
    else if (topic === "billing" && look.role === "owner") out.push(...(await billing(look)));
    else if (topic === "agents") out.push(...(await agents(look)));
    else if (topic === "how_to") out.push(...(await guide(look)));
  }
  if (!out.length) out.push(fact("request.unclear", "The request", "unclear", "I have your message, but it doesn't say which part of Selestial it's about.", { questions: ["what_part"] }));
  // "Google Calendar won't connect" names one connection twice over: each fact is read, and cited, once.
  return out.filter((row, at) => out.findIndex((other) => other.id === row.id) === at);
}
