/**
 * Writing a notice at the moment it goes (convex/lib/notify/route.ts plans it). Everything is read again
 * now: the person must still be a member with the setting still on, the address not suppressed, and the
 * thing it's about still true (an approval still undecided, an inbox still disconnected). Otherwise the
 * notice isn't sent, and the row says why.
 */
import { requestTaskKey } from "../notices/officeKeys";
import { liveTaskByKey } from "../taskState";
import { recipientsAt } from "../compliance/recipients";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { platformSender } from "../email/senders";
import { documentWords, noticeFacts, readyWords } from "../recruiter/onboarding";
import { roleFacts } from "../recruiter/roleSets";
import { activationEmail, agentActedEmail, agentApprovalEmail, agentRecapEmail, approvalsWaitingEmail, alertEmail, dispatchEscalationEmail, inboxReconnectEmail, paymentFailureEmail, recruiterReadyEmail, securityEmail, supportAiEmail, supportEmail, weeklyDigestEmail, welcomeEmail, type SecurityChange } from "../email/templates/platform";
import { AGENT_FACES, money, ROLE_WORDS, timeOf, when, type AgentId, type Email, type MemberRole } from "../email/templates/shared";
import { staffing } from "../dispatch/crew";
import { jobChecklist, jobEvidence } from "../checklist/records";
import { outcomeWords } from "../dispatch/coverRule";
import { weeklyDigestData } from "./digest";
import { actionDef } from "../permissionCatalog";
import { mayDecide, OWNER_DECIDES } from "../controls/readiness";
import { earnedTrust } from "../controls/trust";
import { reachOf } from "../branches/scope";
import { AGENT_PROFILES } from "../departments";
import { readProfile } from "../compliance/profile";
import { appOrigin } from "../invitations";
import { quietUntil } from "../messaging/policy";
import { roleOf } from "../roles";
import { lockDueAt, stopDueAt } from "../billing/lock";
import { EARLY_OFFER, earlyCentsOf, PLANS } from "../billing/catalog";
import { CATEGORY_INFO, EVENT_INFO, NIGHT, type NoticeFacts } from "./catalog";
import { emailOn, noticeSuppression, preferencesOf, SUPPRESSION_WORDS } from "./preferences";
import { unsubscribable } from "./route";
import { unsubscribeFor } from "./unsubscribe";
import type { NoticeItem } from "./gather";
import { waitingMessages } from "../inbox/events";
import { bookingSettingsOf } from "../booking/settings";
import { workingSupportAddress } from "../email/support";
import { liveStandards } from "../quality/live";
import { OUTCOME_WORDS } from "../retention/cases";
import { SUPPORT_NAME } from "../support/catalog";
import { caseFor, isAiNotice, noticeNow } from "../support/emailCase";
import { AI_NAME } from "../support/emailPolicy";
import { CUSTOMER_STATUS_WORDS, customerStatusOf } from "../support/requestCatalog";
import { replyAddressFor, supportDomain } from "../support/requests";

export type Composed =
  | { ok: true; email: Email; from: string; replyTo?: string; headers: Record<string, string> }
  | { ok: false; problem: string; refusal?: string; retryAt?: number };

type Context = { companyName: string; timezone: string; role: MemberRole; origin: string | null; unsubscribeUrl: string | null };
type Built = Email | { problem: string; refusal?: string };

const str = (facts: NoticeFacts | undefined, key: string): string | null => {
  const value = facts?.[key];
  return typeof value === "string" && value.trim() ? value : null;
};
const num = (facts: NoticeFacts | undefined, key: string): number | null => {
  const value = facts?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};
