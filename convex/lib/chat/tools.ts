import { LOOK_ONLY_WORDS, memberMayChange, memberMayUse, outsideAreaWords, type Area } from "../areas";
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
import type { MutationCtx } from "../../_generated/server";
import { checkedNeed, openNeed } from "../../hiringNeeds";
import { authorityFor, pausedWords } from "../authority";
import { agentVerdict } from "../billing/access";
import { jobChecklist } from "../checklist/records";
import { clientsNamed } from "../clients/directory";
import { AGENT_PROFILES } from "../departments";
import { runTool as dispatchTool, type ToolInput as DispatchInput, type ToolName as DispatchToolName } from "../dispatch/tools";
import { currentCoverAction } from "../dispatch/workflow";
import { jobAssignments } from "../dispatch/facts";
import { money } from "../dispatch/pay";
import type { Actor } from "../events";
import { runTool as recruiterTool, type ToolInput as RecruiterInput, type ToolName as RecruiterToolName } from "../recruiter/tools";
import { isManager, type Role } from "../roles";
import { AGENTS, type Agent } from "../statuses";
import { assistantAuthor, chatRecord } from "./origin";

export { assistantAuthor, chatRecord };
export { describeRecord, type RecordTable } from "./describe";
import { liveTaskByKey, openTask } from "../taskState";
import { addLocalDays, clock } from "../time";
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
import { isOn } from "../prospector/release";
import { PROSPECTOR_TOOLS } from "./prospectorTools";
import { PROSPECTOR_VIEW_TOOLS } from "./prospectorViewTools";
import { SALES_TOOLS } from "./salesTools";
import { describeRecord, nameOf, type RecordTable, visibleTasks, when } from "./describe";
import { PIPELINE_TOOLS } from "./pipelineTools";
import { APPLICANT_LIST_TOOLS } from "./applicantListTools";
import { SCREENING_TOOLS } from "./screeningTools";
import { FINANCE_TOOLS } from "./financeTools";
import { CLIENT_TOOLS } from "./clientTools";
import { ACTION_TOOLS } from "./actionTools";
import { QUALITY_TOOLS } from "./qualityTools";
import { CARE_TOOLS } from "./careTools";
import { RETENTION_TOOLS } from "./retentionTools";
import { RECRUITER_SETUP_TOOLS } from "./recruiterSetupTools";
import { PLAN_TOOLS } from "./planTools";
import { OPERATIONS_TOOLS } from "./operationsTools";
import { APPLICANT_BRIEF_TOOLS } from "./applicantBriefTools";
import { atLeast } from "./describe";
import { localDateKey } from "../finance/settings";
import { AGENT_TEAM_TOOLS } from "./agentTeamTools";
import { CONTROL_TOOLS } from "./controlTools";
import { MONEY_TOOLS } from "./moneyTools";
import { RECORD_TOOLS } from "./recordTools";
import { VISIT_TOOLS } from "./visitTools";
import { LAUNCH_TOOLS } from "./launchTools";
import { INTEGRATION_TOOLS } from "./integrationTools";
import { OBJECTIVE_TOOLS } from "./objectiveTools";
import { localDay, localInstant } from "./localDay";
import { ARTIFACT_KINDS, ARTIFACT_STATES, type ArtifactKind, type ArtifactState, type Link, type RecordRef } from "./schema";
import type { Work } from "./work";
import { featureOn, ownedAsset, queueGeneration, settingFor, capabilityFor, checkedParams } from "../ai/media";
import { resolve as resolveCapability } from "../ai/registry";
import { allowanceRow, mediaAllowance, monthKey } from "../ai/usage";
import { priceSummary, scheduleFacts } from "../services/engine";
import type { Schedule } from "../services/spec";
import { publishedCatalog } from "../services/store";
import { mayWorkflow, POWER_WORDS, type WorkflowPower } from "../workflows/powers";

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
  | { status: "done" | "proposed"; summary: string; data: Record<string, unknown>; link?: Link; record?: RecordRef; artifact?: { artifactId: Id<"chatArtifacts">; version: number }; agreement?: { agreementId: Id<"agreements">; version: number }; plan?: { planId: Id<"configurationPlans"> }; objective?: { objectiveId: Id<"objectives">; revision: number } }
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
  /** Workflows: the permission it needs, which the Owner sets per member. It decides instead of the role (areaBlock below). */
  power?: WorkflowPower;
  specialist?: Specialist;
  /** Also offered in these specialists' own conversations, though it isn't theirs (a configuration plan spans domains). */
  alsoIn?: readonly ("recruiter" | "marketing")[];
  /** The access area the tool reads or changes. Recruiter's tools are Recruiting unless they say otherwise. */
  area?: Area;
  /** Writes something of the person's own (a document drafted in chat), so it needs no area. */
  anyArea?: true;
  /** Offered only while agents may work together for the company (agents/collab/settings.ts). It checks that again itself. */
  together?: true;
  /** Offered only where Prospector's five views are on (lib/prospector/release.ts). It checks that again itself. */
  views?: true;
  /** The person approves the exact preview before anything happens. */
  confirm?: boolean;
  /** For a `confirm` tool: what approving will do, bound to the state it was shown for. */
  preview?: (ctx: ToolCtx, args: Record<string, unknown>) => Promise<Outcome>;
  /** The approval is of the whole preview (an email as it will go): an agent's approval card never cuts it short. */
  wholePreview?: true;
  run: (ctx: ToolCtx, args: Record<string, unknown>) => Promise<Outcome>;
};

