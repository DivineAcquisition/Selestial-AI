/**
 * What a customer may read about the work booked for one visit (docs/field/01-checklists.md). It is built from what
 * they approved, never from the crew's checklist words: the exact service version the visit was booked from, the extras on
 * its saved quote or plan, or the tasks in their own contract. Nothing the office typed, no crew instruction, answer,
 * photo, name or amount can reach it, because none of those is ever read here.
 *
 * When the approved detail isn't on record (an imported or hand-typed visit, a correction), it says so in a sentence
 * instead of guessing from today's service.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { activeVersions, scopeAt, seed } from "../commercial/contracts";
import { stillExcluded } from "../commercial/scope";
import { chosenScope } from "../dispatch/templates";
import { cadenceLabel, type Cadence } from "../sales/cadence";
import { PROPERTY_TASKS_HEADING } from "../services/propertyPrices";
import type { Spec } from "../services/spec";
import { scheduleLabel } from "../services/words";
import { groupAreas } from "./areas";
import { jobChecklist } from "./records";

type Ctx = QueryCtx | MutationCtx;

/** How an extra accepted after booking is written on the visit's scope. */
export const EXTRA_LINE = "Extra: ";

export type CustomerScope =
  | { kind: "list"; areas: { name: string; tasks: string[] }[]; added: string[]; excluded: string[] }
  | { kind: "summary"; words: string; added: string[] };

/** The published version the visit was booked from, if it is this company's. */
async function bookedVersion(ctx: Ctx, job: Doc<"jobs">): Promise<Doc<"serviceVersions"> | null> {
  const id = job.serviceSnapshot?.versionId;
  const version = id ? await ctx.db.get(id) : null;
  return version && version.companyId === job.companyId ? version : null;
}

/** The recurring plan this visit came from, with the version and changes that applied to its date. */
async function plannedVisit(ctx: Ctx, job: Doc<"jobs">) {
  const visit = await ctx.db
    .query("planVisits")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .first();
  const plan = visit ? await ctx.db.get(visit.planId) : null;
  return visit && plan && plan.companyId === job.companyId && plan.customerId === job.customerId ? { visit, plan } : null;
}

/** The extras chosen for this visit by id and quantity: from its own quote, or the plan's price for its date. */
async function chosenExtras(ctx: Ctx, job: Doc<"jobs">): Promise<{ id: string; quantity: number }[]> {
  const snapshot = job.serviceSnapshot;
  const quote = snapshot?.quoteId ? await ctx.db.get(snapshot.quoteId) : null;
  if (quote) {
    if (quote.companyId !== job.companyId || quote.versionId !== snapshot!.versionId || (quote.jobId !== undefined && quote.jobId !== job._id)) return [];
    // Only the extras the quote kept: an answer the service no longer sold was dropped when it was priced.
    const kept = new Set(quote.lines.filter((line) => line.key.startsWith("addon:")).map((line) => line.key.slice(6)));
    const input = JSON.parse(quote.input) as { addOns?: { id: string; quantity: number }[] };
    return (input.addOns ?? []).filter((row) => kept.has(row.id) && row.quantity > 0);
  }
  // A service plan keeps the answers its price was given for, the extras among them.
  const plan = job.planId ? await ctx.db.get(job.planId) : null;
  if (plan) {
    if (plan.companyId !== job.companyId || plan.customerId !== job.customerId) return [];
    return ((JSON.parse(plan.quoteInput) as { addOns?: { id: string; quantity: number }[] }).addOns ?? []).filter((row) => row.quantity > 0);
  }
  const planned = await plannedVisit(ctx, job);
  if (!planned) return [];
  if (planned.visit.override?.quoteInput) return (planned.visit.override.quoteInput.addOns ?? []).filter((row) => row.quantity > 0);
  const version = await ctx.db
    .query("recurringPlanVersions")
    .withIndex("by_plan_version", (q) => q.eq("planId", planned.plan._id).eq("version", planned.visit.version))
    .first();
  if (!version) return [];
  const priced = planned.visit.first && version.first ? version.first : version;
  return priced.versionId === snapshot?.versionId ? (priced.quoteInput.addOns ?? []).filter((row) => row.quantity > 0) : [];
}