const list = (facts: NoticeFacts | undefined, key: string): string[] =>
  (str(facts, key) ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

async function welcome(ctx: MutationCtx, company: Doc<"companies">, member: Doc<"members">, c: Context): Promise<Built> {
  // Each is read through its company index; one row is enough to know.
  const services = await ctx.db.query("services").withIndex("by_company_key", (q) => q.eq("companyId", company._id)).first();
  const cleaners = await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", company._id)).first();
  const authority = await ctx.db.query("permissions").withIndex("by_company_action", (q) => q.eq("companyId", company._id)).first();
  const profile = await readProfile(ctx, company._id);
  return welcomeEmail({
    ...c,
    ownerName: member.name,
    steps: [
      { label: "Company created and terms accepted", done: true },
      { label: "Add your services and prices", done: services !== null },
      { label: "Add your cleaners", done: cleaners !== null },
      { label: "Connect your texting number", done: Boolean(profile.messaging.smsNumber) },
      { label: "Choose what each agent may do on its own", done: authority !== null },
    ],
  });
}

function securityChange(facts: NoticeFacts | undefined): SecurityChange | null {
  switch (str(facts, "kind")) {
    case "role_changed":
      return str(facts, "memberName") && str(facts, "to") ? { kind: "role_changed", memberName: str(facts, "memberName")!, from: str(facts, "from"), to: str(facts, "to")! } : null;
    case "member_removed":
      return str(facts, "memberName") ? { kind: "member_removed", memberName: str(facts, "memberName")! } : null;
    case "inbox_connected":
      return str(facts, "address") ? { kind: "inbox_connected", address: str(facts, "address")!, purposes: list(facts, "purposes") } : null;
    case "inbox_disconnected":
      return str(facts, "address") ? { kind: "inbox_disconnected", address: str(facts, "address")! } : null;
    case "payout_account_changed":
      return { kind: "payout_account_changed", accountEnding: str(facts, "accountEnding") };
    case "deletion_requested":
      return num(facts, "deleteAfter") ? { kind: "deletion_requested", deleteAfter: num(facts, "deleteAfter")! } : null;
    case "export_ready":
      return num(facts, "expiresAt") ? { kind: "export_ready", expiresAt: num(facts, "expiresAt")! } : null;
    case "sso_on":
    case "sso_off":
      return str(facts, "domain") ? { kind: str(facts, "kind") as "sso_on" | "sso_off", domain: str(facts, "domain")! } : null;
    case "sso_certificate":
      return str(facts, "domain") && num(facts, "endsAt") ? { kind: "sso_certificate", domain: str(facts, "domain")!, endsAt: num(facts, "endsAt")! } : null;
    default:
      return null;
  }
}

/** Words for what an approval is about, from the record it names. */
async function aboutRows(ctx: MutationCtx, about: Doc<"approvals">["about"]): Promise<{ label: string; value: string | null }[]> {
  if (!about) return [];
  if (about.table === "customers") return [{ label: "Customer", value: (await ctx.db.get(about.id))?.name ?? null }];
  if (about.table === "cleaners") return [{ label: "Cleaner", value: (await ctx.db.get(about.id))?.name ?? null }];
  if (about.table === "jobs") {
    const job = await ctx.db.get(about.id);
    const customer = job ? await ctx.db.get(job.customerId) : null;
    return [{ label: "Visit", value: job ? (job.serviceSnapshot?.name ?? job.serviceType) : null }, { label: "Customer", value: customer?.name ?? null }];
  }
  return [];
}

async function decidesOn(ctx: MutationCtx, company: Doc<"companies">, member: Doc<"members">, row: Doc<"approvals">): Promise<boolean> {
  return OWNER_DECIDES.has(row.action) ? roleOf(member.role) === "owner" : (await mayDecide(ctx, company, row.action, member)).ok;
}

/** The most waiting decisions read for one email; the page behind it has them all. */
const WAITING_READ = 200;

/**
 * An email about waiting decisions (lib/notify/gather.ts): everything this person decides that is undecided now. A
 * single one is shown in full. It goes only if something it hasn't told them about is still waiting.
 */
async function gatheredApprovals(ctx: MutationCtx, message: Doc<"messages">, reminder: boolean, company: Doc<"companies">, member: Doc<"members">, c: Context): Promise<Built> {
  const now = Date.now();
  const firstId = message.notice!.ref ? ctx.db.normalizeId("approvals", message.notice!.ref) : null;
  const first = firstId ? await ctx.db.get(firstId) : null;
  const since = first?.createdAt ?? message.queuedAt;
  const pending = await ctx.db
    .query("approvals")
    .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", company._id).eq("status", "pending").gt("decideBy", now))
    .take(WAITING_READ);
  const reach = reachOf(ctx.db, member);
  const rows: Doc<"approvals">[] = [];
  for (const row of pending) {
    if (reminder && row.expiryRemindedAt === undefined) continue;
    if (reach && !(await reach.sees("approvals", row))) continue;
    if (await decidesOn(ctx, company, member, row)) rows.push(row);
  }
  const fresh = reminder ? rows.length > 0 : rows.some((row) => row.createdAt >= since);
  if (!fresh) {
    const why = await approval(ctx, message.notice!.ref, reminder, company, member, c);
    return "problem" in why ? why : { problem: "Nothing new was waiting on them by the time this notice went." };
  }
  if (rows.length === 1) return approval(ctx, rows[0]._id, reminder, company, member, c);
  const groups = new Map<AgentId | "prospector", { agent: string; items: { summary: string; decideBy: number; approvalId: string }[] }>();
  for (const row of rows) {
    const group = groups.get(row.agent) ?? { agent: AGENT_PROFILES[row.agent].name, items: [] };
    group.items.push({ summary: row.summary, decideBy: row.decideBy, approvalId: row._id });
    groups.set(row.agent, group);
  }
  // Only the Owner can let an agent stop asking, so only the Owner is told it may be time.
  const trusted = roleOf(member.role) === "owner" ? (await earnedTrust(ctx, company, now)).slice(0, 2) : [];
  return approvalsWaitingEmail({ ...c, reminder, total: rows.length, groups: [...groups.values()], trusted: trusted.map((row) => ({ agent: row.agentName, label: row.label, approved: row.approvedInARow })) });
}

async function approval(ctx: MutationCtx, ref: string | undefined, reminder: boolean, company: Doc<"companies">, member: Doc<"members">, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("approvals", ref) : null;
  const row = id ? await ctx.db.get(id) : null;
  if (!row) return { problem: "The proposal no longer exists." };
  if (row.status !== "pending") return { problem: "The proposal was decided before this notice went." };
  if (row.decideBy <= Date.now()) return { problem: "The proposal's deadline passed before this notice went." };
  // Checked again when it goes: a person moved to Office, or no longer chosen to decide this, since it was planned
  // isn't sent the proposal (platform review P4-070).
  if (!(await decidesOn(ctx, company, member, row))) return { problem: "The person no longer decides this proposal, so it wasn't sent." };
  return agentApprovalEmail({ ...c, agent: row.agent as AgentId, approvalId: row._id, summary: row.summary, reason: row.reason, authorizes: row.authorizes, ifWaiting: row.ifWaiting, decideBy: row.decideBy, about: await aboutRows(ctx, row.about), reminder });
}

async function planPaymentFailed(ctx: MutationCtx, company: Doc<"companies">, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const accounts = await ctx.db
    .query("billingAccounts")
    .withIndex("by_company_env", (q) => q.eq("companyId", company._id))
    .take(5);
  const pastDue = accounts.some((a) => a.subscription.pastDue);
  if (!pastDue) return { problem: "The payment was settled before this notice went." };
  return paymentFailureEmail({ ...c, planName: str(facts, "planName") ?? "Selestial", amountDueCents: num(facts, "amountDueCents"), failedAt: num(facts, "failedAt") ?? Date.now(), cardEnding: str(facts, "cardEnding"), pausesAt: num(facts, "pausesAt") });
}

async function inboxReconnect(ctx: MutationCtx, ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("mailboxConnections", ref) : null;
  const mailbox = id ? await ctx.db.get(id) : null;
  if (!mailbox) return { problem: "The inbox is no longer connected to this company." };
  if (mailbox.status === "connected") return { problem: "The inbox was reconnected before this notice went." };
  if (mailbox.status === "disconnected") return { problem: "The inbox was disconnected on purpose, so there's nothing to reconnect." };
  const purposes = list(facts, "purposes");
  return inboxReconnectEmail({
    ...c,
    address: mailbox.address,
    purposes: purposes.length ? purposes : ["Hiring"],
    agents: purposes.length ? (list(facts, "agents") as AgentId[]).filter((a) => a in { sales: 1, recruiter: 1, dispatch: 1, retention: 1 }) : ["recruiter"],
    since: num(facts, "since") ?? mailbox.lastSyncAt ?? mailbox.createdAt,
    reason: mailbox.status === "expired" ? "expired" : "error",
    // Counted now, so the notice says how many are waiting at the moment it goes.
    held: (await waitingMessages(ctx, mailbox.companyId)).length,
  });
}

/** What an agent did on its own, in its permission's own words, about the record it touched. */
async function agentWork(ctx: MutationCtx, company: Doc<"companies">, facts: NoticeFacts | undefined) {
  const agent = str(facts, "agent") as AgentId | "prospector" | null;
  // Every agent that can act and notify, Care, Quality and Prospector included.
  if (!agent || !(agent in AGENT_PROFILES)) return { problem: "The notice didn't say which agent acted." };
  const def = str(facts, "action") ? actionDef(str(facts, "action")!) : undefined;
  const kind = str(facts, "kind")?.replace(/_/g, " ");
  const did = def?.label ?? (kind ? `Sent a ${kind}` : null);
  if (!did) return { problem: "The notice didn't say what the agent did." };
  const about: { label: string; value: string | null }[] = [];
  let path: string | null = null;
  const jobId = str(facts, "jobId") ? ctx.db.normalizeId("jobs", str(facts, "jobId")!) : null;
  const job = jobId ? await ctx.db.get(jobId) : null;
  if (job && job.companyId === company._id) {
    const customer = await ctx.db.get(job.customerId);
    about.push({ label: "Visit", value: job.serviceSnapshot?.name ?? job.serviceType }, { label: "Customer", value: customer?.name ?? null });
    path = `/app/schedule?open=job:${job._id}`;
  }
  const cleanerId = str(facts, "cleanerId") ? ctx.db.normalizeId("cleaners", str(facts, "cleanerId")!) : null;
  const cleaner = cleanerId ? await ctx.db.get(cleanerId) : null;
  if (cleaner && cleaner.companyId === company._id) about.push({ label: "Cleaner", value: cleaner.name });
  const opportunityId = str(facts, "opportunityId") ? ctx.db.normalizeId("salesOpportunities", str(facts, "opportunityId")!) : null;
  const opportunity = opportunityId ? await ctx.db.get(opportunityId) : null;
  if (opportunity && opportunity.companyId === company._id) {
    const customer = opportunity.customerId ? await ctx.db.get(opportunity.customerId) : null;
    about.push({ label: "Customer", value: customer?.name ?? null });
    path ??= "/app/agents/sales";
  }
  const caseId = str(facts, "caseId") ? ctx.db.normalizeId("retentionCases", str(facts, "caseId")!) : null;
  const careCase = caseId ? await ctx.db.get(caseId) : null;
  if (careCase && careCase.companyId === company._id) {
    const customer = await ctx.db.get(careCase.customerId);
    about.push({ label: "Customer", value: customer?.name ?? null }, { label: "Case", value: careCase.title });
    path ??= casePath(careCase);
  }
  const applicationId = str(facts, "applicationId") ? ctx.db.normalizeId("applications", str(facts, "applicationId")!) : null;
  const application = applicationId ? await ctx.db.get(applicationId) : null;
  if (application && application.companyId === company._id) {
    const applicant = await ctx.db.get(application.applicantId);
    about.push({ label: "Applicant", value: applicant?.name ?? null });
    path ??= `/app/agents/recruiter/applicants?open=${application._id}`;
  }
  return { agent, did, about, path };
}

async function agentActed(ctx: MutationCtx, company: Doc<"companies">, facts: NoticeFacts | undefined, at: number, c: Context): Promise<Built> {
  const work = await agentWork(ctx, company, facts);
  if ("problem" in work) return { problem: work.problem! };
  const { agent, did, path } = work;
  if (!(agent in AGENT_FACES)) return recap(ctx, company, [{ event: "agent_acted", ...(facts ? { facts } : {}) }], 0, c);
  const about = [...work.about];
  // How far it got, so the email never claims more than happened (convex/lib/controls/report.ts).
  const STAGE: Record<string, string> = { prepared: "Prepared, not sent", queued: "Queued to send; it is checked again before it goes", submitted: "Accepted by the provider", delivered: "Delivered", completed: "Done" };
  const stage = str(facts, "stage");
  if (stage && STAGE[stage]) about.push({ label: "Where it stands", value: STAGE[stage] });
  return agentActedEmail({ ...c, agent: agent as AgentId, did, at: num(facts, "at") ?? at, about, path });
}

/**
 * The daily recap (lib/notify/gather.ts): what agents did on their own, counted by agent and kind of work, each read
 * again now. Names come from the records; nobody's words are in it.
 */
async function recap(ctx: MutationCtx, company: Doc<"companies">, items: NoticeItem[], more: number, c: Context): Promise<Built> {
  type Line = { did: string; count: number; who: string[]; path: string | null };
  const agents = new Map<string, Map<string, Line>>();
  const add = (agent: string, did: string, count: number, who: string | null, path: string | null) => {
    const lines = agents.get(agent) ?? new Map<string, Line>();
    agents.set(agent, lines);
    const line = lines.get(did) ?? { did, count: 0, who: [], path };
    line.count += count;
    if (who && !line.who.includes(who)) line.who.push(who);
    lines.set(did, line);
  };
  for (const item of items) {
    if (item.event === "agent_acted") {
      const work = await agentWork(ctx, company, item.facts);
      if ("problem" in work) continue;
      // Prepared and not sent is never counted as done.
      const did = str(item.facts, "stage") === "prepared" ? `${work.did} (prepared, not sent)` : work.did;
      const who = work.about.find((row) => ["Customer", "Applicant", "Cleaner"].includes(row.label) && row.value)?.value ?? null;
      add(AGENT_PROFILES[work.agent].name, did, 1, who, work.path);
    } else if (item.event === "retention_outcome") {
      const id = item.ref ? ctx.db.normalizeId("retentionCases", item.ref) : null;
      const row = id ? await ctx.db.get(id) : null;
      if (!row || row.companyId !== company._id || row.status !== "closed" || !row.outcome) continue;
      add(AGENT_PROFILES.retention.name, `Case closed: ${OUTCOME_WORDS[row.outcome.code].replace(/\.$/, "")}`, 1, (await ctx.db.get(row.customerId))?.name ?? null, casePath(row));
    } else if (item.event === "recruiter_activity") {
      const applied = num(item.facts, "applied") ?? 0;
      const asked = num(item.facts, "asked") ?? 0;
      if (applied) add(AGENT_PROFILES.recruiter.name, "New applicants", applied, null, "/app/agents/recruiter");
      if (asked) add(AGENT_PROFILES.recruiter.name, "People asking about work", asked, null, "/app/agents/recruiter");
    }
  }
  if (!agents.size) return { problem: "Nothing in this recap was still there to report." };
  return agentRecapEmail({ ...c, more, agents: [...agents].map(([agent, lines]) => ({ agent, lines: [...lines.values()].sort((x, y) => y.count - x.count) })) });
}

const CASE_PAGE = { follow_through: "needs-attention", recovery: "recovery", continuity: "continuity-renewals", renewal: "continuity-renewals", reactivation: "re-engagement" } as const;
/** Where a case opens: its own page once closed or underway, Needs attention while it waits on a person. */
/**
 * Recruiter's notices. Each opens the applicant it is about, or the overview for a summary. Read again now:
 * a reply someone already answered, or a failure already dealt with, is not sent.
 */
async function recruiterNotice(ctx: MutationCtx, company: Doc<"companies">, event: "recruiter_attention" | "recruiter_activity", ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const kind = str(facts, "kind");
  if (kind === "summary") {
    const applied = num(facts, "applied") ?? 0;
    const asked = num(facts, "asked") ?? 0;
    const ready = num(facts, "ready") ?? 0;
    const parts = [applied ? `${applied} new ${applied === 1 ? "applicant" : "applicants"}` : null, asked ? `${asked} asking about work` : null].filter(Boolean).join(" and ");
    if (!parts) return { problem: "Nothing new to report." };
    return alertEmail({
      ...c,
      eyebrow: "Recruiter",
      subject: `Recruiter found ${parts}`,
      heading: `Recruiter found ${parts}`,
      body: ready ? `${ready} ${ready === 1 ? "message is" : "messages are"} prepared and ready for you to send.` : "Nothing is waiting for you to send.",
      tone: "info",
      button: { label: "Open Recruiter", path: "/app/agents/recruiter" },
      because: "notices about what your agents did are on",
    });
  }
  const id = ref ? ctx.db.normalizeId("applications", ref) : null;
  const application = id ? await ctx.db.get(id) : null;
  if (!application || application.companyId !== company._id || application.redactedAt) return { problem: "The application no longer exists." };
  const applicant = await ctx.db.get(application.applicantId);
  const need = application.needId ? await ctx.db.get(application.needId) : null;
  const who = applicant?.name ?? "An applicant";
  const button = { label: "Open the applicant", path: `/app/agents/recruiter/applicants?open=${application._id}` };
  const about = [
    { label: "Applicant", value: applicant?.name ?? null },
    { label: "Role", value: need?.title ?? application.roleSeen ?? null },
  ];
  if (kind === "reply") {
    if (!application.questionSince) return { problem: "The reply was answered before this notice went." };
    return alertEmail({ ...c, eyebrow: "Recruiter", subject: `${who} replied and needs an answer`, heading: `${who} replied`, body: "Recruiter can't answer this one by itself. Reminders to them are paused until it's answered.", tone: "warning", facts: about, button, because: "notices about things that need a person are on" });
  }
  if (kind === "failed") {
    return alertEmail({ ...c, eyebrow: "Recruiter", subject: `A message to ${who} didn't go through`, heading: "A message didn't go through", body: str(facts, "problem") ?? "The email service could not deliver it.", tone: "warning", note: "Nothing was sent again by itself.", facts: about, button, because: "notices about things that need a person are on" });
  }
  if (kind === "interview") {
    const startsAt = num(facts, "startsAt");
    return alertEmail({ ...c, eyebrow: "Recruiter", subject: `${who} booked an interview`, heading: `${who} booked an interview`, body: startsAt ? `For ${when(startsAt, c.timezone)}.` : "An interview time is reserved.", tone: "info", facts: about, button, because: "notices about what your agents did are on" });
  }
  return { problem: "Unknown Recruiter notice." };
}

/**
 * Prospector's notices. Each opens the account it is about. Read again now: a task someone already closed, or an
 * account Sales no longer has, sends nothing. The business's name is the only thing from outside; nobody's words.
 */
/** What the Owner's approved standards now check, read as they are when it goes (lib/launch/publish/quality.ts). */
async function launchQuality(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, c: Context): Promise<Built> {
  const live = await liveStandards(ctx, company._id);
  if (!live.length) return { problem: "No standard is live any more, so there was nothing to confirm." };
  const services = live.filter((row) => row.level === "service");
  const lineOfStandard = (row: Doc<"qualityStandards">) => (row.template === "office" || row.template === "commercial" ? "commercial" : "residential");
  const list = (line: "residential" | "commercial") => services.filter((row) => lineOfStandard(row) === line).map((row) => row.name.replace(/ standard$/i, "")).join(", ");
  const base = live.find((row) => row.level === "company") ?? live[0];
  const sample = base.requirements.slice(0, 3).map((row) => `${row.level === "required" ? "Must" : "Check"}: ${row.label}`);
  const launchId = ref ? ctx.db.normalizeId("launches", ref) : null;
  const open = launchId ? (await ctx.db.query("launchItems").withIndex("by_launch_order", (q) => q.eq("launchId", launchId)).take(300)).filter((row) => row.companyId === company._id && row.kind === "standard" && !["done", "private", "not_on_plan"].includes(row.state)) : [];
  return alertEmail({
    ...c,
    eyebrow: "Quality",
    subject: "Your cleaning standards are ready for review",
    heading: "Your cleaning standards are live",
    body: `Every visit from now on is checked against ${live.length === 1 ? "one standard" : `${live.length} standards`}. Read them and change anything that doesn't match how you work.`,
    tone: "info",
    note: "If a visit misses a must, Quality opens a case and brings you what happened and a correction to approve. Nothing goes to the customer without you.",
    facts: [
      { label: "Homes", value: list("residential") || "None yet" },
      { label: "Businesses", value: list("commercial") || "None yet" },
      ...sample.map((value, i) => ({ label: i ? "" : "Sample inspection", value })),
      ...(open.length ? [{ label: "Still open", value: open.map((row) => row.title).join(", ") }] : []),
    ],
    button: { label: "Open your standards", path: "/app/agents/quality/standards" },
    reason: "You asked Selestial to publish these standards, and this confirms it once.",
  });
}

/** The working support address, read from its own record. An address that stopped being verified announces nothing. */
async function launchCare(ctx: MutationCtx, company: Doc<"companies">, c: Context): Promise<Built> {
  const launch = await ctx.db.query("launches").withIndex("by_company", (q) => q.eq("companyId", company._id)).first();
  const address = await workingSupportAddress(ctx, company, launch?.approved?.decisions.support ?? "selestial");
  if (!address) return { problem: "The support address isn't verified, so it wasn't announced." };
  const profile = (await bookingSettingsOf(ctx, company)).profile;
  return alertEmail({
    ...c,
    eyebrow: "Care",
    subject: "Your customer support email is live",
    heading: "Your customer support email is live",
    body: `Use ${address} for customer questions, changes and service concerns. We tested it, and email to it reaches your Inbox.`,
    tone: "info",
    note: company.pausedAgents.includes("customer-care") ? "Care is paused, so a person answers for now." : "Care answers clients it recognizes, within your Playbook. Anyone else waits for a person to reply.",
    facts: [{ label: "Support address", value: address }, { label: "Phone on your pages", value: profile.phone ?? null }, { label: "Email on your pages", value: profile.email ?? null }],
    button: { label: "Open your inbox", path: "/app/inbox" },
    reason: "You asked Selestial to set up this address, and this confirms it once.",
  });
}

async function prospectorNotice(ctx: MutationCtx, company: Doc<"companies">, event: "prospector_attention" | "prospector_handoff", ref: string | undefined, c: Context): Promise<Built> {
  if (event === "prospector_attention") {
    const id = ref ? ctx.db.normalizeId("tasks", ref) : null;
    const task = id ? await ctx.db.get(id) : null;
    if (!task || task.companyId !== company._id) return { problem: "The task no longer exists." };
    if (task.status === "done" || task.status === "cancelled") return { problem: "Someone dealt with it before this notice went." };
    const orgId = task.about ? ctx.db.normalizeId("prospectorOrganizations", task.about.id) : null;
    const org = orgId ? await ctx.db.get(orgId) : null;
    const name = org?.name ?? "A business";
    return alertEmail({
      ...c,
      eyebrow: "Prospector",
      subject: `A reply from ${name} needs you`,
      heading: `A reply from ${name} needs you`,
      body: "Prospector can't decide this one by itself, so it writes nothing more to them until someone does. Read the reply, then hand it to Sales, write to the person they named, or close it.",
      tone: "warning",
      button: { label: "Open the account", path: org ? `/app/agents/prospector/conversations?account=${org._id}` : "/app/agents/prospector/conversations" },
      because: "notices about things that need a person are on",
    });
  }
  const id = ref ? ctx.db.normalizeId("prospectorOrganizations", ref) : null;
  const org = id ? await ctx.db.get(id) : null;
  if (!org || org.companyId !== company._id || !org.opportunityId) return { problem: "The account is no longer with Sales." };
  const known = org.qualification?.have.length ?? 0;
  return alertEmail({
    ...c,
    eyebrow: "Prospector",
    subject: `${org.name} was handed to Sales`,
    heading: `${org.name} is with Sales now`,
    body: "They wrote back to Prospector. Sales has the thread, the research and what is known and still open, and takes it from here.",
    tone: "info",
    facts: [
      { label: "Business", value: org.name },
      { label: "Known so far", value: known ? `${known} of the details Sales asks about` : null },
    ],
    button: { label: "Open in Sales", path: `/app/agents/sales/pipeline?open=${org.opportunityId}` },
    because: "notices about what your agents did are on",
  });
}

function casePath(row: Doc<"retentionCases">): string {
  const page = row.status === "needs_attention" || row.status === "needs_context" ? "needs-attention" : CASE_PAGE[row.kind];
  return `/app/agents/retention/${page}?case=${encodeURIComponent(row._id)}`;
}

/**
 * A quality case that needs a person. Read now: a case someone already took, decided or closed sends nothing.
 * Nobody's words go in the email, and a serious case says only that one exists.
 */
async function qualityCase(ctx: MutationCtx, company: Doc<"companies">, event: "quality_serious" | "quality_attention", ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("qualityCases", ref) : null;
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== company._id) return { problem: "The case no longer exists." };
  if (row.stage === "closed") return { problem: "The case was closed before this notice went." };
  const path = `/app/agents/quality/cases?open=${encodeURIComponent(row._id)}`;
  if (event === "quality_serious") {
    if (!row.serious || row.serious.decision) return { problem: "The serious concern was already decided before this notice went." };
    return alertEmail({
      ...c,
      eyebrow: "Quality",
      subject: "A possible serious concern needs your decision",
      heading: "A serious concern needs the Owner",
      body: "A visit's record, a report or a conversation shows a possible safety, damage, theft, injury or conduct concern. Quality has restricted the case to you and preserved the visit's evidence. It has admitted nothing, accused nobody and contacted no one.",
      tone: "danger",
      note: "Open the case to read what was reported and decide what happens next. Nothing about anyone's work or pay has changed.",
      facts: [{ label: "Case", value: "Restricted" }],
      button: { label: "Open the case", path },
      because: "urgent operations alerts are on",
    });
  }
  if (row.heldBy) return { problem: "A person took the case before this notice went." };
  const kind = str(facts, "kind");
  return alertEmail({
    ...c,
    eyebrow: "Quality",
    subject: kind === "verification" ? "A correction did not meet its acceptance criteria" : "A quality case needs your decision",
    heading: kind === "verification" ? "A correction was not verified" : "A quality case needs a decision",
    body: row.restricted ? "A restricted quality case needs a decision." : `"${row.title}": ${row.needs ?? row.doing}`,
    tone: "warning",
    facts: row.restricted ? [] : [{ label: "Where it stands", value: row.doing }],
    button: { label: "Open the case", path },
    because: "urgent operations alerts are on",
  });
}

