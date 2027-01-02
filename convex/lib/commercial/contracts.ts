/**
 * The service contract: what an accepted proposal promised, carried onto each shift.
 *
 * Every step can run twice. A contract is found by its setup, a plan's visit by its date (lib/sales/plans.ts), and work
 * owed for a month or quarter by its contract, site, task and period, so a retry makes nothing a second time.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { areaNamed, issueAreas, jobAreas, jobChecklist, jobEvidence, rulesFor } from "../checklist/records";
import { currentTemplate } from "../dispatch/templates";
import { recordEvent, type Actor } from "../events";
import type { Cadence } from "../sales/cadence";
import type { ProposalContent } from "../sales/proposalContent";
import { visitScope as serviceWords } from "../services/operations";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { commercialVerdict } from "./access";
import { dueOn, visitWords, type DueTask, type ScopeTask } from "./scope";

type Ctx = QueryCtx | MutationCtx;

export async function contractOfSetup(ctx: Ctx, setupId: Id<"serviceSetups">): Promise<Doc<"serviceContracts"> | null> {
  return ctx.db
    .query("serviceContracts")
    .withIndex("by_setup", (q) => q.eq("setupId", setupId))
    .unique();
}

/**
 * The contract for an accepted proposal that carries a task schedule. Made at acceptance, or at the first site's start
 * for a company that moved to a plan with contracts in between. Null: this proposal has no schedule to carry, or the
 * plan has no contracts, and service starts as it always has.
 */
export async function ensureContract(ctx: MutationCtx, company: Doc<"companies">, setup: Doc<"serviceSetups">, content: ProposalContent, today: string): Promise<Doc<"serviceContracts"> | null> {
  const existing = await contractOfSetup(ctx, setup._id);
  if (existing) return existing;
  const fee = content.terms.fixedFee;
  const sites = setup.sites.flatMap((site) => {
    const tasks = content.sites.find((s) => s.key === site.key)?.internal.scopeTasks;
    return tasks?.length || fee ? [{ key: site.key, propertyId: site.propertyId, label: site.label, tasks: tasks ?? [] }] : [];
  });
  if (!sites.length || !(await commercialVerdict(ctx, company, fee ? "commercial_billing" : "commercial_contracts")).ok) return null;
  const now = Date.now();
  const contractId = await ctx.db.insert("serviceContracts", { companyId: setup.companyId, customerId: setup.customerId, setupId: setup._id, proposalId: setup.proposalId, proposalVersion: setup.version, title: content.title, status: "pending", timezone: company.timezone, currentVersion: 1, createdAt: now, updatedAt: now });
  await ctx.db.insert("contractVersions", { companyId: setup.companyId, contractId, version: 1, effectiveFrom: today, state: "active", sites, createdAt: now });
  if (fee) await ctx.db.insert("contractFees", { companyId: setup.companyId, contractId, version: 1, cents: fee.cents, timing: fee.timing, partMonth: fee.partMonth, ...(fee.split ? { split: fee.split } : {}), from: "0000-01", agreed: `Proposal version ${setup.version}, accepted`, createdAt: now });
  await recordEvent(ctx, { companyId: setup.companyId, type: "service_contract.created", actor: { kind: "system" }, subject: { table: "serviceContracts", id: contractId }, data: { setupId: setup._id, sites: sites.length } });
  return (await ctx.db.get(contractId))!;
}

export async function activeVersions(ctx: Ctx, contractId: Id<"serviceContracts">): Promise<Doc<"contractVersions">[]> {
  const rows = await ctx.db
    .query("contractVersions")
    .withIndex("by_contract_version", (q) => q.eq("contractId", contractId))
    .take(200);
  return rows.filter((row) => row.state === "active").sort((a, b) => a.version - b.version);
}

/** A site's scope on a date: the latest approved version in effect then. */
export function scopeAt(versions: Doc<"contractVersions">[], siteKey: string, date: string): ScopeTask[] | null {
  let found: ScopeTask[] | null = null;
  for (const version of versions) if (version.effectiveFrom <= date || version.version === 1) found = version.sites.find((site) => site.key === siteKey)?.tasks ?? found;
  return found;
}

export type ChecklistSeed = { section?: string; label: string; requiresPhoto: boolean; scopeTaskId: string; instruction?: string };
export type VisitScope = { contractId: Id<"serviceContracts">; siteKey: string; items: ChecklistSeed[]; owed: { task: ScopeTask; period: string; rowId: Id<"scopeObligations"> | null }[] };