/** A Supervisor is no more than Office here, and is refused before any of this by the company builders. */
const ROLE_RANK: Record<Role, number> = { supervisor: 0, office: 0, manager: 1, owner: 2 };
export const roleAllows = (role: Role, minimum: Role) => ROLE_RANK[role] >= ROLE_RANK[minimum];

const refused = (why: string, data?: Record<string, unknown>): Outcome => ({ status: "refused", why, data });
const unavailable = (why: string): Outcome => ({ status: "unavailable", why });
const DAY = 24 * 60 * 60 * 1000;

// ── Small helpers ────────────────────────────────────────────────────────────────────────────────

export { localDay };

function idOf<T extends "customers" | "cleaners" | "jobs" | "tasks" | "applications" | "hiringNeeds" | "properties">(ctx: ToolCtx, table: T, value: unknown): Id<T> | null {
  return typeof value === "string" ? ctx.db.normalizeId(table, value) : null;
}

async function ownedRow<T extends "customers" | "cleaners" | "jobs" | "tasks" | "applications" | "hiringNeeds" | "properties">(ctx: ToolCtx, table: T, value: unknown): Promise<Doc<T> | null> {
  const id = idOf(ctx, table, value);
  const row = id ? ((await ctx.db.get(id)) as (Doc<T> & { companyId: Id<"companies"> }) | null) : null;
  return row && row.companyId === ctx.company._id ? row : null;
}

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

/** The most visits one read of the schedule takes. */
const LIST_JOBS = 500;
/** How many of the newest applicants a name is looked for among. */
const APPLICANTS_READ = 2000;
/** The most cleaners of one status, and hiring needs, looked through for a name. An answer that reached it says so. */
const CLEANERS_READ = 1000;
const NEEDS_READ = 1000;