/**
 * A Care request that needs a person. Read now: a request someone already took, decided or closed sends
 * nothing. The client's words and any access details never go in the email: the request holds them.
 */
async function careRequest(ctx: MutationCtx, company: Doc<"companies">, event: "care_urgent" | "care_attention", ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("careRequests", ref) : null;
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== company._id) return { problem: "The request no longer exists." };
  if (row.status === "resolved" || row.status === "closed_no_action") return { problem: "The request was closed before this notice went." };
  if (row.owner.kind === "member") return { problem: "A person took the request before this notice went." };
  const customer = await ctx.db.get(row.customerId);
  const path = `/app/agents/customer-care/requests?open=${encodeURIComponent(row._id)}`;
  if (event === "care_urgent") {
    return alertEmail({
      ...c,
      eyebrow: "Care",
      subject: "A client's request is urgent",
      heading: "An urgent client request",
      body: `${customer?.name ?? "A client"} wrote to the company about something that may be serious. Care acknowledged it without admitting anything or promising anything, and passed it to you.`,
      tone: "danger",
      note: "Open the request to read what they wrote and decide what happens next.",
      facts: [{ label: "Client", value: customer?.name ?? "A client" }],
      button: { label: "Open the request", path },
      because: "urgent operations alerts are on",
    });
  }
  if (row.status !== "waiting_owner" && str(facts, "kind") !== "message_failed") return { problem: "The request no longer needs a person." };
  return alertEmail({
    ...c,
    eyebrow: "Care",
    subject: str(facts, "kind") === "message_failed" ? "A message to a client didn't go" : "A client's request needs you",
    heading: str(facts, "kind") === "message_failed" ? "A client wasn't told" : "A client request needs a person",
    // Anything the client wrote is quoted on the request; the email says only that it exists.
    body: `${customer?.name ?? "A client"}: ${(row.blocker ?? row.waiting?.reason ?? row.summary).replace(/"[^"]*"/g, "(see the request)").slice(0, 400)}`,
    tone: "warning",
    facts: [{ label: "Request", value: row.summary.replace(/:\s*".*$/, "").slice(0, 120) }],
    button: { label: "Open the request", path },
    because: "urgent operations alerts are on",
  });
}

/**
 * A customer case that needs a person, or how one ended. Read now: a case someone already dealt with
 * sends nothing. The customer's own words are never put in the email; the case holds them.
 */
async function retentionCase(ctx: MutationCtx, company: Doc<"companies">, event: "retention_serious" | "retention_attention" | "retention_outcome", ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("retentionCases", ref) : null;
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== company._id) return { problem: "The case no longer exists." };
  const customer = await ctx.db.get(row.customerId);
  const who = customer?.name ?? "A customer";
  const about = [
    { label: "Customer", value: customer?.name ?? null },
    { label: "Case", value: row.title },
  ];
  const button = { label: "Open the case", path: casePath(row) };
  if (event === "retention_outcome") {
    if (row.status !== "closed" || !row.outcome) return { problem: "The case was reopened before this notice went." };
    return alertEmail({
      ...c,
      eyebrow: "Retention",
      subject: `Case closed for ${who}: ${OUTCOME_WORDS[row.outcome.code].replace(/\.$/, "")}`,
      heading: "A customer case closed",
      body: OUTCOME_WORDS[row.outcome.code],
      tone: "info",
      note: "This is what the record shows. It is not a statement that the customer is satisfied unless they said so.",
      facts: [...about, { label: "Closed", value: when(row.outcome.at, c.timezone) }],
      button,
      because: "notices about what your agents and customers did are on",
    });
  }
  if (row.status === "closed") return { problem: "The case was closed before this notice went." };
  if (event === "retention_serious") {
    if (!row.serious) return { problem: "The case is no longer marked as a serious concern." };
    if (row.heldBy || row.ownerId) return { problem: "A person took the case before this notice went." };
    return alertEmail({
      ...c,
      eyebrow: "Retention",
      subject: `A serious concern from ${who} needs a person now`,
      heading: "A serious concern needs a person",
      body: `${row.serious.reason} Selestial has stopped: it proposes no remedy and writes nothing to the customer about this.`,
      tone: "danger",
      note: "Someone authorized to handle safety, damage, theft or staff-conduct concerns should take the case and contact the customer directly.",
      facts: about,
      button: { label: "Take the case", path: button.path },
      because: "urgent operations alerts are on",
    });
  }
  if (str(facts, "kind") === "overdue") {
    const dueAt = num(facts, "dueAt");
    if (dueAt === null || row.dueAt !== dueAt || row.dueAt > Date.now()) return { problem: "The commitment was met or given a new deadline before this notice went." };
    return alertEmail({
      ...c,
      eyebrow: "Retention",
      subject: `A commitment to ${who} is overdue`,
      heading: "A commitment to a customer is overdue",
      body: `"${row.title}" was due ${when(row.dueAt, c.timezone)} and is still open.`,
      tone: "warning",
      facts: [...about, { label: "Where it stands", value: row.doing }, { label: "Waiting on", value: row.needs ?? null }],
      button,
      because: "urgent operations alerts are on",
    });
  }
  if (row.status !== "needs_attention") return { problem: "The case stopped waiting on a person before this notice went." };
  if (row.heldBy) return { problem: "A person took the case before this notice went." };
  return alertEmail({
    ...c,
    eyebrow: "Retention",
    subject: `${who}'s case needs your decision`,
    heading: "A customer case needs a decision",
    body: row.needs ?? "The case is waiting for a person to decide the next step.",
    tone: "warning",
    facts: [...about, { label: "Decide by", value: when(row.dueAt, c.timezone) }],
    button,
    because: "urgent operations alerts are on",
  });
}

/** Written from the connection as it is when the notice goes: a problem already fixed sends nothing. */
async function quoAttention(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("quoConnections", ref) : null;
  const connection = id ? await ctx.db.get(id) : null;
  if (!connection || connection.companyId !== company._id) return { problem: "The Quo connection no longer exists." };
  const kind = str(facts, "kind");
  const base = { ...c, eyebrow: "Quo", essential: true, because: "you're the Owner, and the Quo connection is part of your account" };
  const button = { label: "Open the Quo connection", path: "/app/settings/integrations/quo" };
  if (kind === "disconnected") {
    if (connection.status !== "disconnected") return { problem: "Quo was connected again." };
    return alertEmail({ ...base, tone: "warning", subject: "Quo was disconnected from Selestial", heading: "Quo was disconnected", body: "Nothing is sent through your Quo numbers now. Conversations and history are kept, and texts that were waiting won't be sent later. Connect again whenever you're ready.", button });
  }
  if (!connection.problem || connection.status === "ready") return { problem: "The Quo problem was already fixed." };
  return alertEmail({ ...base, tone: "warning", subject: "Quo needs your attention", heading: "Texts through Quo are waiting", body: `${connection.problem.words} Texts through your Quo numbers wait until it's fixed; nothing is sent through another number instead.`, button });
}

/**
 * The company's business email needs the Owner (docs/email/06-managed-email.md). Read when it goes: a pause already
 * lifted, or a domain whose status moved on, sends nothing. Never quotes an email's content.
 */
async function emailAttention(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const kind = str(facts, "kind");
  const base = { ...c, eyebrow: "Business email", essential: true, because: "you're the Owner, and business email is part of your account" };
  const button = { label: "Open email settings", path: "/app/settings/messaging#email" };
  if (kind === "paused") {
    const settings = await ctx.db.query("emailSettings").withIndex("by_company", (q) => q.eq("companyId", company._id)).unique();
    if (!settings?.restriction) return { problem: "Business email was resumed before this went." };
    return alertEmail({ ...base, tone: "warning", subject: "Email from your business is paused", heading: "Business email is paused", body: `${settings.restriction.reason} Emails your agents prepare are kept and go once it's resumed, after every rule is checked again.`, button });
  }
  if (kind === "domain") {
    const id = ref ? ctx.db.normalizeId("emailDomains", ref) : null;
    const domain = id ? await ctx.db.get(id) : null;
    if (!domain || domain.companyId !== company._id) return { problem: "The domain is no longer on file." };
    const status = str(facts, "status");
    if (status !== domain.status) return { problem: "The domain's status changed again before this went." };
    const words: Record<string, { subject: string; body: string }> = {
      pending: { subject: `Add the DNS records for ${domain.domain}`, body: `Selestial approved ${domain.domain}. Add the records shown in Email settings at your DNS provider, then check verification. Your current sender keeps working meanwhile.` },
      verified: { subject: `${domain.domain} is verified`, body: `${domain.domain} is ready. Choose it as the sender for new conversations in Email settings; conversations already under way keep the address they started from.` },
      needs_attention: { subject: `${domain.domain} needs attention`, body: `${domain.problem ?? "Its DNS records can no longer be found."} Emails set to go from it wait until it's fixed, unless you chose to start new conversations from your Selestial address instead.` },
      declined: { subject: `${domain.domain} couldn't be added`, body: domain.declineReason ?? "Selestial couldn't add this domain. Your Selestial address keeps working." },
    };
    const chosen = words[domain.status];
    if (!chosen) return { problem: "Nothing to say about this domain's status." };
    return alertEmail({ ...base, tone: domain.status === "verified" || domain.status === "pending" ? "info" : "warning", subject: chosen.subject, heading: chosen.subject, body: chosen.body, button });
  }
  if (kind === "review") {
    const id = ref ? ctx.db.normalizeId("emailThreads", ref) : null;
    const thread = id ? await ctx.db.get(id) : null;
    if (!thread || thread.companyId !== company._id) return { problem: "The conversation no longer exists." };
    return alertEmail({ ...base, essential: false, because: "you're the Owner, and you asked to hear when an email needs a person", tone: "info", subject: "An email needs a person", heading: "An email needs a person", body: `${str(facts, "why") ?? "An email arrived that an agent won't answer by itself."} Open the conversation to read it and decide.`, button: { label: "Open the conversation", path: `/app/inbox?tab=email&thread=${thread._id}` } });
  }
  return { problem: "The notice didn't say what needs attention." };
}

/** The HighLevel connection stopped working. Read when it goes: a connection already fixed sends nothing. */
async function highlevelAttention(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("highlevelConnections", ref) : null;
  const connection = id ? await ctx.db.get(id) : null;
  if (!connection || connection.companyId !== company._id) return { problem: "The HighLevel connection no longer exists." };
  if (connection.status !== "reconnect_required") return { problem: "HighLevel was connected again, or disconnected on purpose." };
  const removed = str(facts, "kind") === "uninstalled";
  return alertEmail({
    ...c,
    eyebrow: "HighLevel",
    essential: true,
    because: "you're the Owner, and the HighLevel connection is part of your account",
    tone: "warning",
    subject: removed ? "The Selestial app was removed in HighLevel" : "HighLevel needs reconnecting",
    heading: removed ? "Selestial was removed from HighLevel" : "HighLevel stopped working with Selestial",
    body: `${connection.problem ?? "HighLevel ended Selestial's access."} Until then your agents don't see new HighLevel texts, emails or calls, and nothing is sent through HighLevel. Your HighLevel inbox and its workflows keep working as before.`,
    note: "What Selestial already read stays on your records. Nothing is sent another way instead.",
    button: { label: removed ? "Install again" : "Reconnect HighLevel", path: "/app/settings/integrations/highlevel" },
  });
}

const HIGHLEVEL_ASKS: Record<string, { subject: string; heading: string; words: string }> = {
  reschedule: { subject: "A client asked through HighLevel to move a visit", heading: "A schedule change came in through HighLevel", words: "asked to move a visit" },
  cancellation: { subject: "A client asked through HighLevel to cancel", heading: "A cancellation came in through HighLevel", words: "asked to cancel" },
  complaint: { subject: "A client complained through HighLevel", heading: "A complaint came in through HighLevel", words: "raised a complaint" },
};

/**
 * A client's schedule change, cancellation or complaint that reached Care through HighLevel. Read when it goes: a request a
 * person took or Care already closed sends nothing. What the client wrote stays on the request, never in the email.
 */
async function highlevelRequest(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("careRequests", ref) : null;
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== company._id) return { problem: "The request no longer exists." };
  if (row.status === "resolved" || row.status === "closed_no_action") return { problem: "Care closed the request before this notice went." };
  if (row.owner.kind === "member") return { problem: "A person took the request before this notice went." };
  const ask = HIGHLEVEL_ASKS[str(facts, "category") ?? row.category];
  if (!ask) return { problem: "The request isn't a schedule change, a cancellation or a complaint." };
  const customer = await ctx.db.get(row.customerId);
  return alertEmail({
    ...c,
    eyebrow: "HighLevel",
    tone: "warning",
    subject: ask.subject,
    heading: ask.heading,
    body: `${customer?.name ?? "A client"} ${ask.words}. Care is working it within your rules and answers in the same HighLevel conversation; anything that needs your approval asks you separately.`,
    note: "Open the request to read what they wrote and what Care did.",
    facts: [{ label: "Client", value: customer?.name ?? "A client" }],
    button: { label: "Open the request", path: `/app/agents/customer-care/requests?open=${encodeURIComponent(row._id)}` },
    because: "urgent operations alerts are on",
  });
}