/** A contract task as the crew is given it. */
export const seed = (task: ScopeTask): ChecklistSeed => ({ ...(task.zone ? { section: task.zone } : {}), label: task.quantity ? `${task.task} (${task.quantity}${task.unit ? ` ${task.unit}` : ""})` : task.task, requiresPhoto: task.requiresPhoto, scopeTaskId: task.id, ...(task.instruction ? { instruction: task.instruction } : {}) });

const owedRow = (ctx: Ctx, contractId: Id<"serviceContracts">, siteKey: string, taskId: string, period: string) =>
  ctx.db
    .query("scopeObligations")
    .withIndex("by_task_period", (q) => q.eq("contractId", contractId).eq("siteKey", siteKey).eq("taskId", taskId).eq("period", period))
    .unique();

/**
 * What one scheduled date owes, from the contract. Null when the plan has no contract. Work already settled for its
 * period (done, on another visit, or agreed as not owed) is left out.
 */
export async function visitScope(ctx: Ctx, plan: Doc<"recurringPlans">, date: string, schedule: { cadence: Cadence; from: string }): Promise<VisitScope | null> {
  if (!plan.contractId || !plan.contractSiteKey) return null;
  const tasks = scopeAt(await activeVersions(ctx, plan.contractId), plan.contractSiteKey, date);
  // A contract for a fixed fee alone has no dated tasks: its visits keep the service's own checklist.
  if (!tasks?.length) return null;
  const items: ChecklistSeed[] = [];
  const owed: VisitScope["owed"] = [];
  for (const due of dueOn(tasks, date, schedule) as DueTask[]) {
    if (due.period) {
      const row = await owedRow(ctx, plan.contractId, plan.contractSiteKey, due.task.id, due.period);
      const job = row?.jobId ? await ctx.db.get(row.jobId) : null;
      if (row && (row.decision || (job && job.status !== "cancelled"))) continue;
      owed.push({ task: due.task, period: due.period, rowId: row?._id ?? null });
    }
    items.push(seed(due.task));
  }
  return { contractId: plan.contractId, siteKey: plan.contractSiteKey, items, owed };
}

/** The to-do that asks a person where owed work goes. Settling the work settles it, however it was settled. */
const owedKey = (id: Id<"scopeObligations">) => `scope-owed:${id}`;
export async function closeOwedTask(ctx: MutationCtx, companyId: Id<"companies">, id: Id<"scopeObligations">, outcome: string, actor: Actor, to: "done" | "cancelled" = "done"): Promise<void> {
  const task = await liveTaskByKey(ctx, companyId, owedKey(id));
  if (task) await setTaskState(ctx, task, to, { outcome, closedAt: Date.now(), withPersonSince: null }, actor);
}

/** Records the month's or quarter's work a date owes, on its visit, or on no visit when the date had none. */
export async function recordOwed(ctx: MutationCtx, plan: Doc<"recurringPlans">, scope: VisitScope | null, date: string, jobId: Id<"jobs"> | null, actor: Actor): Promise<void> {
  if (!scope) return;
  const now = Date.now();
  for (const { task, period, rowId } of scope.owed) {
    let id = rowId;
    if (id) await ctx.db.patch(id, { planId: plan._id, task: task.task, dueDate: date, jobId: jobId ?? undefined, updatedAt: now });
    else id = await ctx.db.insert("scopeObligations", { companyId: plan.companyId, contractId: scope.contractId, siteKey: scope.siteKey, planId: plan._id, taskId: task.id, task: task.task, period, dueDate: date, ...(jobId ? { jobId } : {}), createdAt: now, updatedAt: now });
    if (jobId) await closeOwedTask(ctx, plan.companyId, id, `It is on the ${date} visit.`, actor);
    else if (!(await liveTaskByKey(ctx, plan.companyId, owedKey(id))))
      await openTask(ctx, {
        companyId: plan.companyId,
        agent: "dispatch",
        title: `${task.task.slice(0, 120)} has no visit to be done on`,
        nextAction: `It was due ${date}, when there is no visit. Move it to another visit, or record that the client agreed to skip it for this period.`,
        dueAt: now + 2 * 86_400_000,
        completionCondition: "The task is on another visit, or waived with a reason.",
        about: { table: "customers", id: plan.customerId },
        key: owedKey(id),
        actor,
      });
  }
}

export async function addItems(ctx: MutationCtx, companyId: Id<"companies">, jobId: Id<"jobs">, items: readonly ChecklistSeed[], startAt = 0): Promise<void> {
  let order = startAt;
  const areas = await jobAreas(ctx, { _id: jobId, companyId });
  for (const item of items) {
    const areaKey = areaNamed(areas, item.section);
    await ctx.db.insert("checklistItems", { companyId, jobId, order: order++, ...item, state: "pending", ...(areaKey ? { areaKey } : {}) });
  }
}

