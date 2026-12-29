/** Dispatch's rules as the Owner confirmed them, and the staffing plan. A plan sends nothing: offers still need texting, real visits and permission. */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { localParts } from "../../availability";
import { checkedPolicy, dispatchPolicy } from "../../dispatch/policy";
import { checkedSettings, dispatchSettings } from "../../dispatch/settings";
import { byMember, recordEvent } from "../../events";
import { textingProvider } from "../../quo/route";
import { quote } from "../../services/engine";
import { publishedCatalog } from "../../services/store";
import { typicalJob } from "../../configure/pricing";
import { templateById } from "../../services/templates";
import { businessSettingsOf } from "../../settings/business";
import { lineOf } from "../facts";
import type { Decisions } from "../schema";
import { staffingPlan, type PlanCleaner, type PlanVisit, type StaffingPlan, type Target } from "../staffing";
import { notOnPlan, type Env, type Outcome } from "./env";

const DAY = 86_400_000;
const link = [{ label: "Open staffing plan", href: "/app/setup/launch/staffing" }];

export async function publishRules(env: Env): Promise<Outcome> {
  const { ctx, company, item, d } = env;
  if (!env.f.included.dispatch) return notOnPlan("Dispatch isn't on your plan.");
  const current = dispatchSettings(company);
  const policy = dispatchPolicy(company);
  const nextSettings = checkedSettings({ ...current, offerWindowMinutes: d.dispatch.offerWindowMinutes, travelBufferMinutes: d.dispatch.travelBufferMinutes });
  const nextPolicy = checkedPolicy(company.dispatchPolicy, { reminderLeadMinutes: d.dispatch.reminderLeadMinutes, backupOfferWindowMinutes: d.dispatch.backupOfferWindowMinutes });
  const same = company.dispatch !== undefined && current.offerWindowMinutes === nextSettings.offerWindowMinutes && current.travelBufferMinutes === nextSettings.travelBufferMinutes && policy.reminderLeadMinutes === nextPolicy.reminderLeadMinutes && policy.backupOfferWindowMinutes === nextPolicy.backupOfferWindowMinutes;
  if (!same) {
    await ctx.db.patch(ctx.companyId, { dispatch: nextSettings, dispatchPolicy: nextPolicy });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "company.dispatch_settings_changed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { ...nextSettings, via: "launch" } });
  }
  const texts = Boolean(await textingProvider(ctx, ctx.companyId, null));
  return {
    state: "done", how: same ? "reused" : "changed", words: same ? "Already set the way you want." : "Saved.", links: [{ label: "Open Dispatch's Playbook", href: "/app/agents/dispatch/playbook" }, ...(d.lines.includes("residential") && !company.residentialPlaybook?.on ? [{ label: "Look at the Residential playbook", href: "/app/agents/dispatch/playbook#homes" }] : [])],
    facts: [{ label: "Time to answer an offer", value: `${nextSettings.offerWindowMinutes} minutes` }, { label: "Between visits", value: `${nextSettings.travelBufferMinutes} minutes` }, { label: "Reminder before a visit", value: `${d.dispatch.reminderLeadMinutes} minutes` }, { label: "Offers to cleaners", value: texts ? "Texting is connected" : "Wait for a texting number" }],
    live: { published: true, running: texts, ...(texts ? {} : { why: "Offers to cleaners go by text, and texting isn't connected yet. The plan works without it." }) },
    ...(same ? {} : { undo: [...(item.undo ?? []), { how: "changed" as const, table: "companies", id: ctx.companyId, before: { dispatch: company.dispatch ?? null, dispatchPolicy: company.dispatchPolicy ?? null, after: { dispatch: nextSettings, dispatchPolicy: nextPolicy } } }], log: { what: "changed" as const, words: "Dispatch's rules were saved." } }),
  };
}

