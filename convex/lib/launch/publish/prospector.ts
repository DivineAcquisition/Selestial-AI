/**
 * Research into nearby businesses, by itself: no service, campaign or mailbox is needed for it, and it writes to nobody.
 * What counts is businesses that passed the fit check, from their own records. A short list is reported as short.
 */
import { settingsOf, draftRow } from "../../prospector/settings";
import { SEGMENTS } from "../../prospector/spec";
import { businessSettingsOf, coverageConfig, hasCoverageConfig } from "../../prospector/area";
import { callList } from "../../prospector/touches";
import { enqueueRun } from "../../prospector/runs";
import { byMember, recordEvent } from "../../events";
import { keptPrivate, needsYou, notOnPlan, type Env, type Outcome } from "./env";

export const RESEARCH_TARGET = { low: 10, high: 20 } as const;
const links = [{ label: "Open the call list", href: "/app/agents/prospector/calls" }];

/** Commercial places a cleaning company can usually serve, when nothing published says more. */
const FIRST_TARGETS = ["property_management", "office", "retail", "medical"];

export async function publishResearch(env: Env): Promise<Outcome> {
  const { ctx, company, now, d } = env;
  if (!env.f.included.prospector) return notOnPlan("Prospector isn't on your plan.");
  if (!d.lines.includes("commercial")) return keptPrivate("You said you don't clean businesses, so there's nobody to look for.");
  if (!hasCoverageConfig(coverageConfig(businessSettingsOf(company)))) return needsYou("Set the ZIP codes or the distance you serve. Prospector only looks inside it.", "Set your service area", "/app/settings/business");
  let settings = await settingsOf(ctx, ctx.companyId);
  const made = !settings;
  if (!settings) {
    const row = await draftRow(ctx, company, now);
    const targets = row.targets.length ? row.targets : FIRST_TARGETS.filter((key) => (SEGMENTS as readonly string[]).includes(key));
    const id = await ctx.db.insert("prospectorSettings", { ...row, targets });
    settings = (await ctx.db.get(id))!;
  }
  if (settings.status !== "active" && !settings.researchApproved) {
    await ctx.db.patch(settings._id, { researchApproved: { at: now, by: ctx.member._id }, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.research_approved", actor: byMember(ctx), subject: { table: "prospectorSettings", id: settings._id } });
  }
  if (company.pausedAgents.includes("prospector")) return { state: "held", words: "Prospector is paused, so research waits.", links, blocker: { words: "Prospector is paused.", who: "owner", action: { label: "Resume Prospector", href: "/app/agents/prospector" } } };
  // One batch for a launch. "Try again" starts another only once the last one is over, for example after widening the area.
  const lastId = env.item.ref?.table === "prospectorRuns" ? ctx.db.normalizeId("prospectorRuns", env.item.ref.id) : null;
  const last = lastId ? await ctx.db.get(lastId) : null;
  const over = last !== null && ["done", "skipped", "failed", "cancelled"].includes(last.status);
  const { runId, created } = last && !(over && env.retrying) ? { runId: last._id, created: false } : await enqueueRun(ctx, { companyId: ctx.companyId, kind: "research_batch", key: `launch:${ctx.companyId}${last ? `:${now}` : ""}`, startedBy: { kind: "member", memberId: ctx.member._id }, limit: RESEARCH_TARGET.high });
  const run = (await ctx.db.get(runId))!;
  const orgs = [];
  for (const stage of ["suitable", "researched", "ready"] as const) orgs.push(...(await ctx.db.query("prospectorOrganizations").withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", stage)).take(100)));
  const list = await callList(ctx, company, (await settingsOf(ctx, ctx.companyId))!, now);
  const callable = list.today.length + list.more.length;
  const base = { ref: { table: "prospectorRuns", id: runId }, links, how: made ? ("created" as const) : ("reused" as const), facts: [{ label: "Good fits found", value: `${orgs.length} (the aim is ${RESEARCH_TARGET.low} to ${RESEARCH_TARGET.high})` }, { label: "Ready to call", value: String(callable) }, { label: "Contacted", value: "Nobody" }] };
  if (orgs.length >= RESEARCH_TARGET.low) return { state: "done", words: `${orgs.length} businesses fit, each with why and what to say. Whether they want a cleaner is for the call to find out.`, ...base, log: { what: "verified", words: `Prospector has ${orgs.length} nearby businesses that fit.` } };
  if (run.status === "blocked") return { state: "waiting", words: run.blockedReason ?? "Research is waiting.", ...base, blocker: { words: run.blockedReason ?? "Research is waiting.", who: /address/i.test(run.blockedReason ?? "") ? "owner" : "selestial", action: /address/i.test(run.blockedReason ?? "") ? { label: "Add your address", href: "/app/settings/business" } : { label: "Upload a list", href: "/app/agents/prospector" } } };
  if (["done", "skipped", "failed", "cancelled"].includes(run.status)) return needsYou(orgs.length ? `Only ${orgs.length} fit this time: ${run.counts.found} found, ${run.counts.setAside} set aside. Widen your area or your targets for more.` : (run.result ?? "No businesses fit this time."), "Widen the search", "/app/agents/prospector/strategy", base);
  return { state: "working", words: created ? "Looking for businesses near you." : `Looking. ${orgs.length} fit so far.`, ...base, watch: { kind: "research", id: runId, until: now + 24 * 60 * 60_000 }, againMs: 2 * 60_000, ...(created ? { log: { what: "created" as const, words: "Prospector started looking for nearby businesses. Nobody is contacted." } } : {}) };
}