/** Written only while it is still true: the worker is active and their onboarding was approved. */
async function workerReady(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("cleaners", ref) : null;
  const cleaner = id ? await ctx.db.get(id) : null;
  if (!cleaner || cleaner.companyId !== company._id) return { problem: "The worker is no longer in the record." };
  if (cleaner.status !== "ready") return { problem: "The worker isn't active any more, so the notice wasn't sent." };
  const handoff = (await ctx.db.query("onboardingHandoffs").withIndex("by_cleaner", (q) => q.eq("cleanerId", cleaner._id)).order("desc").take(20)).find((row) => row.companyId === company._id && row.status === "complete");
  if (!handoff) return { problem: "Their onboarding isn't recorded as complete." };
  // Made active under a role's hiring path: said plainly, with where it was approved, never as if someone approved this person.
  if (handoff.readyBy?.kind === "policy") {
    return alertEmail({
      ...c,
      eyebrow: "Recruiter",
      subject: `${cleaner.name} is active`,
      heading: `${cleaner.name} finished onboarding and is active`,
      body: `They met every requirement for ${handoff.terms.role}, accepted your approved offer and finished every check needed before work, so the hiring path you approved for the role made them active. Dispatch can now consider them for visits that match their availability, skills and service area. Payment and optional onboarding steps keep their own status on the record.`,
      tone: "info",
      note: "Being active doesn't guarantee work: Dispatch still checks each visit.",
      button: { label: "Open their record", path: `/app/cleaners/${encodeURIComponent(cleaner._id)}` },
      because: "notices about what your agents and team did are on",
    });
  }
  return alertEmail({
    ...c,
    eyebrow: "Team",
    subject: `${cleaner.name} is approved as ready for work`,
    heading: `${cleaner.name} is approved as ready for work`,
    body: `The Owner approved readiness for work. Dispatch can now consider ${cleaner.name} for visits that match their availability, skills, and service area. Payment and optional onboarding steps keep their own status on the record.`,
    tone: "info",
    note: "Being ready doesn't guarantee work: Dispatch still checks each visit.",
    button: { label: "Open their record", path: `/app/cleaners/${encodeURIComponent(cleaner._id)}` },
    because: "notices about what your agents and team did are on",
  });
}

/**
 * An objective that needs a person, or its first verified result or end (docs/objectives). Written from the objective
 * as it stands when the email goes: a blocker already cleared, or an objective deleted, sends nothing.
 */
async function objectiveNotice(ctx: MutationCtx, company: Doc<"companies">, event: "objective_attention" | "objective_result", ref: string | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("objectives", ref) : null;
  const objective = id ? await ctx.db.get(id) : null;
  if (!objective || objective.companyId !== company._id) return { problem: "The objective is no longer in the record." };
  const progress = objective.metric.unit === "%" ? `${objective.actual}% against a ${objective.target}% standard` : `${objective.actual} of ${objective.target} verified`;
  const path = `/app/objectives/${encodeURIComponent(objective._id)}`;
  if (event === "objective_attention") {
    const under = objective.type === "standard" && (objective.health === "behind" || objective.health === "at_risk");
    if (objective.state !== "active" || (!objective.blocker && !under)) return { problem: "Nothing on the objective needs a person any more." };
    return alertEmail({
      ...c,
      eyebrow: "Objectives",
      subject: `${objective.title}: needs you`,
      heading: `${objective.title} needs you`,
      body: objective.blocker ? `${objective.blocker.words} So far: ${progress}.` : `It is under its standard: ${progress}.`,
      tone: "warning",
      button: { label: "Open the objective", path },
      because: "notices about escalations are on",
    });
  }
  const ended = objective.state === "closed";
  if (!ended && objective.actual <= 0) return { problem: "There is no verified result to report." };
  const result = objective.result === "achieved" ? "was achieved" : objective.result === "partially_met" ? "ended partly met" : objective.result === "missed" ? "ended without reaching its target" : objective.result === "cancelled" ? "was stopped" : "ended without enough verified evidence";
  return alertEmail({
    ...c,
    eyebrow: "Objectives",
    subject: ended ? `${objective.title} ${result}` : `First result: ${objective.title}`,
    heading: ended ? `${objective.title} ${result}` : `First result: ${objective.title}`,
    body: ended ? `It ended at ${progress}. Work already under way, like onboarding someone started, continues on its own; nothing was cancelled.` : `${progress} so far, each counted from your records.`,
    tone: "info",
    button: { label: "See what changed", path },
    because: "notices about what your agents and team did are on",
  });
}

/**
 * A crew reported the visit done. Written from the record when the email goes: a report sent back, a visit
 * cancelled or a cleaner taken off it sends nothing. It says what is recorded, and that nothing is approved.
 * One email per report: a report sent back and made again while this one waited has its own notice, so this
 * one doesn't go with the newer report's words.
 */
async function visitReported(ctx: MutationCtx, company: Doc<"companies">, message: Doc<"messages">, c: Context): Promise<Built> {
  const ref = message.notice?.ref;
  const id = ref ? ctx.db.normalizeId("assignments", ref) : null;
  const assignment = id ? await ctx.db.get(id) : null;
  if (!assignment || assignment.companyId !== company._id) return { problem: "The assignment no longer exists." };
  if (!assignment.completion) return { problem: "The report was sent back before this notice went." };
  // The report this notice is about: kept on it, or (planned before that) the time in its key,
  // notice:visit_reported:<assignment>:<assignment>:<submittedAt>:<member> (lib/notify/route.ts noticeKey).
  const reported = num(message.notice?.facts, "submittedAt") ?? Number(message.dedupeKey.split(":")[4]);
  if (Number.isFinite(reported) && reported !== assignment.completion.submittedAt) return { problem: "The report was sent back and made again before this notice went; the newer report has its own notice." };
  const job = await ctx.db.get(assignment.jobId);
  if (!job || job.status === "cancelled") return { problem: "The visit was cancelled before this notice went." };
  const [customer, cleaner] = await Promise.all([ctx.db.get(job.customerId), ctx.db.get(assignment.cleanerId)]);
  const items = await jobChecklist(ctx, job);
  const evidence = await jobEvidence(ctx, job);
  const done = items.filter((item) => item.state === "done").length;
  const skipped = items.filter((item) => item.state === "skipped").length;
  const who = cleaner?.name ?? "A cleaner";
  const incomplete = assignment.completion.incomplete;
  const facts = [
    { label: "Visit", value: `${customer?.name ?? "A customer"}, ${when(job.startsAt, c.timezone)}` },
    { label: "Reported", value: when(assignment.completion.submittedAt, c.timezone) },
    { label: "Checklist", value: items.length ? `${done} done, ${skipped} skipped, of ${items.length}` : "No checklist" },
    { label: "Photos", value: `${evidence.filter((row) => row.kind === "before").length} before, ${evidence.filter((row) => row.kind === "after").length} after` },
  ];
  if (incomplete && assignment.completion.note) facts.push({ label: "Left undone", value: assignment.completion.note });
  return alertEmail({
    ...c,
    eyebrow: "Dispatch",
    subject: incomplete ? `${who} reported a visit with something left undone` : `${who} reported a visit done`,
    heading: incomplete ? "A visit was reported with something left undone" : "A visit was reported done",
    body: `${who} reported it from their job link. Quality reviews the visit next. This is the crew's report: nothing is approved or paid until a person closes the visit.`,
    tone: incomplete ? "warning" : "info",
    facts,
    button: { label: "Open the visit", path: `/app/schedule?open=job:${encodeURIComponent(job._id)}` },
    because: "notices about what your agents and team did are on",
  });
}

/**
 * A request from a booking page. It names who, which service and when they would like it, and nothing they wrote: their own
 * words are on the request, for the people who may open it. A request somebody finished with meanwhile sends nothing.
 */
async function bookingRequest(ctx: MutationCtx, company: Doc<"companies">, message: Doc<"messages">, c: Context): Promise<Built> {
  const ref = message.notice?.ref;
  const id = ref ? ctx.db.normalizeId("bookingSessions", ref) : null;
  const session = id ? await ctx.db.get(id) : null;
  if (!session || session.companyId !== company._id || session.test) return { problem: "The request no longer exists." };
  if (session.status !== "requested") return { problem: "The request was already dealt with before this notice went." };
  const task = await liveTaskByKey(ctx, company._id, requestTaskKey(session._id));
  if (!task) return { problem: "Someone finished with this request before this notice went." };
  const urgent = message.notice?.event === "urgent_request";
  const unclaimed = urgent && message.dedupeKey.includes(":unclaimed:");
  if (unclaimed && (task.status !== "open" || task.withPersonSince !== undefined)) return { problem: "Someone picked this request up before this notice went." };
  const who = [session.contact?.firstName, session.contact?.lastName].filter(Boolean).join(" ") || "Someone";
  const service = task.title.includes(" \u00b7 ") ? task.title.slice(task.title.indexOf(" \u00b7 ") + 3) : null;
  const facts = [
    { label: "From", value: who },
    ...(service ? [{ label: "For", value: service }] : []),
    ...(session.schedule ? [{ label: "Would like", value: when(session.schedule.startsAt, c.timezone) }] : []),
    ...(session.inArea === false ? [{ label: "Area", value: "Outside the area you serve" }] : []),
  ];
  return alertEmail({
    ...c,
    eyebrow: "Sales",
    subject: unclaimed ? `Nobody has picked up ${who}'s request yet` : urgent ? `Urgent request from ${who}` : `New request from ${who}`,
    heading: unclaimed ? "An urgent request is still waiting" : urgent ? "Someone wants a visit today or tomorrow" : "A new booking request",
    body: unclaimed ? "It asks for today or tomorrow and nobody has started on it. No time is reserved." : "It came from your booking page. No time is reserved and nothing was charged.",
    tone: urgent ? "warning" : "info",
    facts,
    button: { label: "Open the request", path: `/app/agents/sales?open=task:${encodeURIComponent(task._id)}` },
    because: urgent ? "notices about urgent operations are on" : "notices about what your agents and team did are on",
  });
}

/** A booking a customer finished online. One email, whatever a payment provider repeats. */
async function bookingConfirmedOnline(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("bookingSessions", ref) : null;
  const session = id ? await ctx.db.get(id) : null;
  const job = session?.jobId ? await ctx.db.get(session.jobId) : null;
  if (!session || session.companyId !== company._id || session.status !== "confirmed" || !job || job.status === "cancelled") return { problem: "The booking was cancelled before this notice went." };
  const customer = await ctx.db.get(job.customerId);
  return alertEmail({
    ...c,
    eyebrow: "Sales",
    subject: `${customer?.name ?? "A customer"} booked online`,
    heading: "A booking was confirmed online",
    body: "The visit is on the schedule and Dispatch is finding its crew.",
    tone: "info",
    facts: [{ label: "Customer", value: customer?.name ?? null }, { label: "Service", value: job.serviceSnapshot?.name ?? job.serviceType }, { label: "When", value: when(job.startsAt, c.timezone) }],
    button: { label: "Open the visit", path: `/app/schedule?open=job:${encodeURIComponent(job._id)}` },
    because: "notices about what your agents and team did are on",
  });
}