/** The plan as the records stand now. Shared by the launch, the screen and its "work it out again". */
export async function planNow(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, workload: Decisions["workload"], now: number): Promise<{ startDay: string; plan: StaffingPlan }> {
  const startDay = localParts(now, company.timezone).day;
  const rows = await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "ready")).take(300);
  const cleaners: PlanCleaner[] = [];
  for (const row of rows) {
    const windows = await ctx.db.query("availabilityWindows").withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", row._id)).take(40);
    const off = await ctx.db.query("timeOff").withIndex("by_company_cleaner_end", (q) => q.eq("companyId", company._id).eq("cleanerId", row._id).gt("endsAt", now)).take(20);
    const exceptions = await ctx.db.query("availabilityExceptions").withIndex("by_company_cleaner_date", (q) => q.eq("companyId", company._id).eq("cleanerId", row._id).gte("date", startDay)).take(20);
    cleaners.push({ id: row._id, name: row.name, windows, off, exceptions });
  }
  const jobs = (await ctx.db.query("jobs").withIndex("by_company_start", (q) => q.eq("companyId", company._id).gte("startsAt", now - DAY).lt("startsAt", now + 8 * DAY)).take(500)).filter((job) => job.status === "scheduled" || job.status === "in_progress");
  const visits: PlanVisit[] = [];
  for (const job of jobs) {
    const assignments = await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id)).take(30);
    const customer = await ctx.db.get(job.customerId);
    visits.push({ id: job._id, label: `${customer?.name ?? "A client"}, ${job.serviceType.toLowerCase()}`, startsAt: job.startsAt, endsAt: job.endsAt, crew: job.requiredCrew ?? 1, accepted: assignments.filter((a) => a.status === "accepted").map((a) => a.cleanerId), offered: assignments.filter((a) => a.status === "offered" && a.respondBy > now).length });
  }
  const hours = businessSettingsOf(company).hours;
  const workdays = hours.length ? [...new Set(hours.map((row) => row.weekday))].sort() : [1, 2, 3, 4, 5];
  const dayMinutes = Math.min(8 * 60, hours.length ? Math.max(...workdays.map((day) => hours.filter((row) => row.weekday === day).reduce((sum, row) => sum + row.endMinute - row.startMinute, 0))) : 8 * 60);
  const catalog = await publishedCatalog(ctx as QueryCtx, company._id);
  const target = (line: "residential" | "commercial", visitsPerWeek: number | undefined, fallback: string): Target[] => {
    if (!visitsPerWeek) return [];
    const spec = catalog.find((row) => row.service.templateId !== undefined && lineOf(row.service.templateId) === line && row.version.spec.pricing.method !== "custom_quote")?.version.spec ?? templateById(fallback)!.spec;
    const job = typicalJob(spec);
    const time = job ? quote(spec, job.input).time : null;
    return [{ label: line === "residential" ? "Home" : "Commercial", visitsPerWeek, elapsedMinutes: time?.elapsedMinutes || 120, crew: time?.crewSize || 1 }];
  };
  const plan = staffingPlan({ now, startDay, timezone: company.timezone, cleaners, visits, targets: [...target("residential", workload.residentialVisitsPerWeek, "res-standard"), ...target("commercial", workload.commercialVisitsPerWeek, "com-office")], workdays, dayMinutes, travelBufferMinutes: dispatchSettings(company).travelBufferMinutes });
  return { startDay, plan };
}

export async function savePlan(ctx: MutationCtx, company: Doc<"companies">, member: Doc<"members">, workload: Decisions["workload"], now: number) {
  const { startDay, plan } = await planNow(ctx, company, workload, now);
  const existing = await ctx.db.query("staffingPlans").withIndex("by_company_day", (q) => q.eq("companyId", company._id).eq("startDay", startDay)).first();
  const id = existing ? (await ctx.db.patch(existing._id, { plan, basis: plan.basis, updatedAt: now }), existing._id) : await ctx.db.insert("staffingPlans", { companyId: company._id, startDay, plan, basis: plan.basis, madeBy: member._id, createdAt: now, updatedAt: now });
  return { id, plan, made: !existing };
}

export async function publishPlan(env: Env): Promise<Outcome> {
  if (!env.f.included.dispatch) return notOnPlan("Dispatch isn't on your plan.");
  const { id, plan, made } = await savePlan(env.ctx, env.company, env.ctx.member, env.d.workload, env.now);
  const hours = (minutes: number) => `${Math.round(minutes / 6) / 10} hours`;
  const base = { ref: { table: "staffingPlans", id }, links: link, how: made ? ("created" as const) : ("changed" as const) };
  const facts = [
    { label: "Cleaner-hours needed", value: plan.basis === "empty" ? "Not known yet" : hours(plan.weeklyNeedMinutes) },
    { label: "Cleaner-hours you have", value: plan.weeklyHaveMinutes === null ? "Shown once you add your cleaners' hours" : hours(plan.weeklyHaveMinutes) },
    { label: "Visits without a cleaner", value: String(plan.days.reduce((sum, day) => sum + day.uncovered.length, 0)) },
  ];
  if (plan.basis === "empty" && !plan.cleaners) return { state: "needs_you", words: "Tell us how many visits a week you want to staff for, or add your cleaners and visits, and the plan is worked out.", ...base, facts, blocker: { words: "Nothing is on record to plan from yet.", who: "owner", action: { label: "Set your weekly target", href: link[0].href } } };
  return { state: "done", words: plan.next.words, ...base, facts, undo: made ? [{ how: "made", table: "staffingPlans", id }] : env.item.undo, log: { what: made ? "created" : "changed", words: "The seven-day staffing plan was worked out." } };
}