/** Each day's visits, counted in code: a model never has to count a list, and a list may be shown in part. */
function dayTotals(rows: { day: string; status: string; uncovered: boolean }[]) {
  const days = new Map<string, { day: string; visits: number; cancelled: number; uncovered: number }>();
  for (const row of rows) {
    const day = days.get(row.day) ?? { day: row.day, visits: 0, cancelled: 0, uncovered: 0 };
    day.visits += 1;
    if (row.status === "cancelled") day.cancelled += 1;
    if (row.uncovered) day.uncovered += 1;
    days.set(row.day, day);
  }
  return [...days.values()];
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
          activeCustomers: atLeast(customers.length, 1000),
          readyCleaners: atLeast(cleaners.length, 1000),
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
        summary: `${atLeast(approvals.length, 100)} approval${approvals.length === 1 ? "" : "s"} waiting, ${atLeast(decisions.length, 100)} task${decisions.length === 1 ? "" : "s"} with a person, ${atLeast(overdue.length, 100)} overdue, ${jobs.length === 300 ? "at least " : ""}${uncovered.length} uncovered visit${uncovered.length === 1 ? "" : "s"} in ${days} days`,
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
    description: "Visits between two dates on the company's clock (up to 14 days), with customer, service, price if set, and accepted versus required cleaners, and how many there are each day.",
    kind: "read",
    minimumRole: "office",
    input: { type: "object", properties: { from: { type: "string", max: 10, description: "First day, YYYY-MM-DD." }, to: { type: "string", max: 10, description: "Last day included, YYYY-MM-DD." }, uncoveredOnly: { type: "boolean", optional: true, description: "List only the visits without enough accepted cleaners. The totals still count every visit." } } },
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
        .take(LIST_JOBS);
      const rows = [];
      for (const job of jobs) {
        const crew = await accepted(ctx, job);
        rows.push({ jobId: job._id, day: localDateKey(job.startsAt, tz), when: when(job.startsAt, tz), ends: clock(job.endsAt, tz), customer: await nameOf(ctx, job.customerId), service: job.serviceType, status: job.status, price: job.priceCents === undefined ? "not set" : money(job.priceCents), accepted: crew.accepted, required: crew.required, offersOut: crew.offered, uncovered: job.status === "scheduled" && crew.accepted < crew.required });
      }
      return { status: "done", summary: `${atLeast(rows.length, LIST_JOBS)} visit${rows.length === 1 ? "" : "s"} from ${args.from} to ${args.to}; ${rows.filter((row) => row.uncovered).length} without enough accepted cleaners`, link: { href: "/app/schedule", label: "Open the schedule" }, data: { days: dayTotals(rows), visits: args.uncoveredOnly === true ? rows.filter((row) => row.uncovered) : rows, ...(jobs.length === LIST_JOBS ? { more: `Only the first ${LIST_JOBS} visits were read. Ask for fewer days.` } : {}) } };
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
      let notAll: string | null = null;
      if (args.kind === "customers") {
        const rows = await clientsNamed(ctx, ctx.company._id, query);
        found = rows.map((row) => ({ id: row._id, table: "customers", name: row.name, kind: row.kind, ...(row.status === "archived" ? { archived: true } : {}) }));
      } else if (args.kind === "cleaners") {
        const rows = [];
        for (const status of ["ready", "onboarding", "paused"] as const) {
          const some = await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", status)).take(CLEANERS_READ);
          if (some.length === CLEANERS_READ) notAll = `Only ${CLEANERS_READ.toLocaleString("en-US")} cleaners of one status were read, so this may not be everyone. Cleaners has the whole list.`;
          rows.push(...some);
        }
        found = rows.filter((row) => match(row.name)).map((row) => ({ id: row._id, table: "cleaners", name: row.name, status: row.status }));
      } else if (args.kind === "hiringNeeds") {
        const rows = await ctx.db
          .query("hiringNeeds")
          .withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id))
          .take(NEEDS_READ);
        if (rows.length === NEEDS_READ) notAll = `Only ${NEEDS_READ.toLocaleString("en-US")} hiring needs were read, so this may not be all of them. Recruiter has the whole list.`;
        found = rows.filter((row) => match(row.title)).map((row) => ({ id: row._id, table: "hiringNeeds", title: row.title, status: row.status }));
      } else {
        const applicants = await ctx.db
          .query("applicants")
          .withIndex("by_company_created", (q) => q.eq("companyId", ctx.company._id))
          .order("desc")
          .take(APPLICANTS_READ);
        if (applicants.length === APPLICANTS_READ) notAll = `Only the newest ${APPLICANTS_READ.toLocaleString("en-US")} applicants were read. An older one is in Recruiter, under Applicants.`;
        for (const applicant of applicants.filter((row) => match(row.name))) {
          const applications = await ctx.db
            .query("applications")
            .withIndex("by_company_applicant", (q) => q.eq("companyId", ctx.company._id).eq("applicantId", applicant._id))
            .take(5);
          for (const application of applications) found.push({ id: application._id, table: "applications", name: applicant.name ?? "Unnamed applicant", stage: application.stage });
        }
      }
      return { status: "done", summary: `${found.length} match${found.length === 1 ? "" : "es"} for "${args.query}"`, data: { matches: found.slice(0, 25), more: found.length > 25, ...(notAll ? { notAll } : {}) } };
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
      if (authority.kind === "paused" && authority.by) return refused(`${pausedWords("Dispatch", authority.by)} ${authority.by === "run" ? "Offer" : "You can still offer"} it yourself with change_visit_crew.`);
      if (authority.kind !== "level" || authority.level === "off") return refused(authority.kind === "paused" ? "Dispatch is paused. The Owner can turn it back on with resume_agent, or offer the visit yourself with change_visit_crew." : `The permission is off (${action}). The Owner can change it with set_agent_permission, or offer the visit yourself with change_visit_crew.`);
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
      if (authority.kind === "paused" && authority.by) return refused(`${pausedWords("Recruiter", authority.by)} ${authority.by === "run" ? "Ask Recruiter in its own chat, or send" : "You can send"} the link yourself from the applicant's page.`);
      if (authority.kind !== "level" || authority.level === "off") return refused(authority.kind === "paused" ? "Recruiter is paused. The Owner can turn it back on with resume_agent." : "The permission is off (recruiter.send_invitation). The Owner can change it with set_agent_permission.");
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
      const items = await jobChecklist(ctx, job);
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
    anyArea: true,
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
      return { status: "done", summary: `Read "${artifact.title}" version ${version.version}`, data: { artifactId: artifact._id, title: artifact.title, kind: artifact.kind, version: version.version, latestVersion: artifact.currentVersion, state: STATE_WORDS[artifact.state], content: version.content } };
    },
  },
  {
    name: "revise_draft",
    anyArea: true,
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
    anyArea: true,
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
    name: "update_price_book",
    label: "Changing a live price",
    description: "Change a service's live price. Call it only to learn how: prices change through edit_service_draft and publish_service.",
    kind: "unavailable",
    minimumRole: "owner",
    specialist: "sales",
    input: { type: "object", properties: { service: { type: "string", optional: true, max: 200 }, priceCents: { type: "number", optional: true, integer: true, min: 0 } } },
    run: async () => unavailable("Change the price with edit_service_draft, then publish_service: the Owner approves the exact before → after and its effect on quotes, bookings and plans, and it goes live then. A Manager submits it for the Owner with submit_service_for_review."),
  },
  {
    name: "launch_campaign",
    label: "Launching a campaign",
    description: "Turn on ads or allow ad spending from a chat reply. NEVER AVAILABLE: call it only to learn where launching happens. To plan ads, use prepare_ad_launch.",
    kind: "unavailable",
    minimumRole: "owner",
    specialist: "marketing",
    input: { type: "object", properties: { name: { type: "string", optional: true, max: 200 } } },
    run: async () =>
      unavailable(
        "A chat reply can't turn ads on or allow spending. Plan them with prepare_ad_launch and change them with revise_ad_launch. Then the Owner opens the launch, approves the ads (they are made paused and can't spend), reads the exact amounts and dates, and authorizes them there. Nothing was created and nothing was spent.",
      ),
  },
];


