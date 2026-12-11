import { memberMayUse, outsideAreaWords, type Area } from "../areas";
/**
 * What Company Chat can do: the server-side capability registry (docs/chat/00-architecture.md, section
 * "Capabilities"). A model chooses a tool and its inputs; it never writes to the database. Each tool:
 *  - is listed with what it touches (read, draft, write, or unavailable) and the least role that may use it;
 *  - checks its input against its own schema, whatever the model was told;
 *  - reads the record again and checks the company, the member's current role and, for a specialist's
 *    action, that agent's authority at that moment;
 *  - says plainly when it cannot run, and why, instead of pretending.
 *
 * A tool marked `confirm` does nothing until the person approves its exact preview in the chat. The
 * approval is bound to that preview: if what it would change has changed, it no longer applies.
 *
 * The tools are the same business functions the rest of Selestial uses (tasks, Dispatch and Recruiter
 * tools, hiring needs), so a chat cannot do anything the product's own rules would not allow.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { checkedNeed, openNeed } from "../../hiringNeeds";
import { authorityFor } from "../authority";
import { agentVerdict } from "../billing/access";
import { AGENT_PROFILES } from "../departments";
import { runTool as dispatchTool, type ToolInput as DispatchInput, type ToolName as DispatchToolName } from "../dispatch/tools";
import { coverKey, currentCoverAction } from "../dispatch/workflow";
import { jobAssignments } from "../dispatch/facts";
import { money } from "../dispatch/pay";
import { userError } from "../errors";
import type { Actor } from "../events";
import { runTool as recruiterTool, type ToolInput as RecruiterInput, type ToolName as RecruiterToolName } from "../recruiter/tools";
import { isManager, isOwner, type Role } from "../roles";
import { AGENTS, type Agent } from "../statuses";
import { assistantAuthor, chatRecord } from "./origin";

export { assistantAuthor, chatRecord };
import { qualityTaskHidden } from "../quality/cases";
import { liveTaskByKey, openTask } from "../taskState";
import { addLocalDays, atLocalMinute, clock, dayName } from "../time";
import { createArtifact, readableArtifact, reviseArtifact, setArtifactState, STATE_WORDS, unresolvedFields, versionOf } from "./artifacts";
import { CalcError, evaluate } from "./calc";
import { check, jsonSchema, stableHash, type Field } from "./fields";
import { compareScenarios, PricingError, type PricingInput } from "./pricing";
import { AGREEMENT_TOOLS } from "./agreementTools";
import { BOOKING_TOOLS } from "./bookingTools";
import { CLEANER_TOOLS } from "./cleanerTools";
import { SERVICE_TOOLS } from "./serviceTools";
import { CALENDAR_TOOLS } from "./calendarTools";
import { GOOGLE_TOOLS } from "./googleTools";
import { KNOWLEDGE_TOOLS } from "./knowledgeTools";
import { MARKETING_TOOLS } from "./marketingTools";
import { PROSPECTOR_TOOLS } from "./prospectorTools";
import { SALES_TOOLS } from "./salesTools";
import { describeOpportunity, opportunityLink, PIPELINE_TOOLS } from "./pipelineTools";
import { APPLICANT_LIST_TOOLS } from "./applicantListTools";
import { view } from "../sales/agentOpportunity";
import { FINANCE_TOOLS } from "./financeTools";
import { CLIENT_TOOLS } from "./clientTools";
import { QUALITY_TOOLS } from "./qualityTools";
import { CARE_TOOLS } from "./careTools";
import { RETENTION_TOOLS } from "./retentionTools";
import { RECRUITER_SETUP_TOOLS } from "./recruiterSetupTools";
import { PLAN_TOOLS } from "./planTools";
import { OPERATIONS_TOOLS } from "./operationsTools";
import { APPLICANT_BRIEF_TOOLS } from "./applicantBriefTools";
import { AGENT_TEAM_TOOLS } from "./agentTeamTools";
import { localDay } from "./localDay";
import { ARTIFACT_KINDS, ARTIFACT_STATES, type ArtifactKind, type ArtifactState, type Link, type RecordRef } from "./schema";
import type { Work } from "./work";
import { featureOn, ownedAsset, queueGeneration, settingFor, capabilityFor, checkedParams } from "../ai/media";
import { resolve as resolveCapability } from "../ai/registry";
import { allowanceRow, mediaAllowance, monthKey } from "../ai/usage";
import { priceSummary, scheduleFacts } from "../services/engine";
import type { Schedule } from "../services/spec";
import { publishedCatalog } from "../services/store";
import { amountRequested, invoiceState, STATE_WORDS as FINANCE_STATE_WORDS } from "../finance/invoiceState";

// ── Types ────────────────────────────────────────────────────────────────────────────────────────

export type ToolCtx = MutationCtx & {
  company: Doc<"companies">;
  member: Doc<"members">;
  role: Role;
  conversationId: Id<"conversations">;
  runId: Id<"chatRuns">;
  /** Names this one action. A specialist tool is recorded under it, so a retry is carried out once. */
  idempotencyKey: string;
  /**
   * Set when an agent runs this tool for someone (agents/tools/workspace.ts), outside any Company Chat: there is no
   * conversation or chat run then, and what the tool writes is recorded as that agent's work.
   */
  agentRun?: { id: Id<"agentRuns">; agent: Agent };
};

export type Preview = { summary: string; lines: string[]; bindsTo: string };

export type Outcome =
  | { status: "done" | "proposed"; summary: string; data: Record<string, unknown>; link?: Link; record?: RecordRef; artifact?: { artifactId: Id<"chatArtifacts">; version: number }; agreement?: { agreementId: Id<"agreements">; version: number }; plan?: { planId: Id<"configurationPlans"> } }
  | { status: "refused" | "unavailable"; why: string; data?: Record<string, unknown> }
  | { status: "needs_approval"; preview: Preview }
  /** Needs a model or the search index: prepared here, performed by the run engine (work.ts). */
  | { status: "deferred"; work: Work; record?: RecordRef };

export type ToolKind = "read" | "draft" | "write" | "unavailable";

/** The specialist whose work a tool is. Shown to the person only when the tool really ran that specialist's function. */
export type Specialist = "marketing" | "sales" | "retention" | "dispatch" | "quality" | "customer-care" | "recruiter" | "prospector";

export type ChatTool = {
  name: string;
  /** What the person sees while it runs, for example "Checking the schedule". */
  label: string;
  description: string;
  input: Extract<Field, { type: "object" }>;
  kind: ToolKind;
  minimumRole: Role;
  specialist?: Specialist;
  /** Also offered in these specialists' own conversations, though it isn't theirs (a configuration plan spans domains). */
  alsoIn?: readonly ("recruiter" | "marketing")[];
  /** The access area the tool reads or changes. Recruiter's tools are Recruiting unless they say otherwise. */
  area?: Area;
  /** The person approves the exact preview before anything happens. */
  confirm?: boolean;
  /** For a `confirm` tool: what approving will do, bound to the state it was shown for. */
  preview?: (ctx: ToolCtx, args: Record<string, unknown>) => Promise<Outcome>;
  run: (ctx: ToolCtx, args: Record<string, unknown>) => Promise<Outcome>;
};

const ROLE_RANK: Record<Role, number> = { office: 0, manager: 1, owner: 2 };
export const roleAllows = (role: Role, minimum: Role) => ROLE_RANK[role] >= ROLE_RANK[minimum];

const refused = (why: string, data?: Record<string, unknown>): Outcome => ({ status: "refused", why, data });
const unavailable = (why: string): Outcome => ({ status: "unavailable", why });
const DAY = 24 * 60 * 60 * 1000;

// ── Small helpers ────────────────────────────────────────────────────────────────────────────────

export { localDay };

/** "2027-03-02" or "2027-03-02T15:30" on the company's clock. */
function localInstant(value: string, timezone: string): number {
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(value.trim());
  if (!match) throw userError(`"${value}" is not a date (YYYY-MM-DD, optionally THH:MM).`);
  const day = localDay(match[1], timezone);
  if (!match[2]) return atLocalMinute(day, 17 * 60, timezone);
  const [hour, minute] = [Number(match[2]), Number(match[3])];
  // A time that does not exist ("25:30") is refused, and the time is read on the company's clock even on the day
  // the clocks change, not added to midnight as a plain number of hours (platform review P3-055).
  if (hour > 23 || minute > 59) throw userError(`"${value}" is not a time of day (HH:MM, 00:00 to 23:59).`);
  return atLocalMinute(day, hour * 60 + minute, timezone);
}

/**
 * The tasks this person may see. A restricted Quality case's task names the customer and the concern, so it stays
 * with those who may see the case, in Chat as on the Tasks page and the overview (platform review P2-068).
 */
async function visibleTasks(ctx: (QueryCtx | MutationCtx) & { role: Role; member?: Pick<Doc<"members">, "_id"> }, rows: Doc<"tasks">[]): Promise<Doc<"tasks">[]> {
  const out: Doc<"tasks">[] = [];
  for (const row of rows) if (!(await taskHidden(ctx, row))) out.push(row);
  return out;
}