/** A client who may not know: a late cleaner's message waiting for somebody, or a change nobody could tell them of. */
async function customerNotice(ctx: MutationCtx, company: Doc<"companies">, event: "customer_update_due" | "customer_notice_attention", facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const raw = str(facts, "obligationId");
  const id = raw ? ctx.db.normalizeId("noticeObligations", raw) : null;
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== company._id) return { problem: "What this was about no longer exists." };
  const waiting = row.state === "awaiting_approval" || row.state === "blocked" || row.state === "failed" || row.state === "unknown";
  if (!waiting) return { problem: "The client was told before this notice went." };
  const customer = row.customerId ? await ctx.db.get(row.customerId) : null;
  const job = row.jobId ? await ctx.db.get(row.jobId) : null;
  const who = customer?.name ?? "a client";
  const late = event === "customer_update_due";
  return alertEmail({
    ...c,
    eyebrow: "Dispatch",
    subject: late ? `${who} hasn't been told their cleaner is late` : `${who} may not know about a change`,
    heading: late ? "A client is waiting to hear" : "A client may not know",
    body: late ? "A cleaner said they will arrive after the promised window. The message to the client is still waiting for someone to approve it." : `${row.why ?? "The message to them didn't go."} The change itself stands.`,
    tone: "warning",
    facts: [{ label: "Client", value: customer?.name ?? null }, ...(job ? [{ label: "Visit", value: when(job.startsAt, c.timezone) }] : []), ...(row.etaAt !== undefined ? [{ label: "New arrival time", value: when(row.etaAt, c.timezone) }] : [])],
    button: { label: late ? "Review the message" : "Open the visit", path: job ? `/app/agents/dispatch/live-jobs?visit=${encodeURIComponent(job._id)}` : customer ? `/app/clients/${encodeURIComponent(customer._id)}` : "/app/agents/dispatch/live-jobs" },
    because: "notices about urgent operations are on",
  });
}

/** A Calendar event someone else put you on, moved or cancelled. Read from the event as it is when the email goes. */
async function calendarEventNotice(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("calendarEvents", ref) : null;
  const event = id ? await ctx.db.get(id) : null;
  if (!event || event.companyId !== company._id) return { problem: "The event is no longer in the record." };
  const change = str(facts, "change") ?? "added";
  const when = `${new Intl.DateTimeFormat("en-US", { timeZone: c.timezone, weekday: "long", month: "long", day: "numeric" }).format(new Date(event.startsAt))} at ${new Intl.DateTimeFormat("en-US", { timeZone: c.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(event.startsAt))}`;
  if (change !== "cancelled" && event.status === "cancelled") return { problem: "The event was cancelled before this went." };
  const heading = change === "cancelled" ? `Cancelled: ${event.title}` : change === "moved" ? `Moved: ${event.title}` : `You're on: ${event.title}`;
  return alertEmail({
    ...c,
    eyebrow: "Calendar",
    subject: heading,
    heading,
    body: change === "cancelled" ? `${event.title}, on ${when}, was cancelled${event.cancelled?.reason ? `: ${event.cancelled.reason}` : "."}` : change === "moved" ? `${event.title} is now on ${when}.` : `${event.title} is on ${when}${event.location ? `, at ${event.location}` : ""}.`,
    tone: change === "cancelled" ? "warning" : "info",
    button: { label: "Open the Calendar", path: `/app/calendar?view=day&date=${encodeURIComponent(new Intl.DateTimeFormat("en-CA", { timeZone: c.timezone }).format(new Date(event.startsAt)))}&item=${encodeURIComponent(`calendarEvents:${event._id}`)}` },
    because: "notices about what your agents and team did are on",
  });
}

/** A teammate named the person in an internal Inbox note. The note's words stay in the Inbox: the email says who and where. */
async function inboxMention(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("inboxNotes", ref) : null;
  const note = id ? await ctx.db.get(id) : null;
  if (!note || note.companyId !== company._id) return { problem: "The note was removed before this went." };
  const author = await ctx.db.get(note.authorId);
  const conversation = await ctx.db.get(note.conversationId);
  if (!conversation) return { problem: "The conversation is no longer in the Inbox." };
  const people = await recipientsAt(ctx, company._id, "sms", conversation.address);
  const who = people[0]?.name ?? "a conversation";
  const by = author?.name ?? "A teammate";
  return alertEmail({
    ...c,
    eyebrow: "Inbox",
    subject: `${by} mentioned you about ${who}`,
    heading: `${by} mentioned you`,
    body: `${by} named you in an internal note on the conversation with ${who}. Customers never see notes.`,
    tone: "info",
    button: { label: "Open the conversation", path: `/app/inbox?c=${encodeURIComponent(conversation._id)}` },
    because: "notices about what your agents and team did are on",
  });
}

async function customerPaymentFailed(ctx: MutationCtx, ref: string | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("payments", ref) : null;
  const payment = id ? await ctx.db.get(id) : null;
  if (!payment) return { problem: "The payment no longer exists." };
  if (payment.status !== "failed") return { problem: "The payment went through on a later try before this notice went." };
  const customer = await ctx.db.get(payment.customerId);
  const invoice = await ctx.db.get(payment.invoiceId);
  const who = customer?.name ?? "A customer";
  return alertEmail({
    ...c,
    eyebrow: "Payments",
    subject: `A payment from ${who} didn't go through`,
    heading: "A customer payment didn't go through",
    body: `${who}'s ${money(payment.amountCents)} card payment was declined. Nothing was charged, and the invoice is still open.`,
    tone: "warning",
    facts: [
      { label: "Customer", value: customer?.name ?? null },
      { label: "Amount", value: money(payment.amountCents) },
      { label: "Invoice", value: invoice?.number ?? null },
      { label: "Reason", value: payment.problem ?? null },
    ],
    button: { label: "Open the invoice", path: `/app/finance?tab=invoices&invoice=${encodeURIComponent(payment.invoiceId)}` },
    because: "notices about what your agents and customers did are on",
  });
}

/**
 * Cover for a lost place could not be found under the owner's callout rule: each cleaner asked and what came of it,
 * the deadline, and the visit to open. Written from the request as it is now: one covered since sends nothing.
 */
async function coverUnresolved(ctx: MutationCtx, ref: string | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("coverageRequests", ref) : null;
  const request = id ? await ctx.db.get(id) : null;
  if (!request) return { problem: "The cover request no longer exists." };
  if (request.status !== "unresolved") return { problem: "The visit was covered or closed before this notice went." };
  const job = await ctx.db.get(request.jobId);
  if (!job || job.status !== "scheduled") return { problem: "The visit is no longer scheduled." };
  const [customer, property] = await Promise.all([ctx.db.get(job.customerId), ctx.db.get(job.propertyId)]);
  const offers = (
    await ctx.db
      .query("assignments")
      .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
      .take(100)
  )
    .filter((row) => row.coverageRequestId === request._id && !(row.status === "cancelled" && row.endCause === "sending_blocked"))
    .sort((a, b) => a.offeredAt - b.offeredAt);
  const tried: { text: string; state: "done" | "failed" | "open" }[] = [];
  for (const row of offers) {
    const name = (await ctx.db.get(row.cleanerId))?.name.split(" ")[0] ?? "A cleaner";
    tried.push({ text: `Asked ${name} at ${timeOf(row.offeredAt, c.timezone)}: ${outcomeWords(row)}.`, state: row.status === "accepted" ? "done" : row.status === "offered" ? "open" : "failed" });
  }
  if (!tried.length) tried.push({ text: "No cleaner could be asked: nobody eligible was free for this visit.", state: "failed" });
  return dispatchEscalationEmail({
    ...c,
    kind: "unfilled",
    jobId: job._id,
    service: job.serviceSnapshot?.name ?? job.serviceType,
    customerName: customer?.name ?? "the customer",
    area: property ? `${property.address.city}, ${property.address.postalCode}` : null,
    startsAt: job.startsAt,
    cleanerName: null,
    tried,
    need: `Assign a cleaner yourself before ${timeOf(job.startsAt, c.timezone)}. The visit keeps its time; nothing was moved.`,
  });
}

/** A building's shift is close and still short (convex/commercialFacilities.ts), as it stands when this goes. */
async function siteShort(ctx: MutationCtx, ref: string | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("facilityAlerts", ref) : null;
  const alert = id ? await ctx.db.get(id) : null;
  const job = alert ? await ctx.db.get(alert.jobId) : null;
  if (!alert || !job || job.status !== "scheduled" || job.startsAt !== alert.startsAt) return { problem: "The shift is no longer booked at that time." };
  const [customer, property] = await Promise.all([ctx.db.get(job.customerId), ctx.db.get(job.propertyId)]);
  const assignments = await ctx.db
    .query("assignments")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(100);
  const now = staffing(job, assignments);
  if (now.open === 0) return { problem: "The shift was covered before this notice went." };
  const site = property?.label?.trim() || property?.address.line1;
  return dispatchEscalationEmail({
    ...c,
    kind: "unfilled",
    jobId: job._id,
    service: job.serviceSnapshot?.name ?? job.serviceType,
    customerName: customer?.name ?? "the client",
    area: property ? `${site}, ${property.address.city}` : null,
    startsAt: job.startsAt,
    cleanerName: null,
    tried: [
      { text: `${now.accepted} of ${now.required} ${now.required === 1 ? "place is" : "places are"} accepted.`, state: now.accepted > 0 ? "done" : "failed" },
      ...(now.offersOut > 0 ? [{ text: `${now.offersOut} ${now.offersOut === 1 ? "offer is" : "offers are"} out. An offer isn't cover until it is accepted.`, state: "open" as const }] : []),
    ],
    need: `Cover ${now.open === 1 ? "the open place" : `the ${now.open} open places`} before ${timeOf(job.startsAt, c.timezone)}. The shift keeps its time; nothing was moved.`,
  });
}

/** The texts that show what was already tried, and the word for each. */
const ESCALATION_TEXTS: Partial<Record<Doc<"messages">["purpose"], string>> = { assignment_confirmed: "Confirmed with", reconfirm: "Asked to reconfirm:", reminder: "Reminded", departure_check: "Asked if on the way:", check_in_nudge: "Asked" };

/** What Dispatch already did about this visit, from the texts it recorded. */
async function dispatchEscalation(ctx: MutationCtx, ref: string | undefined, kind: "no_check_in" | "no_show", c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("assignments", ref) : null;
  const assignment = id ? await ctx.db.get(id) : null;
  if (!assignment) return { problem: "The assignment no longer exists." };
  if (assignment.status !== "accepted") return { problem: "The cleaner is no longer on this visit, so there's nothing to escalate." };
  if (assignment.checkIn) return { problem: "The cleaner checked in before this notice went." };
  const job = await ctx.db.get(assignment.jobId);
  if (!job || job.status === "cancelled") return { problem: "The visit was cancelled before this notice went." };
  const [customer, cleaner, property] = await Promise.all([ctx.db.get(job.customerId), ctx.db.get(assignment.cleanerId), ctx.db.get(job.propertyId)]);
  const texts = (
    await ctx.db
      .query("messages")
      .withIndex("by_company_assignment", (q) => q.eq("companyId", assignment.companyId).eq("assignmentId", assignment._id))
      .take(50)
  )
    .filter((m) => ESCALATION_TEXTS[m.purpose] !== undefined)
    .sort((a, b) => a.queuedAt - b.queuedAt);
  const first = cleaner?.name.split(" ")[0] ?? "the cleaner";
  const tried = texts.map((m) => {
    const what = ESCALATION_TEXTS[m.purpose]!;
    const at = timeOf(m.sentAt ?? m.queuedAt, c.timezone);
    const delivered = m.status === "delivered" || m.status === "sent";
    return { text: `${what} ${first} by text at ${at}${delivered ? "." : ` (${m.status === "failed" ? "it didn't arrive" : "not sent"}).`}`, state: (delivered ? "done" : "failed") as "done" | "failed" };
  });
  if (assignment.contact?.contactedAt && !tried.length) tried.push({ text: `Tried to reach ${first} at ${timeOf(assignment.contact.contactedAt, c.timezone)}.`, state: "done" });
  tried.push({ text: `No check-in from ${first} yet.`, state: "failed" });
  return dispatchEscalationEmail({
    ...c,
    kind,
    jobId: job._id,
    service: job.serviceSnapshot?.name ?? job.serviceType,
    customerName: customer?.name ?? "the customer",
    area: property ? `${property.address.city}, ${property.address.postalCode}` : null,
    startsAt: job.startsAt,
    cleanerName: cleaner?.name ?? null,
    tried,
    need: kind === "no_show" ? `Confirm whether ${first} is coming, and arrange cover if not.` : `Decide whether to call ${first}, send someone else, or tell the customer the visit may start late.`,
  });
}

/**
 * The first result, or the batch summary, read from the activation's tasks as they are now. Nothing is
 * sent for a batch the Owner canceled, and a summary that would only repeat the first email is not sent.
 */
async function activation(ctx: MutationCtx, company: Doc<"companies">, kind: "first" | "summary", ref: string | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("activations", ref) : null;
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== company._id) return { problem: "The agent work no longer exists." };
  if (row.status === "canceled") return { problem: "The agent work was canceled before this notice went." };
  const tasks = await ctx.db
    .query("activationTasks")
    .withIndex("by_activation", (q) => q.eq("activationId", row._id))
    .take(20);
  const ready = tasks.filter((t) => t.outputs.length > 0 && (t.state === "completed" || t.state === "ready_for_review"));
  if (!ready.length && kind === "first") return { problem: "No result was ready when this notice went." };
  const outputs = ready.flatMap((t) => t.outputs.map((o) => ({ text: o.ref.label, state: o.state })));
  const waiting = tasks.filter((t) => t.state === "ready_for_review").map((t) => t.statusLine);
  const blockers = tasks.filter((t) => t.blocker && (t.state === "waiting_info" || t.state === "waiting_connection" || t.state === "paused")).map((t) => t.blocker!.words);
  const failed = tasks.filter((t) => t.state === "failed").length;
  if (kind === "summary") {
    const firstAt = row.noticed.firstResultAt ?? null;
    const newer = ready.filter((t) => firstAt === null || (t.finishedAt ?? 0) > firstAt + 60_000);
    if (!newer.length && !blockers.length && !failed) return { problem: "The first result email already covered everything." };
  }
  const focusTasks = ready.filter((t) => t.priority === 1);
  const lead = (focusTasks[0] ?? ready[0] ?? tasks[0])?.agent ?? "sales";
  const FOCUS_WORDS: Record<string, string> = { sales: "Get more bookings", pricing: "Set up services and pricing", booking: "Get agreements and booking ready", recruiter: "Hire cleaners", dispatch: "Stop chasing cleaners", retention: "Keep more customers" };
  const target = ready.length === 1 && ready[0].outputs.length === 1 ? { label: "Open it", path: ready[0].outputs[0].ref.href } : { label: "See your agents' work", path: `/app?activation=${row._id}` };
  return activationEmail({ ...c, kind, agent: lead as AgentId, focus: FOCUS_WORDS[row.focus] ?? "Your first work", outputs: outputs.slice(0, 8), waiting: waiting.slice(0, 5), blockers: blockers.slice(0, 4), failed, button: target });
}