/** The one tool that is not a business function: offering the person a few choices to answer with. */
export const ASK_FOLLOWUP = {
  name: "ask_followup",
  description: "Ask the person one focused question with two to five short answers to choose from, when you cannot continue accurately without it. Use rarely; never for simple requests.",
  input: { type: "object" as const, properties: { question: { type: "string" as const, max: 300 }, options: { type: "array" as const, items: { type: "string" as const, max: 80 }, maxItems: 5, minItems: 2 } } },
};

const ALL: ChatTool[] = [...TOOLS, ...AGREEMENT_TOOLS, ...SERVICE_TOOLS, ...GOOGLE_TOOLS, ...KNOWLEDGE_TOOLS, ...CALENDAR_TOOLS, ...FINANCE_TOOLS, ...CLEANER_TOOLS, ...BOOKING_TOOLS, ...CLIENT_TOOLS, ...ACTION_TOOLS, ...SALES_TOOLS, ...PIPELINE_TOOLS, ...RETENTION_TOOLS, ...QUALITY_TOOLS, ...MARKETING_TOOLS, ...RECRUITER_SETUP_TOOLS, ...OPERATIONS_TOOLS, ...PLAN_TOOLS, ...APPLICANT_BRIEF_TOOLS, ...APPLICANT_LIST_TOOLS, ...SCREENING_TOOLS, ...CARE_TOOLS, ...PROSPECTOR_TOOLS, ...PROSPECTOR_VIEW_TOOLS, ...AGENT_TEAM_TOOLS, ...LAUNCH_TOOLS, ...OBJECTIVE_TOOLS, ...RECORD_TOOLS, ...VISIT_TOOLS, ...MONEY_TOOLS, ...CONTROL_TOOLS, ...INTEGRATION_TOOLS];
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