/** Without a member to check against (a caller that names only a role), only the Owner sees a restricted case's task. */
function taskHidden(ctx: (QueryCtx | MutationCtx) & { role: Role; member?: Pick<Doc<"members">, "_id"> }, task: Doc<"tasks">): Promise<boolean> {
  return qualityTaskHidden(ctx, task, { role: ctx.role, memberId: ctx.member?._id ?? ("" as Id<"members">) });
}

function idOf<T extends "customers" | "cleaners" | "jobs" | "tasks" | "applications" | "hiringNeeds" | "properties">(ctx: ToolCtx, table: T, value: unknown): Id<T> | null {
  return typeof value === "string" ? ctx.db.normalizeId(table, value) : null;
}

async function ownedRow<T extends "customers" | "cleaners" | "jobs" | "tasks" | "applications" | "hiringNeeds" | "properties">(ctx: ToolCtx, table: T, value: unknown): Promise<Doc<T> | null> {
  const id = idOf(ctx, table, value);
  const row = id ? ((await ctx.db.get(id)) as (Doc<T> & { companyId: Id<"companies"> }) | null) : null;
  return row && row.companyId === ctx.company._id ? row : null;
}

async function nameOf(ctx: (QueryCtx | MutationCtx) & { company: Doc<"companies"> }, id: Id<"customers"> | Id<"cleaners"> | undefined): Promise<string> {
  if (!id) return "—";
  const row = await ctx.db.get(id);
  return row && row.companyId === ctx.company._id ? row.name : "Unknown";
}

const when = (at: number, timezone: string) => `${dayName(at, timezone)} ${clock(at, timezone)}`;

const CHAT_ACTOR = (ctx: ToolCtx): Actor => ({ kind: "member", memberId: ctx.member._id });

/**
 * Runs one of a specialist's own tools, recorded in `toolRuns` under the chat's idempotency key, so a
 * retried chat never sends a second offer. The specialist's authority is checked inside its tool.
 */
async function specialist(ctx: ToolCtx, agent: "dispatch" | "recruiter", tool: string, input: DispatchInput | RecruiterInput) {
  const key = `chat:${ctx.idempotencyKey}`;
  const earlier = await ctx.db
    .query("toolRuns")
    .withIndex("by_company_key", (q) => q.eq("companyId", ctx.company._id).eq("idempotencyKey", key))
    .first();
  if (earlier) return { outcome: earlier.outcome, authorization: earlier.authorization, result: JSON.parse(earlier.result) as Record<string, unknown>, repeated: true };
  const answer = agent === "dispatch" ? await dispatchTool(ctx, ctx.company, tool as DispatchToolName, input as DispatchInput) : await recruiterTool(ctx, ctx.company, tool as RecruiterToolName, input as RecruiterInput);
  await ctx.db.insert("toolRuns", {
    companyId: ctx.company._id,
    tool,
    idempotencyKey: key,
    actor: { kind: "agent", agent },
    authorization: `${answer.authorization}; asked for in Company Chat by member ${ctx.member._id}`,
    input: JSON.stringify(input).slice(0, 4000),
    outcome: answer.outcome,
    result: JSON.stringify(answer.result).slice(0, 8000),
    jobId: "jobId" in answer ? answer.jobId : undefined,
    assignmentId: "assignmentId" in answer ? answer.assignmentId : undefined,
    applicationId: "applicationId" in answer ? answer.applicationId : undefined,
    at: Date.now(),
  });
  return { outcome: answer.outcome, authorization: answer.authorization, result: answer.result, repeated: false };
}

async function accepted(ctx: ToolCtx, job: Doc<"jobs">) {
  const assignments = await jobAssignments(ctx, job);
  return { assignments, accepted: assignments.filter((row) => row.status === "accepted").length, required: job.requiredCrew ?? 1, offered: assignments.filter((row) => row.status === "offered").length };
}

// ── Field shapes reused by several tools ─────────────────────────────────────────────────────────

const ID = (description: string): Field => ({ type: "string", description, max: 64 });

const scenarioField: Field = {
  type: "object",
  properties: {
    name: { type: "string", optional: true, max: 80, description: "A short name for this scenario." },
    crewSize: { type: "number", optional: true, integer: true, min: 1, max: 50, description: "People on the visit." },
    elapsedHours: { type: "number", optional: true, min: 0, max: 200, description: "Hours on the clock for one visit (not labor-hours)." },
    laborHours: { type: "number", optional: true, min: 0, max: 2000, description: "Total person-hours for one visit, if known directly." },
    laborCostPerHourCents: { type: "number", integer: true, min: 0, max: 100_000_00, description: "What one labor-hour costs the company, in cents, wages and payroll costs included." },
    suppliesCents: { type: "number", optional: true, integer: true, min: 0, max: 100_000_00 },
    travelCents: { type: "number", optional: true, integer: true, min: 0, max: 100_000_00 },
    otherDirectCents: { type: "number", optional: true, integer: true, min: 0, max: 100_000_00 },
    overheadPercent: { type: "number", optional: true, min: 0, max: 500, description: "Overhead as a percent of direct cost." },
    overheadPerVisitCents: { type: "number", optional: true, integer: true, min: 0, max: 100_000_00 },
    targetMarginPercent: { type: "number", optional: true, min: 0, max: 99.9, description: "Profit as a percent of the price." },
    markupPercent: { type: "number", optional: true, min: 0, max: 1000, description: "Profit as a percent of the cost." },
    schedule: { type: "string", optional: true, enum: ["every_7_days", "every_14_days", "every_28_days", "twice_per_month", "once_per_month"], description: "For recurring service: the visit calendar. Monthly figures use its annual average (every 7 days is 4.35 visits a month, every 14 days 2.17, every 28 days 1.09), never 4, 2 or 1." },
    visitsPerMonth: { type: "number", optional: true, min: 0, max: 100, description: "Only for a fixed number of visits per calendar month. For an every-N-days schedule, give schedule instead." },
    roundToCents: { type: "number", optional: true, integer: true, min: 0, max: 100_000, description: "Round prices up to a multiple of this many cents." },
  },
};

const refField: Field = {
  type: "object",
  properties: {
    table: { type: "string", enum: ["customers", "properties", "cleaners", "jobs", "tasks", "applications", "hiringNeeds"] },
    id: ID("The record's id."),
    label: { type: "string", max: 120 },
  },
};

// ── The registry ─────────────────────────────────────────────────────────────────────────────────