function extraWords(spec: Spec, chosen: readonly { id: string; quantity: number }[]): string[] {
  return chosen.flatMap(({ id, quantity }) => {
    const addOn = spec.addOns.find((row) => row.id === id);
    // One the service already includes is in the list of what's included.
    if (!addOn || (addOn.coversItemId && spec.included.some((item) => item.id === addOn.coversItemId))) return [];
    return [quantity > 1 ? `${addOn.label} × ${quantity}` : addOn.label];
  });
}

/** The extras on this visit, by name, for the crew and the customer. Empty when none are on record. */
export async function bookedExtras(ctx: Ctx, job: Doc<"jobs">): Promise<string[]> {
  const version = await bookedVersion(ctx, job);
  return version ? extraWords(version.spec, await chosenExtras(ctx, job)) : [];
}

/** How often this visit comes round, as its plan says it, or null for a visit that is not part of a series. */
export async function visitRepeats(ctx: Ctx, job: Doc<"jobs">): Promise<string | null> {
  const plan = job.planId ? await ctx.db.get(job.planId) : null;
  if (plan) return plan.companyId === job.companyId && plan.kind === "recurring" && plan.cadence ? scheduleLabel(plan.cadence) : null;
  const planned = await plannedVisit(ctx, job);
  if (!planned) return null;
  const version = await ctx.db
    .query("recurringPlanVersions")
    .withIndex("by_plan_version", (q) => q.eq("planId", planned.plan._id).eq("version", planned.visit.version))
    .first();
  return version ? cadenceLabel(version.cadence as Cadence) : null;
}

/** Whether the visit still carries the service's own scope, not one a person typed for it. The property's own tasks are the office's note and are left aside. */
function keepsServiceScope(job: Doc<"jobs">, spec: Spec): boolean {
  const own = job.serviceSnapshot!.scope.trim();
  // An extra the customer accepted after booking adds a line of its own (lib/clientCare/extras.ts). It is on the quote too.
  const extra = (line: string) => spec.addOns.some((addOn) => line.startsWith(`${EXTRA_LINE}${addOn.label}`));
  const now = job.scope.split(`\n${PROPERTY_TASKS_HEADING}`)[0].split("\n").filter((line) => !extra(line)).join("\n").trim();
  // A long scope gives way to the property's tasks and ends in "…" (lib/services/propertyPrices.ts withPropertyTasks).
  return now === own || (now.endsWith("…") && own.startsWith(now.slice(0, -1)));
}

/** The contract's own tasks that are on this visit, in the contract's words. Null when the visit is under no contract. */
async function contractTasks(ctx: Ctx, job: Doc<"jobs">): Promise<{ section?: string; label: string }[] | null> {
  const planned = await plannedVisit(ctx, job);
  if (!planned?.plan.contractId || !planned.plan.contractSiteKey) return null;
  // Which of the contract's tasks fall on this visit. Only their ids are read from it; the words are the contract's.
  const due = new Set((await jobChecklist(ctx, job)).map((item) => item.scopeTaskId));
  const tasks = scopeAt(await activeVersions(ctx, planned.plan.contractId), planned.plan.contractSiteKey, planned.visit.date);
  if (!tasks?.length) return null;
  return tasks.filter((task) => due.has(task.id)).map((task) => seed(task)).map(({ section, label }) => ({ ...(section ? { section } : {}), label }));
}

const listed = (rows: readonly { section?: string; label: string }[]) => groupAreas(rows).map((area) => ({ name: area.name, tasks: area.rows.map(({ row }) => row.label) }));

export async function customerScope(ctx: Ctx, job: Doc<"jobs">): Promise<CustomerScope> {
  const version = await bookedVersion(ctx, job);
  const added = version ? extraWords(version.spec, await chosenExtras(ctx, job)) : [];
  const chosen = await chosenScope(ctx, job);
  if (version && !job.recovery) {
    const contract = await contractTasks(ctx, job);
    if (contract?.length) return { kind: "list", areas: listed(contract), added, excluded: stillExcluded(version.spec.excluded, [...contract.map((row) => row.label), ...added]) };
    if (!contract && version.spec.included.length && keepsServiceScope(job, version.spec)) {
      return { kind: "list", areas: listed(version.spec.included.filter((item) => !chosen || chosen(item.section)).map((item) => ({ section: item.section, label: item.label }))), added, excluded: stillExcluded(version.spec.excluded, added) };
    }
  }
  return {
    kind: "summary",
    words: job.recovery ? "This visit puts right something from an earlier one. Ask us if you'd like to know exactly what it covers." : "We don't have an itemised list on record for this visit. Ask us if you'd like to know exactly what it covers.",
    added,
  };
}
