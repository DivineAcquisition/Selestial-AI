/**
 * What a client's monthly report says: visits, the work done and owed, what inspections found, and nothing else.
 *
 * It is built from an allow list. No cost, wage, margin, price, cleaner's name, internal note, case text or access detail is
 * read into it, so none can be left in by mistake. An inspector's notes stay internal; a person adds words for the client.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { itemsOf, owedState } from "./contracts";
import { todayIn } from "../sales/plans";
import { siteServices } from "./feeDrafts";
import { daysCovered, firstDay, lastDay, monthWords } from "./fees";

type Ctx = QueryCtx | MutationCtx;

export type ReportSite = {
  label: string;
  visits: { planned: number; done: number; notDone: { date: string; why: string }[] };
  tasks: { done: number; planned: number };
  periodic: { task: string; state: "done" | "coming" | "skipped" | "outstanding" }[];
  inspections: { count: number; checked: number; issues: { area: string; date: string; fixed: boolean }[] };
};
export type Report = { month: string; /** The day it counts up to, while the month isn't over. */ upTo: string | null; company: string; client: string; sites: ReportSite[] };

const dayWords = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Why a planned visit didn't happen, in words a client can read. The office's own reason is not passed on. */
function whyNot(visit: Doc<"planVisits">, job: Doc<"jobs"> | null): string {
  if (visit.exception?.startsWith("The building is closed")) return "building closed";
  if (visit.exception?.startsWith("The company is closed")) return "outside our working days";
  if (visit.exception === "Paused") return "service paused";
  if (visit.state === "skipped" || job?.skipped) return "skipped";
  return "cancelled";
}

export async function buildReport(ctx: Ctx, company: Doc<"companies">, contract: Doc<"serviceContracts">, month: string): Promise<Report> {
  const customer = await ctx.db.get(contract.customerId);
  // Visits still to come haven't been missed, so a month that isn't over counts only up to today.
  const today = todayIn(contract.timezone);
  const until = today < lastDay(month) ? today : lastDay(month);
  const sites: ReportSite[] = [];
  for (const site of await siteServices(ctx, contract)) {
    if (!daysCovered(month, site.service)) continue;
    const visits = (
      await ctx.db
        .query("planVisits")
        .withIndex("by_plan_date", (q) => q.eq("planId", site.planId).gte("date", firstDay(month)).lte("date", until))
        .take(120)
    ).filter((visit) => !visit.exception?.startsWith("Replaced"));
    const out: ReportSite = { label: site.label, visits: { planned: visits.length, done: 0, notDone: [] }, tasks: { done: 0, planned: 0 }, periodic: [], inspections: { count: 0, checked: 0, issues: [] } };
    for (const visit of visits) {
      const job = visit.jobId ? await ctx.db.get(visit.jobId) : null;
      if (!job || job.status === "cancelled") {
        out.visits.notDone.push({ date: visit.date, why: whyNot(visit, job) });
        continue;
      }
      if (job.status !== "completed") continue;
      out.visits.done += 1;
      for (const item of await itemsOf(ctx, company._id, job._id)) {
        out.tasks.planned += 1;
        if (item.state === "done") out.tasks.done += 1;
      }
      const inspection = await ctx.db
        .query("siteInspections")
        .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
        .first();
      if (inspection?.status !== "complete") continue;
      out.inspections.count += 1;
      const found = inspection.caseId ? await ctx.db.get(inspection.caseId) : null;
      for (const item of inspection.items) {
        if (item.outcome === "pass" || item.outcome === "issue") out.inspections.checked += 1;
        if (item.outcome === "issue") out.inspections.issues.push({ area: item.label, date: visit.date, fixed: found?.stage === "closed" && found.outcome?.code !== "correction_not_verified" });
      }
    }
    const owed = await ctx.db
      .query("scopeObligations")
      .withIndex("by_plan_due", (q) => q.eq("planId", site.planId).gte("dueDate", firstDay(month)).lte("dueDate", lastDay(month)))
      .take(100);
    for (const row of owed) {
      const state = await owedState(ctx, row);
      out.periodic.push({ task: row.task, state: state === "done" ? "done" : state === "waived" ? "skipped" : state === "needs_decision" ? "outstanding" : "coming" });
    }
    sites.push(out);
  }
  return { month, upTo: until < lastDay(month) ? until : null, company: company.name, client: customer?.name ?? "Client", sites };
}

const PERIODIC = { done: "done", coming: "scheduled", skipped: "skipped, as agreed", outstanding: "still to be done" } as const;
const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** The email, in full. What the person sees in the preview is this text, not a summary of it. */
export function reportEmail(report: Report, note: string | null): { subject: string; body: string } {
  const lines: string[] = [`Service report for ${monthWords(report.month)}${report.upTo ? `, up to ${dayWords(report.upTo)}` : ""}`, `Prepared for ${report.client} by ${report.company}`];
  if (note) lines.push("", note);
  for (const site of report.sites) {
    lines.push("", site.label, `- Visits: ${site.visits.done} of ${site.visits.planned} planned were completed.`);
    for (const missed of site.visits.notDone) lines.push(`  ${dayWords(missed.date)}: no visit (${missed.why}).`);
    if (site.tasks.planned) lines.push(`- Tasks on those visits: ${site.tasks.done} of ${site.tasks.planned} marked done.`);
    for (const row of site.periodic) lines.push(`- ${row.task}: ${PERIODIC[row.state]}.`);
    if (site.inspections.count) {
      lines.push(`- Inspections: ${n(site.inspections.count, "visit")} inspected, ${n(site.inspections.checked, "area")} checked, ${n(site.inspections.issues.length, "issue")} found.`);
      for (const issue of site.inspections.issues) lines.push(`  ${dayWords(issue.date)}, ${issue.area}: ${issue.fixed ? "put right" : "being put right"}.`);
    } else lines.push("- Inspections: none this month.");
  }
  if (!report.sites.length) lines.push("", "There was no service this month.");
  return { subject: `${monthWords(report.month)} service report from ${report.company}`.slice(0, 150), body: lines.join("\n") };
}