const TOOLS: ChatTool[] = [
  // ── Answer and analyze ──
  {
    name: "calculate",
    label: "Calculating",
    description: "Evaluate plain arithmetic (+ - * / % ^ and parentheses). Use for every number you report that is not read straight from a record.",
    kind: "read",
    minimumRole: "office",
    input: { type: "object", properties: { expression: { type: "string", max: 500 } } },
    run: async (_ctx, args) => {
      try {
        const value = evaluate(args.expression as string);
        return { status: "done", summary: `${args.expression} = ${value}`, data: { expression: args.expression, value } };
      } catch (error) {
        return refused(error instanceof CalcError ? error.message : "That could not be calculated.");
      }
    },
  },
  {
    name: "price_service",
    label: "Working out the price",
    description:
      "Price a cleaning service from costs: labor (crew size × elapsed hours, or labor-hours), supplies, travel, overhead, and a target margin and/or markup. Compares up to six scenarios. Returns every formula and the assumptions it made. Use it for every price; never compute prices yourself. This changes no live price.",
    kind: "read",
    minimumRole: "office",
    input: { type: "object", properties: { scenarios: { type: "array", items: scenarioField, maxItems: 6, minItems: 1 } } },
    run: async (_ctx, args) => {
      try {
        const scenarios = (args.scenarios as (PricingInput & { schedule?: Schedule })[]).map(({ schedule, ...rest }) => (schedule ? { ...rest, visitsPerMonth: Math.round(scheduleFacts(schedule).monthlyAverage * 100) / 100 } : rest));
        const out = compareScenarios(scenarios);
        const first = out.scenarios[0];
        const summary = first ? `${out.scenarios.length} scenario${out.scenarios.length === 1 ? "" : "s"} priced${first.priceAtMarginCents !== null ? `; ${first.name} at margin: ${money(first.priceAtMarginCents)}` : first.priceAtMarkupCents !== null ? `; ${first.name} at markup: ${money(first.priceAtMarkupCents)}` : ""}` : "No scenario could be priced";
        if (!out.scenarios.length) return refused(out.errors.map((row) => `${row.name}: ${row.error}`).join(" "));
        return { status: "done", summary, data: { ...out, liveCatalogChanged: false } };
      } catch (error) {
        return refused(error instanceof PricingError ? error.message : "That could not be priced.");
      }
    },
  },
  {
    name: "company_profile",
    label: "Reading the company profile",
    description: "The company's name, time zone, which specialists are built or paused, its people and roles, and counts of active customers, ready cleaners and open hiring needs.",
    kind: "read",
    minimumRole: "office",
    input: { type: "object", properties: {} },
    run: async (ctx) => {
      const members = await ctx.db
        .query("members")
        .withIndex("by_company", (q) => q.eq("companyId", ctx.company._id))
        .take(100);
      const customers = await ctx.db
        .query("customers")
        .withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", "active"))
        .take(1000);
      const cleaners = await ctx.db
        .query("cleaners")
        .withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", "ready"))
        .take(1000);
      const needs = await ctx.db
        .query("hiringNeeds")
        .withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", "open"))
        .take(200);
      return {
        status: "done",
        summary: `Read ${ctx.company.name}'s profile`,
        data: {
          name: ctx.company.name,
          timezone: ctx.company.timezone,
          specialists: AGENTS.map((agent) => ({ agent, built: AGENT_PROFILES[agent].built, paused: ctx.company.pausedAgents.includes(agent) })),
          notBuilt: AGENTS.filter((agent) => !AGENT_PROFILES[agent].built),
          people: members.filter((row) => row.status === "active").map((row) => ({ name: row.name, role: row.role })),
          activeCustomers: customers.length,
          readyCleaners: cleaners.length,
          openHiringNeeds: needs.map((row) => ({ needId: row._id, title: row.title, openings: row.openings, payApproved: Boolean(row.compensation) })),
          services: (await publishedCatalog(ctx, ctx.company._id)).map(({ service, version }) => ({ id: service._id, name: service.name, price: priceSummary(version.spec), version: version.version, crew: version.spec.team.crewSize })),
          priceNote: "Live services are in Services. Use quote_service for a price and read_service for scope; only the Owner publishes a change.",
        },
      };
    },
  },
  {
    name: "attention_summary",
    label: "Checking what needs attention",
    description: "What needs a person now: approvals waiting, tasks handed to a person, overdue tasks, and visits in the next days without enough accepted cleaners.",
    kind: "read",
    minimumRole: "office",
    input: { type: "object", properties: { days: { type: "number", optional: true, integer: true, min: 1, max: 14, description: "How many days ahead to look for uncovered visits. Default 7." } } },
    run: async (ctx, args) => {
      const now = Date.now();
      const days = (args.days as number | undefined) ?? 7;
      const approvals = await ctx.db
        .query("approvals")
        .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", ctx.company._id).eq("status", "pending"))
        .take(100);
      const decisions = await visibleTasks(
        ctx,
        await ctx.db
          .query("tasks")
          .withIndex("by_company_status_due", (q) => q.eq("companyId", ctx.company._id).eq("status", "needs_decision"))
          .take(100),
      );
      const overdue = await visibleTasks(
        ctx,
        await ctx.db
          .query("tasks")
          .withIndex("by_company_status_due", (q) => q.eq("companyId", ctx.company._id).eq("status", "open").lt("dueAt", now))
          .take(100),
      );
      const jobs = await ctx.db
        .query("jobs")
        .withIndex("by_company_status_start", (q) => q.eq("companyId", ctx.company._id).eq("status", "scheduled").gte("startsAt", now).lt("startsAt", now + days * DAY))
        .take(300);
      const uncovered = [];
      for (const job of jobs) {
        const crew = await accepted(ctx, job);
        if (crew.accepted < crew.required) uncovered.push({ jobId: job._id, when: when(job.startsAt, ctx.company.timezone), customer: await nameOf(ctx, job.customerId), service: job.serviceType, accepted: crew.accepted, required: crew.required, offersOut: crew.offered });
      }
      const canDecide = isManager(ctx.role);
      return {
        status: "done",
        summary: `${approvals.length} approval${approvals.length === 1 ? "" : "s"} waiting, ${decisions.length} task${decisions.length === 1 ? "" : "s"} with a person, ${overdue.length} overdue, ${uncovered.length} uncovered visit${uncovered.length === 1 ? "" : "s"} in ${days} days`,
        link: { href: "/app/approvals", label: "Open Approvals" },
        data: {
          approvals: canDecide ? approvals.slice(0, 15).map((row) => ({ approvalId: row._id, agent: row.agent, summary: row.summary, decideBy: when(row.decideBy, ctx.company.timezone) })) : { count: approvals.length, note: "Owners and Managers decide approvals." },
          withPerson: decisions.slice(0, 15).map((row) => ({ taskId: row._id, title: row.title, question: row.openQuestion ?? null })),
          overdue: overdue.slice(0, 15).map((row) => ({ taskId: row._id, title: row.title, nextAction: row.nextAction ?? null, due: when(row.dueAt, ctx.company.timezone) })),
          uncoveredVisits: uncovered.slice(0, 30),
          truncated: jobs.length === 300,
        },
      };
    },
  },
  {
    name: "list_jobs",
    label: "Reading the schedule",
    description: "Visits between two dates on the company's clock (up to 14 days), with customer, service, price if set, and accepted versus required cleaners.",
    kind: "read",
    minimumRole: "office",
    input: { type: "object", properties: { from: { type: "string", max: 10, description: "First day, YYYY-MM-DD." }, to: { type: "string", max: 10, description: "Last day included, YYYY-MM-DD." } } },
    run: async (ctx, args) => {
      const tz = ctx.company.timezone;
      const from = localDay(args.from as string, tz);
      const last = localDay(args.to as string, tz);
      if (last < from) return refused("The last day is before the first.");
      const to = addLocalDays(last, 1, tz);
      if (to - from > 15 * DAY) return refused("Ask for 14 days or fewer at a time.");
      const jobs = await ctx.db
        .query("jobs")
        .withIndex("by_company_start", (q) => q.eq("companyId", ctx.company._id).gte("startsAt", from).lt("startsAt", to))
        .take(300);
      const rows = [];
      for (const job of jobs) {
        const crew = await accepted(ctx, job);
        rows.push({ jobId: job._id, when: when(job.startsAt, tz), ends: clock(job.endsAt, tz), customer: await nameOf(ctx, job.customerId), service: job.serviceType, status: job.status, price: job.priceCents === undefined ? "not set" : money(job.priceCents), accepted: crew.accepted, required: crew.required, offersOut: crew.offered, uncovered: job.status === "scheduled" && crew.accepted < crew.required });
      }
      return { status: "done", summary: `${rows.length} visit${rows.length === 1 ? "" : "s"} from ${args.from} to ${args.to}; ${rows.filter((row) => row.uncovered).length} without enough accepted cleaners`, link: { href: "/app/schedule", label: "Open the schedule" }, data: { visits: rows, truncated: jobs.length === 300 } };
    },
  },
  {
    name: "find_records",
    label: "Looking up records",
    description: "Find customers, cleaners, hiring needs or applicants by name. Returns ids to use with get_record.",
    kind: "read",
    minimumRole: "office",
    input: { type: "object", properties: { kind: { type: "string", enum: ["customers", "cleaners", "hiringNeeds", "applicants"] }, query: { type: "string", max: 100 } } },
    run: async (ctx, args) => {
      if ((args.kind === "applicants" || args.kind === "hiringNeeds") && !memberMayUse(ctx.member, ctx.role, "recruiting")) return refused(outsideAreaWords("recruiting"));
      const query = (args.query as string).toLowerCase();
      const match = (value: string | undefined) => (value ?? "").toLowerCase().includes(query);
      let found: Record<string, unknown>[] = [];
      if (args.kind === "customers") {
        const rows = await ctx.db
          .query("customers")
          .withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", "active"))
          .take(1000);
        found = rows.filter((row) => match(row.name)).map((row) => ({ id: row._id, table: "customers", name: row.name, kind: row.kind }));
      } else if (args.kind === "cleaners") {
        const rows = [];
        for (const status of ["ready", "onboarding", "paused"] as const) rows.push(...(await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", status)).take(500)));
        found = rows.filter((row) => match(row.name)).map((row) => ({ id: row._id, table: "cleaners", name: row.name, status: row.status }));
      } else if (args.kind === "hiringNeeds") {
        const rows = await ctx.db
          .query("hiringNeeds")
          .withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id))
          .take(300);
        found = rows.filter((row) => match(row.title)).map((row) => ({ id: row._id, table: "hiringNeeds", title: row.title, status: row.status }));
      } else {
        const applicants = await ctx.db
          .query("applicants")
          .withIndex("by_company_email", (q) => q.eq("companyId", ctx.company._id))
          .take(1000);
        for (const applicant of applicants.filter((row) => match(row.name))) {
          const applications = await ctx.db
            .query("applications")
            .withIndex("by_company_applicant", (q) => q.eq("companyId", ctx.company._id).eq("applicantId", applicant._id))
            .take(5);
          for (const application of applications) found.push({ id: application._id, table: "applications", name: applicant.name ?? "Unnamed applicant", stage: application.stage });
        }
      }
      return { status: "done", summary: `${found.length} match${found.length === 1 ? "" : "es"} for "${args.query}"`, data: { matches: found.slice(0, 25), more: found.length > 25 } };
    },
  },
  {
    name: "get_record",
    label: "Reading a record",
    description: "Read one customer, property, cleaner, visit (jobs), task, application or hiring need by id.",
    kind: "read",
    minimumRole: "office",
    input: { type: "object", properties: { table: { type: "string", enum: ["customers", "properties", "cleaners", "jobs", "tasks", "applications", "hiringNeeds"] }, id: ID("The record's id.") } },
    run: async (ctx, args) => {
      const summary = await describeRecord(ctx, args.table as RecordTable, args.id as string);
      return summary ? { status: "done", summary: `Read ${summary.label}`, data: summary.data, record: summary.record, link: summary.link } : refused("No such record in this company.");
    },
  },
  {
    name: "list_tasks",
    label: "Reading tasks",
    description: "Tasks in the shared task system by status.",
    kind: "read",
    minimumRole: "office",
    input: { type: "object", properties: { status: { type: "string", enum: ["open", "waiting", "needs_decision", "done", "cancelled"] } } },
    run: async (ctx, args) => {
      const rows = await visibleTasks(
        ctx,
        await ctx.db
          .query("tasks")
          .withIndex("by_company_status_due", (q) => q.eq("companyId", ctx.company._id).eq("status", args.status as Doc<"tasks">["status"]))
          .take(50),
      );
      return { status: "done", summary: `${rows.length} ${args.status} task${rows.length === 1 ? "" : "s"}`, data: { tasks: rows.map((row) => ({ taskId: row._id, agent: row.agent, title: row.title, nextAction: row.nextAction ?? null, due: when(row.dueAt, ctx.company.timezone), question: row.openQuestion ?? null })) } };
    },
  },

  // ── Dispatch ──
  {
    name: "inspect_visit_staffing",
    label: "Dispatch is checking the visit",
    description: "Dispatch's view of one visit: who has accepted, offers out, coverage requests, its task, and the cleaners who are eligible (ranked) or excluded by a hard rule, with reasons.",
    kind: "read",
    minimumRole: "office",
    specialist: "dispatch",
    input: { type: "object", properties: { jobId: ID("The visit's id (jobs).") } },
    run: async (ctx, args) => {
      const job = await ownedRow(ctx, "jobs", args.jobId);
      if (!job) return refused("No such visit in this company.");
      const inspected = await dispatchTool(ctx, ctx.company, "inspect_job", { jobId: job._id });
      const eligible = await dispatchTool(ctx, ctx.company, "find_eligible_cleaners", { jobId: job._id });
      return { status: "done", summary: `Dispatch read the visit on ${when(job.startsAt, ctx.company.timezone)}`, data: { visit: inspected.result, cleaners: eligible.result }, record: { kind: "job", id: job._id } };
    },
  },
  {
    name: "request_dispatch_offer",
    label: "Dispatch is preparing an offer",
    description:
      "Ask Dispatch to offer a visit to a named eligible cleaner, under Dispatch's current permission: on Propose it puts an approval in the queue; on Execute it texts the offer. The person approves the exact effect in chat first. Managers and Owners only.",
    kind: "write",
    minimumRole: "manager",
    specialist: "dispatch",
    confirm: true,
    input: { type: "object", properties: { jobId: ID("The visit's id (jobs)."), cleanerId: ID("The eligible cleaner's id.") } },
    preview: async (ctx, args) => {
      const job = await ownedRow(ctx, "jobs", args.jobId);
      const cleaner = await ownedRow(ctx, "cleaners", args.cleanerId);
      if (!job || !cleaner) return refused("No such visit or cleaner in this company.");
      const crew = await accepted(ctx, job);
      const action = await currentCoverAction(ctx, job, crew.assignments);
      const authority = await authorityFor(ctx, ctx.company._id, action);
      if (authority.kind !== "level" || authority.level === "off") return refused(`Dispatch is not allowed to do this right now (${authority.kind === "paused" ? "Dispatch is paused" : "the permission is off"}).`);
      const effect = authority.level === "propose" ? "Dispatch puts an approval in the Approvals queue. Nothing is sent to the cleaner until an Owner or Manager approves it there." : `Dispatch texts the offer to ${cleaner.name} now, because its permission for this is ${authority.level.replace(/_/g, " ")}.`;
      return {
        status: "needs_approval",
        preview: {
          summary: `Offer the visit on ${when(job.startsAt, ctx.company.timezone)} to ${cleaner.name}`,
          lines: [effect, `Visit: ${job.serviceType} for ${await nameOf(ctx, job.customerId)}, ${crew.accepted} of ${crew.required} accepted.`, "Dispatch checks the hard rules again when you approve; an ineligible cleaner is refused."],
          bindsTo: stableHash({ job: job._id, startsAt: job.startsAt, status: job.status, cleaner: cleaner._id, action, level: authority.level, assignments: crew.assignments.map((row) => [row._id, row.status]) }),
        },
      };
    },
    run: async (ctx, args) => {
      const job = await ownedRow(ctx, "jobs", args.jobId);
      const cleaner = await ownedRow(ctx, "cleaners", args.cleanerId);
      if (!job || !cleaner) return refused("No such visit or cleaner in this company.");
      const answer = await specialist(ctx, "dispatch", "request_dispatch_approval", { jobId: job._id, cleanerId: cleaner._id });
      if (answer.outcome === "refused") return refused(String(answer.result.why ?? "Dispatch refused."), { authorization: answer.authorization });
      const approvalId = answer.result.approvalId as Id<"approvals"> | undefined;
      return {
        status: answer.outcome === "proposed" ? "proposed" : "done",
        summary: answer.outcome === "proposed" ? `Dispatch asked for approval to offer the visit to ${cleaner.name}` : `Dispatch offered the visit to ${cleaner.name}`,
        data: { ...answer.result, authorization: answer.authorization, repeated: answer.repeated },
        record: approvalId ? { kind: "approval", id: approvalId } : { kind: "job", id: job._id },
        link: answer.outcome === "proposed" ? { href: "/app/approvals", label: "Open Approvals" } : { href: "/app/schedule", label: "Open the schedule" },
      };
    },
  },

  // ── Recruiter ──
  {
    name: "inspect_application",
    label: "Recruiter is reading the application",
    description: "Recruiter's view of one application: stage, next action, form progress, messages, and its screening summary and recommendation. A person decides; this decides nothing.",
    kind: "read",
    minimumRole: "office",
    specialist: "recruiter",
    input: { type: "object", properties: { applicationId: ID("The application's id.") } },
    run: async (ctx, args) => {
      if (!memberMayUse(ctx.member, ctx.role, "recruiting")) return refused(outsideAreaWords("recruiting"));
      const application = await ownedRow(ctx, "applications", args.applicationId);
      if (!application) return refused("No such application in this company.");
      const progress = await recruiterTool(ctx, ctx.company, "inspect_application_progress", { applicationId: application._id });
      const summary = await recruiterTool(ctx, ctx.company, "prepare_candidate_summary", { applicationId: application._id });
      return { status: "done", summary: "Recruiter read the application", data: { progress: progress.result, screening: summary.outcome === "refused" ? { unavailable: summary.result.why } : summary.result } };
    },
  },
  {
    name: "request_application_invitation",
    label: "Recruiter is routing the invitation",
    description: "Ask Recruiter to invite an applicant to fill in the application, under its current permission and the company's invitation mode. The person approves the exact effect in chat first. Managers and Owners only.",
    kind: "write",
    minimumRole: "manager",
    specialist: "recruiter",
    confirm: true,
    input: { type: "object", properties: { applicationId: ID("The application's id.") } },
    preview: async (ctx, args) => {
      const application = await ownedRow(ctx, "applications", args.applicationId);
      if (!application) return refused("No such application in this company.");
      const prepared = await recruiterTool(ctx, ctx.company, "prepare_invitation", { applicationId: application._id });
      if (prepared.outcome === "refused") return refused(String(prepared.result.why));
      const authority = await authorityFor(ctx, ctx.company._id, "recruiter.send_invitation");
      if (authority.kind !== "level" || authority.level === "off") return refused("Recruiter is not allowed to invite applicants right now.");
      const blocked = prepared.result.blockedBy as string | null;
      return {
        status: "needs_approval",
        preview: {
          summary: `Invite the applicant to apply${prepared.result.to ? ` at ${prepared.result.to}` : ""}`,
          lines: [
            authority.level === "propose" ? "Recruiter puts the invitation in the Approvals queue; nothing is emailed until it is approved there." : "Recruiter may email the invitation now if the company's rules allow sending without review; otherwise it waits in Approvals.",
            `Subject: ${String(prepared.result.subject ?? "")}`,
            ...(prepared.result.textsToo ? ["The link is also texted: they agreed to be texted."] : []),
            ...(blocked ? [`Sending is currently blocked: ${blocked}`] : []),
          ],
          bindsTo: stableHash({ application: application._id, stage: application.stage, level: authority.level, to: prepared.result.to }),
        },
      };
    },
    run: async (ctx, args) => {
      const application = await ownedRow(ctx, "applications", args.applicationId);
      if (!application) return refused("No such application in this company.");
      const answer = await specialist(ctx, "recruiter", "request_approval", { applicationId: application._id });
      if (answer.outcome === "refused") return refused(String(answer.result.why ?? "Recruiter refused."));
      return { status: answer.outcome === "proposed" ? "proposed" : "done", summary: answer.outcome === "proposed" ? "The invitation is waiting for approval" : `Recruiter moved the application to ${String(answer.result.stage)}`, data: { ...answer.result, authorization: answer.authorization }, link: { href: "/app/approvals", label: "Open Approvals" } };
    },
  },
  {
    name: "prepare_hiring_offer",
    label: "Recruiter is drafting the offer",
    description: "Ask Recruiter to draft a hiring offer on the role's Owner-approved pay. It is a draft for approval in the Approvals queue; nothing is sent. Managers and Owners only.",
    kind: "write",
    minimumRole: "manager",
    specialist: "recruiter",
    input: { type: "object", properties: { applicationId: ID("The application's id."), startConditions: { type: "string", max: 2000 }, expectations: { type: "string", max: 2000 } } },
    run: async (ctx, args) => {
      const application = await ownedRow(ctx, "applications", args.applicationId);
      if (!application) return refused("No such application in this company.");
      const answer = await specialist(ctx, "recruiter", "prepare_offer", { applicationId: application._id, startConditions: args.startConditions as string, expectations: args.expectations as string });
      if (answer.outcome === "refused") return refused(String(answer.result.why ?? "Recruiter refused."));
      return { status: "proposed", summary: `Recruiter drafted an offer (${String(answer.result.pay ?? "pay as approved")}); it is not sent`, data: { ...answer.result, authorization: answer.authorization }, link: { href: "/app/approvals", label: "Open Approvals" } };
    },
  },
  {
    name: "create_hiring_need",
    label: "Preparing a hiring need",
    description:
      "Open a role the company is hiring for. The Owner approves the exact role in chat first. It opens with no pay: the Owner approves pay separately in Hiring Needs, and an offer can only carry approved pay. Owner only.",
    kind: "write",
    minimumRole: "owner",
    specialist: "recruiter",
    confirm: true,
    input: {
      type: "object",
      properties: {
        title: { type: "string", max: 120 },
        responsibilities: { type: "string", max: 4000 },
        location: { type: "string", max: 200 },
        requiredAvailability: { type: "string", max: 1000 },
        engagement: { type: "string", enum: ["contractor", "employee"] },
        openings: { type: "number", integer: true, min: 1, max: 500 },
        coverageAreas: { type: "array", optional: true, items: { type: "string", max: 20 }, maxItems: 50, description: "Postal codes." },
        experience: { type: "string", optional: true, max: 1000 },
        equipment: { type: "string", optional: true, max: 1000 },
      },
    },
    preview: async (ctx, args) => {
      try {
        const role = checkedNeed(args as Parameters<typeof checkedNeed>[0]);
        return {
          status: "needs_approval",
          preview: {
            summary: `Open the role "${role.title}" (${role.openings} opening${role.openings === 1 ? "" : "s"}, ${role.engagement})`,
            lines: [`Location: ${role.location}`, `Availability: ${role.requiredAvailability}`, `Responsibilities: ${role.responsibilities.slice(0, 400)}`, "Pay is not set by this. Approve pay in Hiring Needs before any offer."],
            bindsTo: stableHash(role),
          },
        };
      } catch (error) {
        return refused((error as { data?: { message?: string } }).data?.message ?? "The role is not complete.");
      }
    },
    run: async (ctx, args) => {
      const needId = await openNeed(ctx, ctx.company._id, ctx.member, args as Parameters<typeof openNeed>[3]);
      return { status: "done", summary: `Opened the role "${String(args.title)}" with no pay set yet`, data: { needId, payApproved: false }, link: { href: "/app/agents/recruiter/hiring-needs", label: "Hiring Needs" } };
    },
  },

  // ── Quality ──
  {
    name: "review_visit_photos",
    label: "Quality is reviewing the photos",
    description:
      "Look at the photos a cleaner uploaded for one visit, against its checklist: what is visible, which checklist items the photos show done or not done, and what the photos cannot show. It describes; it does not judge the worker, infer sanitation, safety or hidden damage, or decide anything. Propose a review task with create_task when something needs a person.",
    kind: "read",
    minimumRole: "office",
    specialist: "quality",
    input: { type: "object", properties: { jobId: ID("The visit's id (jobs).") } },
    run: async (ctx, args) => {
      if (!featureOn(ctx.company, "photoReview")) return refused("The Owner has switched photo review off for this company.");
      const job = await ownedRow(ctx, "jobs", args.jobId);
      if (!job) return refused("No such visit in this company.");
      const evidence = await ctx.db.query("evidence").withIndex("by_company_job", (q) => q.eq("companyId", ctx.company._id).eq("jobId", job._id)).take(40);
      if (evidence.length === 0) return refused("No photos were uploaded for this visit, so there is nothing to review.");
      const items = await ctx.db.query("checklistItems").withIndex("by_company_job", (q) => q.eq("companyId", ctx.company._id).eq("jobId", job._id)).take(60);
      const photos = [];
      for (const photo of evidence.slice(0, 8)) {
        const meta = await ctx.db.system.get(photo.storageId);
        if (meta) photos.push({ storageId: photo.storageId, label: `${photo.kind}${photo.checklistItemId ? ` (${items.find((item) => item._id === photo.checklistItemId)?.label ?? "checklist item"})` : ""} ${photos.length + 1}`, contentType: meta.contentType ?? "image/jpeg" });
      }
      return { status: "deferred", work: { kind: "photo_review", jobId: job._id, scope: job.scope, checklist: items.map((item) => item.label), photos }, record: { kind: "job", id: job._id } };
    },
  },
  {
    name: "review_video",
    label: "Reviewing the video",
    description: "Describe what is visible in a video from Creative Studio, with MM:SS timestamps, answering a question about it. Describes only; no judgments about workers.",
    kind: "read",
    minimumRole: "office",
    specialist: "quality",
    input: { type: "object", properties: { assetId: ID("The Creative Studio video's id."), question: { type: "string", max: 500 } } },
    run: async (ctx, args) => {
      const asset = await ownedAsset(ctx, ctx.company._id, args.assetId as string).catch(() => null);
      if (!asset || asset.kind !== "video") return refused("No such video in Creative Studio.");
      return { status: "deferred", work: { kind: "video_review", assetId: asset._id, storageId: asset.storageId, contentType: asset.contentType, question: args.question as string } };
    },
  },
  {
    name: "search_company_documents",
    label: "Searching your drafts",
    description: "Search your own saved drafts (documents made in Chat) by meaning. Returns passages with where each came from. For company policies and procedures use search_company_knowledge; for live records (visits, customers, tasks) use the other tools: they are the truth.",
    kind: "read",
    minimumRole: "office",
    input: { type: "object", properties: { query: { type: "string", max: 500 } } },
    run: async (ctx, args) => {
      if (!featureOn(ctx.company, "documentSearch")) return refused("The Owner has switched document search off for this company.");
      return { status: "deferred", work: { kind: "document_search", query: args.query as string } };
    },
  },

  // ── Marketing: Creative Studio ──
  {
    name: "request_creative",
    label: "Marketing is preparing a creative",
    description:
      "Generate an illustrative image or a short promotional video in Creative Studio from a prompt. Generated media is labelled as generated and must never be presented as real before/after work. Real job photos are composed in Creative Studio, not generated. Uses the company's monthly generation allowance; the person approves first. Owners and Managers only.",
    kind: "write",
    minimumRole: "manager",
    specialist: "marketing",
    confirm: true,
    input: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["image", "video"] },
        prompt: { type: "string", max: 4000 },
        size: { type: "string", optional: true, enum: ["1024x1024", "1536x1024", "1024x1536"] },
        aspectRatio: { type: "string", optional: true, enum: ["16:9", "9:16"] },
        durationSeconds: { type: "number", optional: true, integer: true, min: 4, max: 10 },
        count: { type: "number", optional: true, integer: true, min: 1, max: 4 },
      },
    },
    preview: async (ctx, args) => {
      const kind = args.kind === "video" ? "video_generate" : "image_generate";
      if (!featureOn(ctx.company, kind)) return refused(`The Owner has switched ${args.kind} generation off for this company.`);
      let params;
      try {
        params = checkedParams(kind, { size: args.size as never, aspectRatio: args.aspectRatio as never, durationSeconds: args.durationSeconds as number | undefined, n: args.count as number | undefined });
      } catch (error) {
        return refused((error as { data?: { message?: string } }).data?.message ?? "Those settings are not available.");
      }
      const capability = capabilityFor(kind, params);
      const resolved = resolveCapability(capability, await settingFor(ctx, capability));
      if (!resolved.ready) return refused(resolved.words);
      const limit = mediaAllowance();
      const row = await allowanceRow(ctx, ctx.company._id, monthKey(Date.now()));
      const used = kind === "video_generate" ? (row?.videosUsed ?? 0) + (row?.videosReserved ?? 0) : (row?.imagesUsed ?? 0) + (row?.imagesReserved ?? 0);
      const want = kind === "video_generate" ? 1 : (params.n ?? 1);
      const cap = kind === "video_generate" ? limit.videos : limit.images;
      if (used + want > cap) return refused(`This company has ${Math.max(0, cap - used)} ${args.kind} generation${cap - used === 1 ? "" : "s"} left this month.`);
      return {
        status: "needs_approval",
        preview: {
          summary: kind === "video_generate" ? `Generate a ${params.durationSeconds}-second ${params.aspectRatio} video` : `Generate ${want} image${want === 1 ? "" : "s"} at ${params.size}`,
          lines: [`Prompt: ${String(args.prompt).slice(0, 400)}`, `Model: ${resolved.model.model} (${resolved.model.provider}). Uses ${want} of this month's ${cap} (${used} used or in progress).`, "It is labelled as generated wherever it appears. It is not evidence of real work."],
          bindsTo: stableHash({ kind, prompt: args.prompt, params, model: resolved.model.model, cap }),
        },
      };
    },
    run: async (ctx, args) => {
      const kind = args.kind === "video" ? "video_generate" : "image_generate";
      try {
        const jobId = await queueGeneration(ctx, { company: ctx.company, member: ctx.member, kind, prompt: args.prompt as string, sources: [], params: { size: args.size as never, aspectRatio: args.aspectRatio as never, durationSeconds: args.durationSeconds as number | undefined, n: args.count as number | undefined } });
        return { status: "done", summary: `Started a ${args.kind} generation in Creative Studio`, data: { jobId, state: "queued", note: "It runs in the background; the result appears in Creative Studio when the provider finishes." }, link: { href: "/app/agents/marketing/content-creative", label: "Open Creative Studio" } };
      } catch (error) {
        return refused((error as { data?: { message?: string } }).data?.message ?? "The generation could not be started.");
      }
    },
  },

  // ── Tasks ──
  {
    name: "create_task",
    label: "Creating a task",
    description:
      "Create a task in the shared task system. Every task belongs to one specialist (sales, recruiter, dispatch or retention) that is responsible for it, with a next action, a deadline and a completion condition. Tasks cannot be assigned to a named person yet.",
    kind: "write",
    minimumRole: "office",
    input: {
      type: "object",
      properties: {
        agent: { type: "string", enum: [...AGENTS] },
        title: { type: "string", max: 200 },
        nextAction: { type: "string", max: 500 },
        due: { type: "string", max: 16, description: "When the next action is due, YYYY-MM-DD or YYYY-MM-DDTHH:MM on the company's clock." },
        completionCondition: { type: "string", max: 500 },
        about: { ...refField, optional: true },
      },
    },
    run: async (ctx, args) => {
      const dueAt = localInstant(args.due as string, ctx.company.timezone);
      if (dueAt < Date.now() - DAY) return refused("That deadline has already passed.");
      const key = `chat.task:${ctx.idempotencyKey}`;
      const existing = await liveTaskByKey(ctx, ctx.company._id, key);
      const about = args.about as { table: string; id: string } | undefined;
      let aboutRef: Doc<"tasks">["about"];
      if (about) {
        if (!["customers", "properties", "cleaners", "jobs"].includes(about.table)) return refused("A task can be about a customer, property, cleaner or visit.");
        const row = await ownedRow(ctx, about.table as "customers", about.id);
        if (!row) return refused("The record the task is about is not in this company.");
        aboutRef = { table: about.table, id: row._id } as Doc<"tasks">["about"];
      }
      const taskId =
        existing?._id ??
        (await openTask(ctx, { companyId: ctx.company._id, agent: args.agent as Agent, title: args.title as string, nextAction: args.nextAction as string, dueAt, completionCondition: args.completionCondition as string, about: aboutRef, key, actor: CHAT_ACTOR(ctx) }));
      if (!existing) await ctx.db.patch(taskId, { trigger: "Asked for in Company Chat." });
      return { status: "done", summary: `Created the task "${String(args.title)}" for ${AGENT_PROFILES[args.agent as Agent].name}, due ${when(dueAt, ctx.company.timezone)}`, data: { taskId, agent: args.agent, due: when(dueAt, ctx.company.timezone) }, record: { kind: "task", id: taskId } };
    },
  },

  // ── Create and revise ──
  {
    name: "save_draft",
    label: "Saving the draft",
    description:
      "Save a long output (agreement, proposal, pricing worksheet, SOP, checklist, onboarding guide, role description, message, campaign, plan, report) as an editable, versioned draft in Markdown. Mark every unknown term as [[TO CONFIRM: what is needed]]. Use this instead of pasting a long document into the reply.",
    kind: "draft",
    minimumRole: "office",
    input: {
      type: "object",
      properties: {
        title: { type: "string", max: 160 },
        kind: { type: "string", enum: [...ARTIFACT_KINDS] },
        content: { type: "string", max: 200_000, description: "The whole document in Markdown." },
        linked: { type: "array", optional: true, items: refField, maxItems: 10 },
      },
    },
    run: async (ctx, args) => {
      const artifactId = await createArtifact(ctx, { companyId: ctx.company._id, memberId: ctx.member._id, conversationId: ctx.conversationId, title: args.title as string, kind: args.kind as ArtifactKind, content: args.content as string, linked: args.linked as never, author: assistantAuthor(ctx), actor: CHAT_ACTOR(ctx) });
      const open = unresolvedFields(args.content as string);
      return { status: "done", summary: `Saved "${String(args.title)}" as a draft (version 1)`, data: { artifactId, version: 1, unresolved: open }, artifact: { artifactId, version: 1 } };
    },
  },
  {
    name: "read_draft",
    label: "Reading the draft",
    description: "Read a saved draft's content and status, at its latest or a named version.",
    kind: "read",
    minimumRole: "office",
    input: { type: "object", properties: { artifactId: ID("The draft's id."), version: { type: "number", optional: true, integer: true, min: 1 } } },
    run: async (ctx, args) => {
      const artifact = await readableArtifact(ctx, ctx.company._id, ctx.member._id, args.artifactId as string).catch(() => null);
      if (!artifact) return refused("No such draft.");
      const version = await versionOf(ctx, artifact, (args.version as number | undefined) ?? artifact.currentVersion);
      if (!version) return refused("No such version.");
      return { status: "done", summary: `Read "${artifact.title}" version ${version.version}`, data: { artifactId: artifact._id, title: artifact.title, kind: artifact.kind, version: version.version, latestVersion: artifact.currentVersion, state: STATE_WORDS[artifact.state], content: version.content.slice(0, 60_000) } };
    },
  },
  {
    name: "revise_draft",
    label: "Revising the draft",
    description: "Save a new version of an existing draft. Give the whole revised document and the version you revised from; it is refused if the draft changed since.",
    kind: "draft",
    minimumRole: "office",
    input: {
      type: "object",
      properties: { artifactId: ID("The draft's id."), baseVersion: { type: "number", integer: true, min: 1 }, content: { type: "string", max: 200_000 }, note: { type: "string", optional: true, max: 300, description: "What changed, in a few words." } },
    },
    run: async (ctx, args) => {
      const artifact = await readableArtifact(ctx, ctx.company._id, ctx.member._id, args.artifactId as string).catch(() => null);
      if (!artifact) return refused("No such draft.");
      try {
        const version = await reviseArtifact(ctx, artifact, { baseVersion: args.baseVersion as number, content: args.content as string, note: args.note as string | undefined, author: assistantAuthor(ctx), actor: CHAT_ACTOR(ctx) });
        return { status: "done", summary: version === artifact.currentVersion ? `"${artifact.title}" was already this text (version ${version})` : `Saved "${artifact.title}" version ${version}`, data: { artifactId: artifact._id, version, unresolved: unresolvedFields(args.content as string) }, artifact: { artifactId: artifact._id, version } };
      } catch (error) {
        return refused((error as { data?: { message?: string } }).data?.message ?? "The draft could not be revised.");
      }
    },
  },
  {
    name: "record_draft_status",
    label: "Recording the document's status",
    description:
      "Record, for the exact version shown, that a document's terms were approved, that it was sent, or that it was signed. These are a person's records of things done outside Selestial; no signing service is connected. The person approves in chat first. Managers and Owners only.",
    kind: "write",
    minimumRole: "manager",
    confirm: true,
    input: { type: "object", properties: { artifactId: ID("The draft's id."), version: { type: "number", integer: true, min: 1 }, state: { type: "string", enum: ARTIFACT_STATES.filter((state) => state !== "draft") }, note: { type: "string", optional: true, max: 500 } } },
    preview: async (ctx, args) => {
      const artifact = await readableArtifact(ctx, ctx.company._id, ctx.member._id, args.artifactId as string).catch(() => null);
      if (!artifact) return refused("No such draft.");
      if (args.version !== artifact.currentVersion) return refused(`The draft is at version ${artifact.currentVersion}, not ${String(args.version)}.`);
      const version = await versionOf(ctx, artifact);
      const open = unresolvedFields(version?.content ?? "");
      return {
        status: "needs_approval",
        preview: {
          summary: `Mark "${artifact.title}" version ${artifact.currentVersion} as ${STATE_WORDS[args.state as ArtifactState].toLowerCase()}`,
          lines: [...(open.length ? [`${open.length} field${open.length === 1 ? " is" : "s are"} still marked TO CONFIRM: ${open.slice(0, 5).join("; ")}`] : []), "This records what a person did. Selestial does not send or collect signatures."],
          bindsTo: stableHash({ artifact: artifact._id, version: artifact.currentVersion, state: args.state, from: artifact.state }),
        },
      };
    },
    run: async (ctx, args) => {
      const artifact = await readableArtifact(ctx, ctx.company._id, ctx.member._id, args.artifactId as string).catch(() => null);
      if (!artifact) return refused("No such draft.");
      try {
        await setArtifactState(ctx, artifact, { version: args.version as number, state: args.state as ArtifactState, note: args.note as string | undefined, memberId: ctx.member._id });
      } catch (error) {
        return refused((error as { data?: { message?: string } }).data?.message ?? "That could not be recorded.");
      }
      return { status: "done", summary: `Recorded "${artifact.title}" version ${String(args.version)} as ${STATE_WORDS[args.state as ArtifactState].toLowerCase()}`, data: { artifactId: artifact._id }, artifact: { artifactId: artifact._id, version: args.version as number } };
    },
  },

  // ── Not available yet: said plainly, never pretended ──
  {
    name: "send_customer_message",
    label: "Sending a customer message",
    description: "Send a message to a customer. NOT AVAILABLE: call it only to learn the blocker when the person asks to send.",
    kind: "unavailable",
    minimumRole: "office",
    specialist: "customer-care",
    input: { type: "object", properties: { customerId: { ...ID("The customer's id."), optional: true }, body: { type: "string", optional: true, max: 4000 } } },
    run: async () => unavailable("Chat never sends to clients. Use draft_client_message to prepare it; a person reads it, sees who it goes to and what the sending policy says, and sends it from the client's Conversations."),
  },
  {
    name: "update_price_book",
    label: "Changing a live price",
    description: "Change a service's live price. NOT AVAILABLE: call it only to learn the blocker when the person asks to apply a price.",
    kind: "unavailable",
    minimumRole: "owner",
    specialist: "sales",
    input: { type: "object", properties: { service: { type: "string", optional: true, max: 200 }, priceCents: { type: "number", optional: true, integer: true, min: 0 } } },
    run: async () => unavailable("Chat does not publish prices: changing a live price is always the Owner's decision, in Services › Changes. Chat can draft the change (edit_service_draft) and submit it for review (submit_service_for_review)."),
  },
  {
    name: "launch_campaign",
    label: "Launching a campaign",
    description: "Launch, publish, activate or change the budget of an ad campaign or post. NEVER AVAILABLE: call it only to learn how launching works.",
    kind: "unavailable",
    minimumRole: "owner",
    specialist: "marketing",
    input: { type: "object", properties: { name: { type: "string", optional: true, max: 200 } } },
    run: async () =>
      unavailable(
        "Selestial never launches campaigns, publishes posts or spends ad money. Marketing prepares the work: once an Owner or Manager approves a campaign in Marketing › Campaigns, its launch package has every field to copy into Meta or Google, a guide and a checklist. The Owner launches it there and records the launch in Selestial. Nothing was created and nothing was spent.",
      ),
  },
  {
    name: "send_for_signature",
    label: "Sending for signature",
    description: "Send a document for electronic signature. NOT AVAILABLE: call it only to learn the blocker.",
    kind: "unavailable",
    minimumRole: "manager",
    input: { type: "object", properties: { artifactId: { ...ID("The draft's id."), optional: true } } },
    run: async () => unavailable("No signing service is connected. Download or copy the document, have it signed outside Selestial, then record it as sent and signed on the draft."),
  },
  {
    name: "issue_refund_or_credit",
    label: "Issuing a refund or credit",
    description: "Refund or credit a customer. NOT AVAILABLE in chat: call it only to learn where to do it.",
    kind: "unavailable",
    minimumRole: "owner",
    input: { type: "object", properties: { customerId: { ...ID("The customer's id."), optional: true } } },
    run: async () => unavailable("Refunds and credits are the Owner's decision and are made in Revenue, where the exact amount, customer and effect are shown before anything happens: open the invoice and choose Refund on a payment, or Add credit."),
  },
];