/** Only the person who set Recruiter up is told they did. Anyone else hears that a teammate did, and why it reached them. */
function recruiterReason(company: Doc<"companies">, member: Doc<"members">, startedBy: Id<"members"> | undefined, role: MemberRole): string {
  return startedBy === member._id
    ? `You're receiving this because you set up Recruiter for ${company.name}.`
    : `You're receiving this because a teammate set up Recruiter for ${company.name} and you're ${ROLE_WORDS[role]}.`;
}

/**
 * Recruiter's setup has finished, or (follow-up "document") the role's document was finished after that notice:
 * written from the records as they are now, so every clause is true when it goes. The application link is the
 * role's real public address and only appears while that address really works; the document link opens that
 * exact document in this company after sign-in.
 */
async function recruiterReady(ctx: MutationCtx, company: Doc<"companies">, member: Doc<"members">, ref: string | undefined, c: Context, followUp: string | null): Promise<Built> {
  const setId = ref ? ctx.db.normalizeId("hiringRoleSets", ref) : null;
  if (setId) return recruiterRolesReady(ctx, company, member, setId, c);
  const id = ref ? ctx.db.normalizeId("recruiterOnboardings", ref) : null;
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== company._id) return { problem: "Recruiter's setup record no longer exists." };
  const facts = await noticeFacts(ctx, row);
  if (followUp === "document" && !(facts.agreement && facts.agreementReady)) return { problem: "The role's document isn't ready any more, so the follow-up wasn't sent." };
  const words = followUp === "document" ? documentWords(facts) : readyWords(facts);
  const label = facts.agreement === "employee" ? "Offer letter" : "Contractor agreement";
  const document = facts.agreement && facts.agreementId
    ? { label, path: `/app/agreements/${facts.agreementId}?company=${company._id}`, status: facts.agreementReady ? "Draft ready for review. Nothing is signed or sent until you choose." : "Not ready yet" }
    : null;
  return recruiterReadyEmail({
    ...c,
    subject: words.headline,
    heading: words.headline,
    body: words.body,
    applicationUrl: followUp === "document" ? null : facts.linkUrl,
    document,
    recruiterPath: row.status === "complete" ? `/app/agents/recruiter?company=${company._id}` : `/app/recruiter-start?company=${company._id}`,
    finished: row.status === "complete",
    inboxConnected: facts.inboxConnected,
    reason: recruiterReason(company, member, row.startedBy, c.role),
  });
}

/**
 * The role list's notice (lib/recruiter/roleSets.ts): each role's own application link and agreement draft, read now.
 * An agreement is never attached or linked publicly: the Owner opens its preview signed in.
 */
async function recruiterRolesReady(ctx: MutationCtx, company: Doc<"companies">, member: Doc<"members">, setId: Id<"hiringRoleSets">, c: Context): Promise<Built> {
  const set = await ctx.db.get(setId);
  if (!set || set.companyId !== company._id) return { problem: "The role list no longer exists." };
  const roles = await roleFacts(ctx, company, set);
  if (!roles.length) return { problem: "None of the roles exist any more, so the email wasn't sent." };
  const live = roles.filter((role) => role.link.url);
  const heading = live.length === roles.length ? (roles.length === 1 ? "Your role's application is live" : `Your ${roles.length} roles' applications are live`) : "Your Recruiter roles";
  return alertEmail({
    ...c,
    eyebrow: "Recruiter",
    subject: heading,
    heading,
    body: `Each role has its own application and its own agreement draft. Share each link with the people that role is for.`,
    tone: "info",
    facts: roles.flatMap((role) => [
      { label: `${role.title} (${role.openings} ${role.engagement === "employee" ? (role.openings === 1 ? "employee" : "employees") : role.openings === 1 ? "contractor" : "contractors"}${role.schedule ? `, ${role.schedule}` : ""})`, value: role.link.url ?? `Not live: ${role.link.why ?? "not published yet"}` },
      { label: `${role.title}: ${role.engagement === "employee" ? "offer letter" : "contractor agreement"}`, value: role.agreement ? "Draft ready for review in Selestial. Sign in to see it; nothing is signed or sent until you choose." : "Not drafted yet" },
    ]),
    note: "Nothing was sent to applicants. Agreements are never attached to this email or reachable from an application link.",
    button: { label: "Open your roles", path: "/app/agents/recruiter/hiring-setup#roles" },
    reason: recruiterReason(company, member, set.createdBy, c.role),
  });
}

async function build(ctx: MutationCtx, message: Doc<"messages">, company: Doc<"companies">, member: Doc<"members">, c: Context): Promise<Built> {
  const notice = message.notice!;
  const facts = notice.facts;
  if (notice.items && notice.items.length > 1) return recap(ctx, company, notice.items, notice.more ?? 0, c);
  switch (notice.event) {
    case "welcome":
      return welcome(ctx, company, member, c);
    case "security_change": {
      const change = securityChange(facts);
      if (!change) return { problem: "The notice didn't say what changed, so it wasn't sent." };
      return securityEmail({ ...c, change, byName: str(facts, "byName") ?? "Someone in your company", at: num(facts, "at") ?? message.queuedAt });
    }
    case "approval_needed":
      return notice.gathered ? gatheredApprovals(ctx, message, false, company, member, c) : approval(ctx, notice.ref, false, company, member, c);
    case "approval_expiring":
      return notice.gathered ? gatheredApprovals(ctx, message, true, company, member, c) : approval(ctx, notice.ref, true, company, member, c);
    case "agent_acted":
      return agentActed(ctx, company, facts, message.queuedAt, c);
    case "plan_payment_failed":
      return planPaymentFailed(ctx, company, facts, c);
    case "credits_running_low": {
      const percent = num(facts, "percent") ?? 0;
      return alertEmail({
        ...c,
        eyebrow: "Billing",
        subject: percent >= 100 ? "You've used all of this month's included credits" : `You've used ${percent}% of this month's included credits`,
        heading: percent >= 100 ? "This month's credits are used" : `${percent}% of this month's credits used`,
        body: percent >= 100 ? "AI work carries on only with credits from a pack. Everything that doesn't use AI keeps working." : "AI work pauses if the credits run out before the monthly reset. You can buy a credit pack, or move to a plan with more credits.",
        tone: percent >= 95 ? "warning" : "info",
        note: "You can change these alert levels in Plan & Usage.",
        button: { label: "See usage", path: "/app/settings/billing" },
        essential: true,
        art: "chart",
      });
    }
    case "credits_exhausted":
      return alertEmail({
        ...c,
        art: "chart",
        eyebrow: "Billing",
        subject: "Selestial Credits ran out, so AI work is paused",
        heading: "Your credits ran out",
        body: "New AI work is paused until you add credits or the monthly allowance resets.",
        tone: "warning",
        note: "Schedules, records, cleaner links and everything that doesn't use AI keep working.",
        button: { label: "Add credits", path: "/app/settings/billing" },
        essential: true,
      });
    case "customer_payment_failed":
      return customerPaymentFailed(ctx, notice.ref, c);
    case "worker_ready":
      return workerReady(ctx, company, notice.ref, c);
    case "visit_reported":
      return visitReported(ctx, company, message, c);
    case "booking_request":
    case "urgent_request":
      return bookingRequest(ctx, company, message, c);
    case "booking_confirmed_online":
      return bookingConfirmedOnline(ctx, company, notice.ref, c);
    case "customer_update_due":
    case "customer_notice_attention":
      return customerNotice(ctx, company, notice.event, facts, c);
    case "quo_attention":
      return quoAttention(ctx, company, notice.ref, facts, c);
    case "highlevel_attention":
      return highlevelAttention(ctx, company, notice.ref, facts, c);
    case "email_attention":
      return emailAttention(ctx, company, notice.ref, facts, c);
    case "highlevel_request":
      return highlevelRequest(ctx, company, notice.ref, facts, c);
    case "inbox_reconnect":
      return inboxReconnect(ctx, notice.ref, facts, c);
    case "dispatch_escalation":
      if (message.dedupeKey.includes(":site_short:")) return siteShort(ctx, notice.ref, c);
      if (message.dedupeKey.includes(":cover_unresolved:")) return coverUnresolved(ctx, notice.ref, c);
      return dispatchEscalation(ctx, notice.ref, notice.ref && message.dedupeKey.includes(":no_show:") ? "no_show" : "no_check_in", c);
    case "retention_serious":
    case "retention_attention":
    case "retention_outcome":
      return retentionCase(ctx, company, notice.event, notice.ref, facts, c);
    case "quality_serious":
    case "quality_attention":
      return qualityCase(ctx, company, notice.event, notice.ref, facts, c);
    case "care_urgent":
    case "care_attention":
      return careRequest(ctx, company, notice.event, notice.ref, facts, c);
    case "objective_attention":
    case "objective_result":
      return objectiveNotice(ctx, company, notice.event, notice.ref, c);
    case "texting_progress":
    case "texting_attention":
      return textingNotice(ctx, company, notice.ref, facts, c);
    case "plan_price_change":
      return planPriceChange(ctx, company, notice.ref, c);
    case "plan_subscription":
      return planSubscription(ctx, company, notice.ref, facts, c);
    case "founding_claimed":
      return foundingClaimed(ctx, company, notice.ref, c);
    case "plan_access":
      return planAccess(ctx, company, notice.ref, facts, c);
    case "activation_result":
      return activation(ctx, company, "first", notice.ref, c);
    case "activation_summary":
      return activation(ctx, company, "summary", notice.ref, c);
    case "launch_quality":
      return launchQuality(ctx, company, notice.ref, c);
    case "launch_care":
      return launchCare(ctx, company, c);
    case "recruiter_ready":
      return recruiterReady(ctx, company, member, notice.ref, c, typeof facts?.followUp === "string" ? facts.followUp : null);
    case "service_attention": {
      // Written from the incident as it is now: one that is already fixed sends nothing.
      const id = notice.ref ? ctx.db.normalizeId("incidents", notice.ref) : null;
      const incident = id ? await ctx.db.get(id) : null;
      if (!incident || incident.companyId !== company._id || incident.resolvedAt !== 0) return { problem: "The problem was already fixed, so the email wasn't sent." };
      return alertEmail({
        ...c,
        eyebrow: "Needs your attention",
        subject: str(facts, "title") ?? "Something in Selestial needs your attention",
        heading: str(facts, "title") ?? "Something needs your attention",
        body: str(facts, "affected") ?? "",
        tone: "warning",
        note: str(facts, "done"),
        button: { label: str(facts, "actionLabel") ?? "Open Selestial", path: str(facts, "actionPath") ?? "/app" },
        essential: true,
        because: "Selestial tells the Owner when something stops working and needs them, once per problem.",
      });
    }
    case "recruiter_attention":
    case "recruiter_activity":
      return recruiterNotice(ctx, company, notice.event, notice.ref, facts, c);
    case "prospector_attention":
    case "prospector_handoff":
      return prospectorNotice(ctx, company, notice.event, notice.ref, c);
    case "calendar_event":
      return calendarEventNotice(ctx, company, notice.ref, facts, c);
    case "inbox_mention":
      return inboxMention(ctx, company, notice.ref, c);
    case "migration_complete": {
      const id = notice.ref ? ctx.db.normalizeId("migrations", notice.ref) : null;
      const migration = id ? await ctx.db.get(id) : null;
      if (!migration || migration.companyId !== company._id) return { problem: "The migration no longer exists." };
      const failed = num(facts, "failed") ?? 0;
      const attention = Object.values(migration.summary ?? {}).reduce((n, s) => n + (s.awaiting ?? 0) + (s.error ?? 0), 0) + failed;
      return alertEmail({
        ...c,
        eyebrow: "Your migration",
        subject: attention ? "Your import is ready to review" : "Your import is in: everything is accounted for",
        heading: "Your import is ready to review",
        body: attention ? "Customers, properties and upcoming work have been imported. Some records need attention before your agents can use them." : "Everything in your files was imported, matched to a record you already had, or skipped by your choice.",
        tone: attention ? "warning" : "info",
        note: "Nothing has been sent to customers or cleaners. Imported visits, recurring services and team members wait until you release them.",
        facts: [
          { label: "Created", value: String(num(facts, "created") ?? 0) },
          { label: "Updated", value: String(num(facts, "updated") ?? 0) },
          { label: "Matched to existing records", value: String(num(facts, "linked") ?? 0) },
          { label: "Skipped", value: String(num(facts, "skipped") ?? 0) },
          { label: "Failed", value: String(failed) },
          ...(attention ? [{ label: "Need your attention", value: String(attention) }] : []),
        ],
        button: { label: "Review your import", path: "/app/migration?step=verify" },
      });
    }
    case "support_summary":
      return alertEmail({
        ...c,
        eyebrow: "Support access",
        subject: "What Selestial Support changed in your workspace",
        heading: "Selestial Support finished helping",
        body: str(facts, "summary") ?? "Selestial Support made changes in your workspace.",
        tone: "info",
        note: str(facts, "reason") ? `Why we were there: ${str(facts, "reason")}` : null,
        facts: [{ label: "Changes", value: String(num(facts, "changes") ?? 0) }],
        button: { label: "See support access history", path: "/app/settings/support-access" },
        essential: true,
        because: "Selestial tells the Owner whenever its support team changes something in the workspace.",
      });
    case "support_received":
    case "support_reply":
    case "support_needs_info":
    case "support_resolved":
      return supportNotice(ctx, company, member, notice.event, notice.ref, facts, c);
    case "support_ai_answer":
    case "support_ai_followup":
      return supportAiNotice(ctx, message, c);
    case "weekly_digest": {
      const weekStart = num(facts, "weekStart");
      if (weekStart === null) return { problem: "The notice didn't say which week it was for." };
      return weeklyDigestEmail({ ...c, memberName: member.name, ...(await weeklyDigestData(ctx, company, member, weekStart)) });
    }
  }
}