export const itemsOf = (ctx: Ctx, companyId: Id<"companies">, jobId: Id<"jobs">) => jobChecklist(ctx, { _id: jobId, companyId });

/**
 * Keeps a booked visit's zone rules with its tasks after the contract's tasks changed. A zone with nothing left on this
 * visit no longer asks for photos or the lead's word, unless the crew already recorded something there. A zone that is
 * new to the visit takes the rule the service's checklist sets for it, as it would on a visit booked today. Zones that
 * were already here keep the rules they were issued with.
 */
async function followZones(ctx: MutationCtx, job: Doc<"jobs">, before: readonly Doc<"checklistItems">[]): Promise<void> {
  const now = await itemsOf(ctx, job.companyId, job._id);
  const areas = await jobAreas(ctx, job);
  const had = new Set(before.map((item) => item.areaKey));
  const empty = areas.filter((area) => !area.outcome && had.has(area.key) && !now.some((item) => item.areaKey === area.key));
  const pictured = new Set(empty.length ? (await jobEvidence(ctx, job)).map((row) => row.areaKey) : []);
  for (const area of empty) if (!pictured.has(area.key)) await ctx.db.delete(area._id);

  const zone = (section: string | undefined) => section?.trim().toLowerCase();
  const known = new Set([...before.map((item) => zone(item.section)), ...areas.map((area) => zone(area.name))]);
  const added = now.filter((item) => item.scopeTaskId && !item.areaKey && item.section && !known.has(zone(item.section)));
  if (added.length) await issueAreas(ctx, job, rulesFor((await currentTemplate(ctx, job.companyId, job.serviceType, job.serviceSnapshot?.serviceId))?.areas, added.map((item) => item.section)));
  const current = await jobAreas(ctx, job);
  for (const item of added) {
    const areaKey = areaNamed(current, item.section);
    if (areaKey) await ctx.db.patch(item._id, { areaKey });
  }
}

/**
 * Keeps a booked visit's words with its checklist after the checklist changed, for the office and for whoever has an offer
 * or accepted: the crew's page shows both. `before` is what the checklist held. Words a person wrote are left alone.
 */
export async function followChecklist(ctx: MutationCtx, jobId: Id<"jobs">, before: readonly Doc<"checklistItems">[]): Promise<void> {
  const job = await ctx.db.get(jobId);
  if (job) await followZones(ctx, job, before);
  const version = job?.serviceSnapshot?.versionId ? await ctx.db.get(job.serviceSnapshot.versionId) : null;
  if (!job || !version) return;
  // Visits booked before their words followed the contract still carry the service's own list.
  const inOrder = (items: readonly Doc<"checklistItems">[]) => [...items].sort((a, b) => a.order - b.order);
  const ours = new Set([visitWords(version.spec, inOrder(before)), serviceWords(version.spec).slice(0, 2000)]);
  const scope = visitWords(version.spec, inOrder(await itemsOf(ctx, job.companyId, jobId)));
  if (ours.has(job.scope) && job.scope !== scope) await ctx.db.patch(jobId, { scope, serviceSnapshot: { ...job.serviceSnapshot!, scope } });
  const crew = await ctx.db
    .query("assignments")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", jobId))
    .take(50);
  for (const row of crew) if ((row.status === "offered" || row.status === "accepted") && ours.has(row.scope) && row.scope !== scope) await ctx.db.patch(row._id, { scope });
}

export type OwedState = "scheduled" | "done" | "moved" | "waived" | "needs_decision";
export const OWED_WORDS: Record<OwedState, string> = { scheduled: "On a visit", done: "Done", moved: "Moved to another visit", waived: "Agreed as not owed", needs_decision: "Needs a decision" };

/** Where one piece of owed work stands, read from the visit itself so it can't disagree with it. */
export async function owedState(ctx: Ctx, row: Doc<"scopeObligations">): Promise<OwedState> {
  if (row.decision?.kind === "waived") return "waived";
  const job = row.jobId ? await ctx.db.get(row.jobId) : null;
  if (!job || job.status === "cancelled") return "needs_decision";
  const item = (await itemsOf(ctx, row.companyId, job._id)).find((i) => i.scopeTaskId === row.taskId);
  if (item?.state === "done") return "done";
  // Skipped by the crew, or the visit closed without it: still owed.
  if (item?.state === "skipped" || job.status === "completed" || !item) return "needs_decision";
  return row.decision ? "moved" : "scheduled";
}