export type RecordTable = "customers" | "properties" | "cleaners" | "jobs" | "tasks" | "applications" | "hiringNeeds" | "invoices" | "salesOpportunities";

/** A short, role-appropriate description of one record. Null when it is not this company's. Used for tools and attached context. */
export async function describeRecord(ctx: (QueryCtx | MutationCtx) & { company: Doc<"companies">; role: Role; member?: Pick<Doc<"members">, "_id"> }, table: RecordTable, id: string): Promise<{ label: string; data: Record<string, unknown>; record?: RecordRef; link?: Link } | null> {
  const tz = ctx.company.timezone;
  // Finance is the Owner's: anyone else gets nothing about an invoice, as if it were not there.
  if (table === "invoices" && !isOwner(ctx.role)) return null;
  const normalized = ctx.db.normalizeId(table, id);
  const row = normalized ? ((await ctx.db.get(normalized)) as (Doc<RecordTable> & { companyId: Id<"companies"> }) | null) : null;
  if (!row || row.companyId !== ctx.company._id) return null;
  switch (table) {
    case "customers": {
      const customer = row as Doc<"customers">;
      const properties = await ctx.db.query("properties").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).take(20);
      const jobs = await ctx.db.query("jobs").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).order("desc").take(10);
      // What the profile shows this person, and no more: never access details, private notes or office notes; billing only for the Owner.
      const contacts = await ctx.db.query("clientContacts").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).take(20);
      const plans = await ctx.db.query("servicePlans").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).take(20);
      const planRows = [];
      for (const plan of plans.filter((p) => p.state !== "ended")) planRows.push({ service: (await ctx.db.get(plan.serviceId))?.name ?? "A service", kind: plan.kind, state: plan.state, cadence: plan.cadence, price: plan.priceCents === null ? "set per visit" : money(plan.priceCents), bookedThrough: plan.bookedThrough ?? null });
      const deals = (await ctx.db.query("salesOpportunities").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).take(20)).filter((d) => d.stage !== "won" && d.stage !== "lost");
      const salesPlans = (await ctx.db.query("recurringPlans").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).take(20)).filter((p) => p.status !== "ended");
      const openTasks = await visibleTasks(ctx, (await ctx.db.query("tasks").withIndex("by_company_about", (q) => q.eq("companyId", ctx.company._id).eq("about.id", customer._id)).take(30)).filter((t) => t.status !== "done" && t.status !== "cancelled"));
      const invoices = isOwner(ctx.role) ? (await ctx.db.query("invoices").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).take(200)).filter((i) => i.status === "open") : [];
      return {
        label: `client ${customer.name}`,
        data: {
          customerId: customer._id,
          name: customer.name,
          type: customer.type ?? null,
          kind: customer.kind,
          status: customer.status,
          relationship: customer.relationship ?? (customer.status === "archived" ? "former" : "active"),
          email: customer.email ?? null,
          phone: customer.phone ?? null,
          communication: customer.communication ?? null,
          preferences: customer.preferences ?? null,
          contacts: contacts.filter((c) => c.status === "active").map((c) => ({ name: c.name, title: c.title ?? null, roles: c.roles, email: c.email ?? null, phone: c.phone ?? null })),
          properties: properties.map((p) => ({ propertyId: p._id, label: p.label ?? null, kind: p.kind, city: p.address.city, postalCode: p.address.postalCode, status: p.status })),
          plans: planRows,
          salesPlans: salesPlans.map((p) => ({ planId: p._id, status: p.status, startDate: p.startDate, endDate: p.endDate ?? null, billing: p.billing, managedIn: "Sales" })),
          openDeals: deals.map((d) => ({ title: d.title, stage: d.stage, milestone: d.milestone ?? null, nextAction: d.nextAction ?? null, nextActionAt: d.nextActionAt ? when(d.nextActionAt, tz) : null })),
          openTasks: openTasks.map((t) => ({ taskId: t._id, title: t.title, status: t.status, nextAction: t.nextAction ?? null })),
          recentVisits: jobs.map((job) => ({ jobId: job._id, when: when(job.startsAt, tz), service: job.serviceType, status: job.status, price: job.priceCents === undefined ? "not set" : money(job.priceCents) })),
          conversation: customer.conversationHeld ? "A person has taken over this client's conversation: do not draft agent follow-ups." : null,
          billing: isOwner(ctx.role) ? { openInvoices: invoices.length, owedCents: invoices.reduce((sum, i) => sum + Math.max(0, i.totals.balanceCents), 0) } : "Shown to the Owner only.",
          accessDetails: "Kept on the property page for Owners and Managers. Never shared in Chat.",
        },
        link: { href: `/app/clients/${customer._id}`, label: `Open ${customer.name}` },
      };
    }
    case "properties": {
      const property = row as Doc<"properties">;
      // Access instructions (codes, keys, alarms) and office notes never go into Chat, for any role.
      return {
        label: `property ${property.label ?? property.address.line1}`,
        data: { propertyId: property._id, customer: await nameOf(ctx, property.customerId), address: property.address, kind: property.kind, details: property.details ?? null, parking: property.parking ?? null, crewNotes: property.crewNotes ?? null, clientNotes: property.clientNotes ?? null, accessDetails: property.accessInstructions ? "On file. Kept on the property page for Owners and Managers; never shared in Chat." : "None on file." },
        link: { href: `/app/clients/${property.customerId}/properties/${property._id}`, label: "Open the property" },
      };
    }
    case "cleaners": {
      const cleaner = row as Doc<"cleaners">;
      const windows = await ctx.db.query("availabilityWindows").withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.company._id).eq("cleanerId", cleaner._id)).take(30);
      return {
        label: `cleaner ${cleaner.name}`,
        data: {
          cleanerId: cleaner._id,
          name: cleaner.name,
          status: cleaner.status,
          engagement: cleaner.engagement,
          skills: cleaner.skills,
          serviceAreas: cleaner.serviceAreas,
          availability: windows.map((w) => ({ weekday: w.weekday, from: w.startMinute, to: w.endMinute })),
          // Pay is the Owner's to see.
          pay: isOwner(ctx.role) ? (cleaner.pay ?? null) : "Shown to the Owner only.",
        },
        link: { href: "/app/cleaners", label: "Cleaners" },
      };
    }
    case "jobs": {
      const job = row as Doc<"jobs">;
      const assignments = await jobAssignments(ctx, job);
      const crew = await Promise.all(assignments.map(async (a) => ({ cleaner: await nameOf(ctx, a.cleanerId), status: a.status })));
      const task = await liveTaskByKey(ctx, ctx.company._id, coverKey(job._id));
      return {
        label: `the visit on ${when(job.startsAt, tz)}`,
        data: { jobId: job._id, when: when(job.startsAt, tz), ends: clock(job.endsAt, tz), customer: await nameOf(ctx, job.customerId), service: job.serviceType, scope: job.scope, status: job.status, price: job.priceCents === undefined ? "not set" : money(job.priceCents), requiredCrew: job.requiredCrew ?? 1, crew, coverageTask: task ? { status: task.status, nextAction: task.nextAction ?? null } : null },
        record: { kind: "job", id: job._id },
      };
    }
    case "tasks": {
      const task = row as Doc<"tasks">;
      // A restricted Quality case's task reads as not there to someone who may not see the case.
      if (await taskHidden(ctx, task)) return null;
      return { label: `task "${task.title}"`, data: { taskId: task._id, agent: task.agent, title: task.title, status: task.status, nextAction: task.nextAction ?? null, due: when(task.dueAt, tz), question: task.openQuestion ?? null, completionCondition: task.completionCondition, outcome: task.outcome ?? null }, record: { kind: "task", id: task._id } };
    }
    case "applications": {
      const application = row as Doc<"applications">;
      const applicant = await ctx.db.get(application.applicantId);
      const need = application.needId ? await ctx.db.get(application.needId) : null;
      return { label: `the application from ${applicant?.name ?? "an applicant"}`, data: { applicationId: application._id, applicant: applicant?.name ?? null, role: need?.title ?? application.roleSeen ?? null, stage: application.stage, nextAction: application.nextAction ?? null }, link: { href: "/app/agents/recruiter/applicants", label: "Applicants" } };
    }
    case "invoices": {
      const invoice = row as Doc<"invoices">;
      const now = Date.now();
      return {
        label: `invoice ${invoice.number ?? "(draft)"}`,
        data: { invoiceId: invoice._id, number: invoice.number ?? null, customer: await nameOf(ctx, invoice.customerId), state: FINANCE_STATE_WORDS[invoiceState(invoice, now)], total: money(invoice.totals.totalCents), balance: money(invoice.totals.balanceCents), askingFor: money(amountRequested(invoice)), processing: money(invoice.totals.processingCents), due: invoice.dueAt ? when(invoice.dueAt, tz) : null, note: "Use explain_invoice for payments, credits and messages." },
        link: { href: `/app/finance?tab=invoices&invoice=${invoice._id}`, label: `Open ${invoice.number ?? "the invoice"}` },
      };
    }
    case "salesOpportunities": {
      const opportunity = view(row as Doc<"salesOpportunities">);
      if (!opportunity) return null;
      const described = await describeOpportunity(ctx, opportunity, "full");
      return { label: `the sales opportunity for ${described.customer}`, data: described, link: opportunityLink(opportunity._id, described.customer) };
    }
    case "hiringNeeds": {
      const need = row as Doc<"hiringNeeds">;
      return { label: `the role "${need.title}"`, data: { needId: need._id, title: need.title, status: need.status, openings: need.openings, engagement: need.engagement, location: need.location, payApproved: Boolean(need.compensation), pay: isOwner(ctx.role) ? (need.compensation?.pay ?? null) : need.compensation ? "Approved; shown to the Owner." : null }, link: { href: "/app/agents/recruiter/hiring-needs", label: "Hiring Needs" } };
    }
  }
}