/** The request a support notice is about, if it is still this person's own request in this company. */
async function supportRequestFor(ctx: MutationCtx, company: Doc<"companies">, member: Doc<"members">, ref: string | undefined): Promise<Doc<"supportRequests"> | null> {
  const id = ref ? ctx.db.normalizeId("supportRequests", ref) : null;
  const request = id ? await ctx.db.get(id) : null;
  return request && request.companyId === company._id && request.requesterId === member._id && request.stage === "team" ? request : null;
}

/**
 * Help & Support updates, to the person who asked and nobody else, written from the request as it is now. A
 * staff reply is quoted; staff-only notes, diagnostics and other requests are never read here.
 */
async function supportNotice(ctx: MutationCtx, company: Doc<"companies">, member: Doc<"members">, event: "support_received" | "support_reply" | "support_needs_info" | "support_resolved", ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const request = await supportRequestFor(ctx, company, member, ref);
  if (!request) return { problem: "The request isn't this person's any more, so nothing was sent." };
  const base = { ...c, replyByEmail: supportDomain() !== null, button: { label: "Open your request", path: `/app/help/requests/${request._id}` } };
  const rows = [
    { label: "Reference", value: request.reference },
    { label: "About", value: request.subject },
    { label: "Status", value: CUSTOMER_STATUS_WORDS[customerStatusOf(request.state)] },
  ];
  if (event === "support_received") {
    return supportEmail({ ...base, subject: `We have your request (${request.reference})`, heading: "We have your request", body: "A person on Selestial's support team will read it. We'll reply in Help & Support in the app and by email.", facts: rows });
  }
  if (event === "support_resolved") {
    if (request.state !== "resolved" || !request.resolution) return { problem: "The request was reopened before this went." };
    return supportEmail({ ...base, subject: `Resolved: ${request.subject} (${request.reference})`, heading: "Your request is resolved", body: request.resolution.summary, facts: rows, note: "Not fixed after all? Reply within 30 days and the same request reopens with its history." });
  }
  const messageId = str(facts, "messageId");
  const id = messageId ? ctx.db.normalizeId("supportMessages", messageId) : null;
  const message = id ? await ctx.db.get(id) : null;
  if (!message || message.requestId !== request._id || message.author !== "staff") return { problem: "The reply isn't on this request any more." };
  const by = message.staffName ? `${message.staffName} at ${SUPPORT_NAME}` : SUPPORT_NAME;
  if (event === "support_needs_info") {
    return supportEmail({ ...base, subject: `We need something from you (${request.reference})`, heading: "We need something from you", body: "To carry on with your request, Selestial Support needs the details below.", quote: { by, text: message.body }, facts: rows, tone: "warning", note: "Your request waits on you until you answer." });
  }
  return supportEmail({ ...base, subject: `Re: ${request.subject} (${request.reference})`, heading: "Selestial Support replied", body: "Here's the reply to your request.", quote: { by, text: message.body }, facts: rows });
}

/**
 * A reply from the email support agent, asked again as it goes (lib/support/emailCase.ts noticeNow). The words were checked
 * when they were written; the sender, the links and where replies go are only ever decided here.
 */
async function supportAiNotice(ctx: MutationCtx, message: Doc<"messages">, c: Context): Promise<Built> {
  const now = await noticeNow(ctx, message, Date.now());
  if (!now.ok) return { problem: now.problem, ...(now.refusal ? { refusal: now.refusal } : {}) };
  return supportAiEmail({ ...c, subject: now.subject, text: now.text, reference: now.request.reference, step: now.step, requestPath: `/app/help/requests/${now.request._id}`, replyByEmail: supportDomain() !== null, checkIns: now.reminder });
}

/**
 * A business texting moment, read from the request as it is now: a notice whose moment has passed (the
 * owner already sent the correction, texting is ready again) sends nothing.
 */
async function textingNotice(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("textingRequests", ref) : null;
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== company._id) return { problem: "The texting request no longer exists." };
  const kind = str(facts, "kind");
  const number = row.phoneNumber.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");
  const base = { ...c, eyebrow: "Business texting", essential: true, because: "you're the Owner, and business texting is part of your account" };
  const open = (step: string, label: string) => ({ label, path: `/app/texting?step=${step}` });
  switch (kind) {
    case "requested":
    case "resubmitted":
      if (row.status !== "requested") return { problem: "Selestial already acted on the request." };
      return alertEmail({ ...base, tone: "info", subject: kind === "resubmitted" ? "Your corrected texting details are with Selestial" : "Selestial received your texting setup", heading: kind === "resubmitted" ? "We have your corrections" : "We have your texting setup", body: "A person at Selestial checks it first. Nothing is filed with the carriers or charged until it's approved. We'll email you when something needs you.", button: open("progress", "See where it stands") });
    case "needs_you": {
      if (row.status !== "needs_you" || !row.needs) return { problem: "Nothing needs the Owner any more." };
      const title = row.needs.kind === "code" ? "Confirm it's you" : row.needs.kind === "number" ? "Choose another texting number" : "A change is needed for business texting";
      const step = row.needs.kind === "number" ? "number" : row.needs.kind === "code" ? "progress" : row.needs.fields.length ? "business" : "permission";
      return alertEmail({ ...base, tone: "warning", subject: title, heading: title, body: row.needs.words, note: row.needs.kind === "correction" ? "Everything you filled in is kept. Only what's asked needs changing." : null, button: open(step, row.needs.kind === "code" ? "Enter the code" : "Make the change") });
    }
    case "campaign_approved":
      if (row.status === "active" || row.campaignApprovedAt === undefined) return { problem: "Texting is already ready, or approval was withdrawn." };
      return alertEmail({ ...base, tone: "info", subject: "The carriers approved your texting registration", heading: "Approved. Your number is being connected", body: "The carriers approved how your business will text. Your number is being bought and connected now, which can take a few business days. Texts wait until it's done, and we'll email you when your agents can start.", button: open("progress", "See where it stands") });
    case "active":
      if (row.status !== "active") return { problem: "Texting isn't ready any more." };
      return alertEmail({ ...base, tone: "info", subject: `Business texting is ready on ${number}`, heading: "Your business can text", body: `Texts now go out from ${number}, under your own registration. Your agents can send the kinds of texts you registered, to people who agreed to them.`, facts: [{ label: "Number", value: number }], button: open("progress", "See what your agents can send") });
    case "interrupted":
      if (row.status !== "interrupted") return { problem: "Texting is running again." };
      return alertEmail({ ...base, tone: "danger", subject: "Business texting is paused", heading: "The carriers paused your texting", body: "Texts from your number are on hold. Selestial is looking into it with the carriers and will tell you if anything is needed from you. Nothing is sent while it's paused.", button: open("progress", "See what's happening") });
    case "rejected":
      if (row.status !== "rejected") return { problem: "The request is no longer turned down." };
      return alertEmail({ ...base, tone: "warning", subject: "Your texting setup wasn't approved", heading: "Selestial review didn't approve your texting setup", body: `${row.note ? `Selestial review said: "${row.note}" ` : ""}Nothing was filed with the carriers and nothing was charged. Your answers are saved: you can change them and submit again.`, button: open("review", "Review your setup") });
    case "failed":
      if (row.status !== "failed") return { problem: "The request is moving again." };
      return alertEmail({ ...base, tone: "warning", subject: "Your texting setup has stopped for now", heading: "We hit a problem setting up your texting", body: "We hit a problem on our side while setting up business texting and are looking into it. You don't need to do anything right now. Nothing more is charged while it's stopped, and we'll email you when it moves again or if we need something from you.", button: open("progress", "See where it stands") });
    case "release_requested": {
      const transfer = str(facts, "needs") === "port_out";
      if (row.status === "released") return { problem: "The number has already been given up." };
      return alertEmail({ ...base, tone: "info", subject: transfer ? `We have your request to move ${number}` : `We have your request to release ${number}`, heading: transfer ? "Your request to move your number" : "Your request to release your number", body: transfer ? `Selestial received your request to move ${number} to another provider. Your new provider starts the transfer, which typically takes several business days. Until it completes, the number keeps working here, Selestial won't release it, and its monthly number and registration fees continue.` : `Selestial received your request to release ${number}. A person at Selestial reviews it, typically within 2 business days. Until the release completes, the number keeps working and its monthly number and registration fees continue. You can cancel the request until then. Once released, the number can't be recovered.`, facts: [{ label: "Number", value: number }], button: open("progress", "See the request") });
    }
    case "released":
    case "transfer_completed":
      if (row.status !== "released") return { problem: "The number is still set up." };
      return alertEmail({ ...base, tone: "info", subject: kind === "released" ? `${number} has been released` : `${number} has moved to your new provider`, heading: kind === "released" ? "Your texting number was released" : "Your number's transfer is complete", body: kind === "released" ? `${number} is no longer yours on Selestial and can't be recovered. Texts to it won't reach you, its carrier registration has ended, and Selestial sends no more texts for your business. Its monthly number and registration fees have stopped. Setup fees already paid aren't refunded.` : `${number} now belongs to your new provider. Selestial sends no more texts from it, and its monthly number and registration fees here have stopped. Setup fees already paid aren't refunded.`, facts: [{ label: "Number", value: number }], button: open("progress", "Open business texting") });
  }
  return { problem: "This texting notice is out of date." };
}

/**
 * The Selestial plan is unpaid (convex/billingLock.ts). Each notice is checked against the record as it
 * is when it goes: a payment that arrived in between means the warning is not sent.
 */
async function planAccess(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("billingDunning", ref) : null;
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== company._id) return { problem: "The unpaid invoice is no longer on record." };
  const kind = str(facts, "kind");
  const amount = money(row.amountCents, row.currency);
  const base = { ...c, eyebrow: "Billing", essential: true, because: "you're the Owner, and the plan payment is part of your account" };
  const pay = { label: row.hostedUrl ? "Pay now to keep access" : "Update payment method", path: "/app" };
  const lockAt = lockDueAt(row.firstFailedAt);
  const stopAt = row.lockedAt !== undefined ? stopDueAt(row.lockedAt) : null;
  const open = row.resolvedAt === undefined;
  switch (kind) {
    case "needs_authentication":
      if (!open || row.lockedAt !== undefined) return { problem: "The payment was settled, or the account already locked, before this notice went." };
      return alertEmail({
        ...base,
        tone: "warning",
        subject: "Your bank needs you to approve your Selestial payment",
        heading: "Approve your payment",
        body: `Your bank asked for a quick check before it pays ${amount} for your Selestial plan. Open Billing in Selestial and choose Pay: your bank's approval step opens right there.`,
        note: `Nothing has changed yet. If it isn't approved by ${when(lockAt, c.timezone)}, your team can't open the workspace until it's paid.`,
        facts: [{ label: "Amount due", value: amount }],
        button: { label: "Approve the payment", path: "/app/settings/billing?tab=billing" },
      });
    case "first_failure":
      if (!open || row.lockedAt !== undefined) return { problem: "The payment was settled, or the account already locked, before this notice went." };
      return alertEmail({
        ...base,
        tone: "warning",
        subject: "Your Selestial payment didn't go through",
        heading: "Your payment didn't go through",
        body: `We couldn't collect ${amount} for your Selestial plan. Nothing has changed, and we'll try again${row.nextAttemptAt ? ` on ${when(row.nextAttemptAt, c.timezone)}` : " tomorrow"}.`,
        note: `We try once a day, 3 times in all. If it's still unpaid on ${when(lockAt, c.timezone)}, your team can't open the workspace until it's paid. Your agents and your customers' booking pages keep running.`,
        facts: [
          { label: "Amount due", value: amount },
          { label: "Tried", value: when(row.lastFailedAt, c.timezone) },
          { label: "Reason", value: row.lastFailure ?? null },
        ],
        button: { label: "Update payment method", path: "/app/settings/billing" },
      });
    case "lock_soon":
      if (!open || row.lockedAt !== undefined) return { problem: "The payment was settled, or the account already locked, before this notice went." };
      return alertEmail({
        ...base,
        tone: "danger",
        subject: `Your Selestial account locks on ${when(lockAt, c.timezone)} unless it's paid`,
        heading: "Your account locks soon",
        body: `We tried to collect ${amount} for your Selestial plan ${row.attempts} times and couldn't. If it's still unpaid on ${when(lockAt, c.timezone)}, your team can't open the workspace until it's paid.`,
        note: "Your agents and your customers' booking pages keep running for 7 days after the lock. Pay before then and nothing changes.",
        facts: [
          { label: "Amount due", value: amount },
          { label: "Failed attempts", value: String(row.attempts) },
          { label: "Locks on", value: when(lockAt, c.timezone) },
          { label: "Reason", value: row.lastFailure ?? null },
        ],
        button: pay,
      });
    case "locked":
      if (!open || row.lockedAt === undefined) return { problem: "The account was reopened before this notice went." };
      return alertEmail({
        ...base,
        tone: "danger",
        subject: "Your Selestial account is locked until the payment goes through",
        heading: "Your account is locked",
        body: `${amount} for your Selestial plan is still unpaid, so your team can't open the workspace. Pay the past-due amount and everything opens again at once, just as you left it.`,
        note: `Your agents, integrations and your customers' booking pages are still running. If it stays unpaid, they stop on ${stopAt ? when(stopAt, c.timezone) : "day 14"}. Your records are safe either way.`,
        facts: [
          { label: "Amount due", value: amount },
          { label: "Failed attempts", value: String(row.attempts) },
          { label: "Last tried", value: when(row.lastFailedAt, c.timezone) },
          { label: "Reason", value: row.lastFailure ?? null },
        ],
        button: pay,
      });
    case "payment_returned":
      // A bank payment that was processing failed, and the account locked again (lib/billing/provisional.ts).
      if (!open || row.processingSince !== undefined || company.billingLockedAt === undefined) return { problem: "The payment went through, or the account reopened, before this notice went." };
      return alertEmail({
        ...base,
        tone: "danger",
        subject: "Your bank didn't complete your Selestial payment",
        heading: "Your payment didn't go through",
        body: `Your bank didn't complete the payment of ${amount} for your Selestial plan, so nothing was taken and your workspace is locked again. Pay the past-due amount with any payment method and it opens again at once.`,
        note: "Your records are safe, and your customers' booking pages are still working.",
        facts: [{ label: "Amount due", value: amount }],
        button: pay,
      });
    case "stopped":
      if (!open || row.stoppedAt === undefined) return { problem: "The account was reopened before this notice went." };
      return alertEmail({
        ...base,
        tone: "danger",
        subject: "Your Selestial agents have stopped",
        heading: "Your agents have stopped",
        body: `${amount} for your Selestial plan has been unpaid since ${when(row.firstFailedAt, c.timezone)}, so your agents are paused and integrations have stopped. Your customers can still book, open quotes and pay you.`,
        note: "Pay the past-due amount and everything starts again at once, with your agents as you left them. Your records are kept.",
        facts: [{ label: "Amount due", value: amount }],
        button: pay,
      });
    case "canceled":
      return alertEmail({
        ...base,
        tone: "danger",
        subject: "Your Selestial plan was canceled",
        heading: "Your plan was canceled",
        body: `The plan stayed unpaid, so Selestial canceled it. Your company's records are kept, and choosing a plan again brings your workspace and agents back.`,
        facts: [{ label: "Unpaid", value: amount }],
        button: { label: "Choose a plan", path: "/app/settings/billing" },
      });
    case "reinstated":
      if (row.resolution === "canceled") return { problem: "The plan was canceled, not reinstated." };
      return alertEmail({
        ...base,
        tone: "info",
        subject: "Your Selestial account is open again",
        heading: "Thanks, you're all set",
        body: "The payment went through. Your workspace is open again and everything is running as you left it.",
        facts: [{ label: "Paid", value: row.resolution === "paid" ? amount : null }],
        button: { label: "Open Selestial", path: "/app" },
      });
  }
  return { problem: "This billing notice is out of date." };
}