type ToolMember = { areas?: readonly string[]; workflowPowers?: readonly WorkflowPower[] };

/** Why this member may not use this tool: its area isn't theirs, or the Owner hasn't given them that workflow permission. Null when they may. */
export function areaBlock(member: ToolMember, role: Role, tool: Pick<ChatTool, "area" | "specialist" | "power" | "kind" | "anyArea">): string | null {
  if (tool.power && !mayWorkflow(member, role, tool.power)) return POWER_WORDS[tool.power].refused;
  const area = toolArea(tool);
  if (area) return memberMayUse(member, role, area) ? null : outsideAreaWords(area);
  // Day-to-day work: reading is open, and a tool that writes or drafts is a change to it.
  return (tool.kind === "write" || tool.kind === "draft") && !tool.anyArea && !memberMayChange(member, role, undefined) ? LOOK_ONLY_WORDS : null;
}

/** The tools a member with this role is offered. A tool they may not use is not offered, and refused if called anyway. */
export function toolsFor(role: Role, company: Pick<Doc<"companies">, "plan"> & { _id?: Id<"companies"> }, only?: "recruiter" | "marketing", member?: ToolMember, together = false): ChatTool[] {
  return ALL.filter((tool) => (together || !tool.together) && (!tool.views || (company._id !== undefined && isOn("views", company._id))) && (!only || tool.specialist === only || tool.alsoIn?.includes(only) === true) && (tool.kind === "unavailable" || roleAllows(role, tool.minimumRole)) && specialistBlock(company, tool) === null && (member ? areaBlock(member, role, tool) === null : !tool.power || mayWorkflow({}, role, tool.power)));
}

/** The tool definitions a model is given. */
export function toolSpecs(role: Role, company: Pick<Doc<"companies">, "plan"> & { _id?: Id<"companies"> }, only?: "recruiter" | "marketing", member?: ToolMember, together = false) {
  return [
    ...toolsFor(role, company, only, member, together).map((tool) => ({ name: tool.name, description: tool.description, input_schema: jsonSchema(tool.input) })),
    { name: ASK_FOLLOWUP.name, description: ASK_FOLLOWUP.description, input_schema: jsonSchema(ASK_FOLLOWUP.input) },
  ];
}

export function checkInput(tool: { input: Field }, input: unknown): Record<string, unknown> {
  return check(tool.input, input) as Record<string, unknown>;
}