/** The one tool that is not a business function: offering the person a few choices to answer with. */
export const ASK_FOLLOWUP = {
  name: "ask_followup",
  description: "Ask the person one focused question with two to five short answers to choose from, when you cannot continue accurately without it. Use rarely; never for simple requests.",
  input: { type: "object" as const, properties: { question: { type: "string" as const, max: 300 }, options: { type: "array" as const, items: { type: "string" as const, max: 80 }, maxItems: 5, minItems: 2 } } },
};

const ALL: ChatTool[] = [...TOOLS, ...AGREEMENT_TOOLS, ...SERVICE_TOOLS, ...GOOGLE_TOOLS, ...KNOWLEDGE_TOOLS, ...CALENDAR_TOOLS, ...FINANCE_TOOLS, ...CLEANER_TOOLS, ...BOOKING_TOOLS, ...CLIENT_TOOLS, ...SALES_TOOLS, ...PIPELINE_TOOLS, ...RETENTION_TOOLS, ...QUALITY_TOOLS, ...MARKETING_TOOLS, ...RECRUITER_SETUP_TOOLS, ...OPERATIONS_TOOLS, ...PLAN_TOOLS, ...APPLICANT_BRIEF_TOOLS, ...APPLICANT_LIST_TOOLS, ...CARE_TOOLS, ...PROSPECTOR_TOOLS, ...AGENT_TEAM_TOOLS];
export const TOOL_BY_NAME = new Map(ALL.map((tool) => [tool.name, tool]));
export const ALL_TOOLS: readonly ChatTool[] = ALL;