/**
 * The early-user price is ending (convex/earlyOffer.ts): sent once, about 30 days before. Read again when it
 * goes: a company that cancelled meanwhile, or whose offer already ended, is not told about a price it won't pay.
 */
async function planPriceChange(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("earlyOffers", ref) : null;
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== company._id || row.state !== "claimed" || !row.offerEndsAt) return { problem: "The early-user price is no longer on this plan." };
  const account = await ctx.db
    .query("billingAccounts")
    .withIndex("by_company_env", (q) => q.eq("companyId", company._id).eq("env", row.env))
    .unique();
  if (!account?.plan || account.subscription.endsAt !== null) return { problem: "The plan is ending, so its price won't change." };
  const date = dateOnly(row.offerEndsAt, c.timezone);
  const full = money(EARLY_OFFER_FULL_CENTS);
  const early = money(earlyCentsOf(account.autumnPlanId));
  return alertEmail({
    ...c,
    eyebrow: "Billing",
    tone: "info",
    essential: true,
    because: "you're the Owner, and the plan price is part of your account",
    subject: `Your Selestial price changes to ${full} a month on ${date}`,
    heading: `Your early-user price ends on ${date}`,
    body: `Your first 12 months of Operate at ${early} a month end on ${date}. From that date Operate is ${full} a month, charged on your usual billing day. Nothing else changes: the same agents, features and monthly credits.`,
    note: "You don't need to do anything. If you'd rather not continue, you can cancel in Plan & usage before that date and the plan stays active until it.",
    facts: [
      { label: "Changes on", value: date },
      { label: "Price until then", value: `${early} a month` },
      { label: "Price from then", value: `${full} a month` },
    ],
    button: { label: "Open Plan & Usage", path: "/app/settings/billing" },
  });
}

/** Founding Access: the first payment at the founding price went through (convex/lib/billing/earlyOffer.ts, onAccountSynced). */
async function foundingClaimed(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, c: Context): Promise<Built> {
  const id = ref ? ctx.db.normalizeId("earlyOffers", ref) : null;
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== company._id || row.state !== "claimed" || !row.offerEndsAt) return { problem: "The founding price is no longer on this plan." };
  const account = await ctx.db
    .query("billingAccounts")
    .withIndex("by_company_env", (q) => q.eq("companyId", company._id).eq("env", row.env))
    .unique();
  const early = money(earlyCentsOf(account?.autumnPlanId));
  const date = dateOnly(row.offerEndsAt, c.timezone);
  return alertEmail({
    ...c,
    eyebrow: "Founding Access",
    tone: "info",
    essential: true,
    because: "you're the Owner, and the plan price is part of your account",
    subject: "Your Selestial founding access is confirmed",
    heading: "Welcome, founding customer",
    body: `Your first payment went through, so your founding price of ${early} a month applies until ${date}. From then Operate is ${money(EARLY_OFFER_FULL_CENTS)} a month. Sales, Recruiter, Dispatch and Retention are on your plan, and Quality is included for as long as you keep a plan.`,
    note: "Next: setup. Tell Selestial about your services, prices and how you book, and bring over your customer records when you're ready. Nothing goes live until you release it.",
    facts: [
      { label: "Founding price", value: `${early} a month` },
      { label: "Until", value: date },
      { label: "Then", value: `${money(EARLY_OFFER_FULL_CENTS)} a month` },
    ],
    button: { label: "Start setup", path: "/app/founding" },
  });
}

/**
 * The subscription itself (convex/cancellation.ts, convex/billing.ts subscriptionNotices): a retention
 * discount applied, a cancellation scheduled, a reactivation, access ended. Each is checked against the
 * record as it is when it goes, so a cancellation taken back in between sends no cancellation email.
 */
async function planSubscription(ctx: MutationCtx, company: Doc<"companies">, ref: string | undefined, facts: NoticeFacts | undefined, c: Context): Promise<Built> {
  const kind = str(facts, "kind");
  const base = { ...c, eyebrow: "Billing", essential: true, because: "you're the Owner, and the subscription is part of your account" };
  const button = { label: "Open Plan & Usage", path: "/app/settings/billing" };
  if (kind === "offer_applied") {
    const id = ref ? ctx.db.normalizeId("retentionOffers", ref) : null;
    const row = id ? await ctx.db.get(id) : null;
    if (!row || row.companyId !== company._id || row.state !== "applied") return { problem: "The discount is no longer on record as applied." };
    const first = row.renewals[0];
    const pay = (cents: number) => money(cents, row.currency);
    return alertEmail({
      ...base,
      tone: "info",
      subject: row.renewals.length === 1 ? `Your ${row.percent}% discount is on your next Selestial payment` : `Your ${row.percent}% discount is on your next ${row.renewals.length} Selestial payments`,
      heading: `${row.percent}% off ${row.renewals.length === 1 ? "your next payment" : `your next ${row.renewals.length} payments`}`,
      body: `Thanks for staying with Selestial. Your subscription stays active, and ${row.renewals.length === 1 ? `your next payment on ${dateOnly(first.at, c.timezone)} is ${pay(first.totalCents)} instead of ${pay(first.baseCents)}` : `each of your next ${row.renewals.length} monthly payments is ${row.percent}% off`}. Your normal price of ${pay(row.resumesCents)} a month resumes on ${dateOnly(row.resumesAt, c.timezone)}.`,
      note: "The discount applies to your subscription only. SMS, email, credits and other usage charges are unchanged. Taxes, if applicable, are additional.",
      facts: [...row.renewals.map((r) => ({ label: dateOnly(r.at, c.timezone), value: `${pay(r.totalCents)} (saves ${pay(r.discountCents)})` })), { label: "From then", value: `${pay(row.resumesCents)} a month` }],
      button,
    });
  }
  const account = await ctx.db
    .query("billingAccounts")
    .withIndex("by_company_env", (q) => q.eq("companyId", company._id).eq("env", (str(facts, "env") ?? "production") as "sandbox" | "production"))
    .unique();
  if (kind === "cancel_scheduled") {
    const endsAt = account?.subscription.endsAt ?? null;
    if (!account?.plan || endsAt === null) return { problem: "The subscription was reactivated before this notice went." };
    const date = dateOnly(endsAt, c.timezone);
    return alertEmail({
      ...base,
      tone: "info",
      subject: `Your Selestial subscription is canceled. Access continues until ${date}`,
      heading: "Your subscription is canceled",
      body: `It won't renew. You can keep using Selestial until ${date}, and your agents keep working until then. After that, agents stop and no new messages are sent from Selestial.`,
      note: "Changed your mind? Reactivate any time before that date in Plan & Usage. Nothing is charged until your normal renewal.",
      facts: [
        { label: "Access until", value: date },
        { label: "Renewal", value: "Off" },
      ],
      button: { label: "Reactivate subscription", path: "/app/settings/billing" },
    });
  }
  if (kind === "reactivated") {
    if (!account?.plan || account.subscription.endsAt !== null) return { problem: "The subscription is set to end again, so this notice wasn't sent." };
    const renews = account.subscription.periodEnd;
    return alertEmail({
      ...base,
      tone: "info",
      subject: "Your Selestial subscription is reactivated",
      heading: "Your subscription is reactivated",
      body: `It renews as usual${renews ? ` on ${dateOnly(renews, c.timezone)}` : ""}. Nothing was charged for reactivating, and your agents carry on.`,
      button,
    });
  }
  if (kind === "ended") {
    if (account?.plan) return { problem: "The company has an active plan again." };
    return alertEmail({
      ...base,
      tone: "info",
      subject: "Your Selestial subscription has ended",
      heading: "Your subscription has ended",
      body: "Your agents have stopped and Selestial no longer sends messages for your business. Your records are still in your workspace: you can sign in, export or delete them from Settings.",
      note: "Choose a plan in Plan & Usage to start again. Nothing that was scheduled before is sent again on its own.",
      button,
    });
  }
  return { problem: "Unknown subscription notice." };
}

const EARLY_OFFER_FULL_CENTS = PLANS[EARLY_OFFER.plan].monthlyCents;

function dateOnly(at: number, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "long", day: "numeric", year: "numeric" }).format(new Date(at));
  } catch {
    return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }).format(new Date(at));
  }
}

/** Keeps support mail in the thread it answers, for a request that began as an email. Automatic replies say that they are. */
async function supportThread(ctx: MutationCtx, ref: string | undefined, automatic: boolean): Promise<Record<string, string>> {
  const id = ref ? ctx.db.normalizeId("supportRequests", ref) : null;
  const answers = id ? (await caseFor(ctx, id))?.thread?.messageId : undefined;
  return { ...(answers ? { "In-Reply-To": answers, References: answers } : {}), ...(automatic ? { "Auto-Submitted": "auto-replied" } : {}) };
}

async function supportReplyTo(ctx: MutationCtx, ref: string | undefined): Promise<string | null> {
  const id = ref ? ctx.db.normalizeId("supportRequests", ref) : null;
  const request = id ? await ctx.db.get(id) : null;
  return request ? replyAddressFor(request) : null;
}

/** The notice as it should go now, or why it shouldn't. */
export async function composeNotice(ctx: MutationCtx, message: Doc<"messages">, now: number): Promise<Composed> {
  if (!message.notice || !message.memberId || !message.to) return { ok: false, problem: "The notice is missing who it's for." };
  const member = await ctx.db.get(message.memberId);
  if (!member || member.companyId !== message.companyId || member.status !== "active") return { ok: false, problem: "The person no longer has access to this company." };
  const company = await ctx.db.get(message.companyId);
  if (!company) return { ok: false, problem: "The company no longer exists." };
  const role = roleOf(member.role);
  const info = EVENT_INFO[message.notice.event];
  if (!emailOn(await preferencesOf(ctx, company._id, member._id), info.category, role)) return { ok: false, problem: "Turned off in their notification settings before it went." };
  // An address change since it was planned: it goes to the address on the member now, or not at all.
  if (member.email.trim().toLowerCase() !== message.to) return { ok: false, problem: "The person's email address changed before it went." };
  const suppressed = await noticeSuppression(ctx, message.to);
  if (suppressed) return { ok: false, problem: SUPPRESSION_WORDS[suppressed.reason], refusal: "suppressed" };
  if (info.priority !== "critical") {
    const until = quietUntil(now, company.timezone, NIGHT);
    if (until !== null) return { ok: false, problem: "Waiting for the morning: only critical notices go overnight.", retryAt: until };
  }
  const automatic = isAiNotice(message);
  const sender = platformSender(automatic ? AI_NAME : undefined);
  if (!sender.ok) return { ok: false, problem: sender.words };
  const unsubscribe = CATEGORY_INFO[info.category].unsubscribable && unsubscribable(message.notice.event) ? await unsubscribeFor(message._id) : null;
  const context: Context = { companyName: company.name, timezone: company.timezone, role, origin: appOrigin(), unsubscribeUrl: unsubscribe?.pageUrl ?? null };
  const built = await build(ctx, message, company, member, context);
  if ("problem" in built) return { ok: false, problem: built.problem, ...(built.refusal ? { refusal: built.refusal } : {}) };
  // A support update's replies go to its request's own address, so a reply finds the request (never by subject).
  const supportReply = message.notice.event.startsWith("support_") && message.notice.event !== "support_summary" ? await supportReplyTo(ctx, message.notice.ref) : null;
  const replyTo = supportReply ?? sender.replyTo;
  return { ok: true, email: built, from: sender.from, ...(replyTo ? { replyTo } : {}), headers: { ...(unsubscribe?.headers ?? {}), ...(message.notice.event.startsWith("support_") ? await supportThread(ctx, message.notice.ref, automatic) : {}) } };
}