/**
 * Why a specialist's tool may not run for this company, or null. Chat answers general questions on any
 * plan, but it never runs an agent's work that the agent's own screens could not: an unreleased agent, or
 * one outside the company's verified plan, is closed to Chat as well.
 */
export function specialistBlock(company: Pick<Doc<"companies">, "plan">, tool: Pick<ChatTool, "specialist" | "kind">): string | null {
  if (!tool.specialist || tool.kind === "unavailable") return null;
  const verdict = agentVerdict(company, tool.specialist);
  return verdict.ok ? null : verdict.message;
}

/** The access area a tool belongs to: its own, or Recruiting for Recruiter's tools. */
export function toolArea(tool: Pick<ChatTool, "area" | "specialist">): Area | undefined {
  return tool.area ?? (tool.specialist === "recruiter" ? "recruiting" : undefined);
}

/** Why this member may not use this tool's area, or null when they may. */
export function areaBlock(member: { areas?: readonly string[] }, role: Role, tool: Pick<ChatTool, "area" | "specialist">): string | null {
  const area = toolArea(tool);
  return area && !memberMayUse(member, role, area) ? outsideAreaWords(area) : null;
}

/** The tools a member with this role is offered. A tool they may not use is not offered, and refused if called anyway. */
export function toolsFor(role: Role, company: Pick<Doc<"companies">, "plan">, only?: "recruiter" | "marketing", member?: { areas?: readonly string[] }): ChatTool[] {
  return ALL.filter((tool) => (!only || tool.specialist === only || tool.alsoIn?.includes(only) === true) && (tool.kind === "unavailable" || roleAllows(role, tool.minimumRole)) && specialistBlock(company, tool) === null && (!member || areaBlock(member, role, tool) === null));
}

/** The tool definitions a model is given. */
export function toolSpecs(role: Role, company: Pick<Doc<"companies">, "plan">, only?: "recruiter" | "marketing", member?: { areas?: readonly string[] }) {
  return [
    ...toolsFor(role, company, only, member).map((tool) => ({ name: tool.name, description: tool.description, input_schema: jsonSchema(tool.input) })),
    { name: ASK_FOLLOWUP.name, description: ASK_FOLLOWUP.description, input_schema: jsonSchema(ASK_FOLLOWUP.input) },
  ];
}

export function checkInput(tool: { input: Field }, input: unknown): Record<string, unknown> {
  return check(tool.input, input) as Record<string, unknown>;
}
