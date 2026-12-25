/**
 * The sandbox's sample business (docs/environments/07-sample-business.md). The loader (scripts/sandbox-data) works
 * through the product's ordinary functions, signed in as the Owner. These few add what it can't do that way:
 *
 *  - `target` says, from this backend's own settings, whether sample data may be written here at all;
 *  - `lease` lets one run write at a time;
 *  - `visit` books a visit once per sample key, through the same createVisit the booking form uses, and can record
 *    one that already happened, as the presenter's dataset does: the app has no way to book the past with a crew;
 *  - `clientMessage` hands a sample message to Care's own intake, with no provider involved and no provider receipt;
 *  - `applicantForm` submits a sample applicant's form without a link ever leaving the step;
 *  - `note` and `ledger` keep, in the append-only event log, which sample key became which record.
 *
 * Every function repeats the check. It is "Not found." on production, the demo and any backend that is not the
 * sandbox, and refused when anything could reach a real service: a listed host, live AI or a test recipient.
 */
import { v } from "convex/values";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { ownerMutation, ownerQuery } from "./lib/builders";
import { receive } from "./lib/clientCare/intake";
import { tokenFor } from "./lib/dispatch/links";
import { normalAddress } from "./lib/compliance/recipients";
import { payFor } from "./lib/dispatch/pay";
import { crewPayOf } from "./lib/dispatch/policy";
import { coverJob } from "./lib/dispatch/workflow";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { createVisit, createVisitArgs } from "./lib/jobs/visits";
import { owned } from "./lib/access";
import { firewallInstalled, internalEnvironment } from "./lib/presenter/identity";
import { issueApplicantLink, revokeApplicantLink } from "./lib/recruiter/links";
import { answersValidator } from "./lib/recruiter/schema";
import { liveAiSwitch } from "./lib/presenter/sandboxAi";
import { sandboxAllowedHosts } from "./lib/presenter/sandboxIntegrations";

const RECORDED = "sandbox_sample.recorded";
const LEASE_MS = 90_000;
const MAX_LEDGER = 4000;
const DAY = 86_400_000;
/** A sample key: the batch's namespace, then the row or the scenario it stands for. */
const KEY = /^sb[a-z0-9]{8}-[A-Za-z0-9:_-]{1,80}$/;

/** Why sample data may not be written here now. Empty on a sandbox nothing can leave. */
export function sampleRefusals(company: Pick<Doc<"companies">, "closingAt" | "deletedAt" | "excludeFromCounts">, env: Record<string, string | undefined> = process.env): string[] {
  const out: string[] = [];
  if (!firewallInstalled()) out.push("The outbound firewall did not load in this runtime.");
  if (sandboxAllowedHosts(env).length) out.push("SANDBOX_ALLOWED_HOSTS lists a host, so a request could reach a real service.");
  if (liveAiSwitch(env)) out.push("Live AI is on, so an agent could make a paid model call.");
  if ((env.TEST_RECIPIENTS ?? "").trim()) out.push("TEST_RECIPIENTS lists an address, so a message could be delivered.");
  if (company.closingAt || company.deletedAt) out.push("The company is closing or closed.");
  if (company.excludeFromCounts) out.push("The company is a presenter's or a tutorial's, not a sandbox test company.");
  return out;
}

type Ctx = (QueryCtx | MutationCtx) & { company: Doc<"companies">; companyId: Id<"companies"> };

/** The deployment, when this is the sandbox. Everywhere else these functions don't exist. */
function sandbox(): string {
  const here = internalEnvironment();
  if (here.kind !== "sandbox") throw userError("Not found.", "not_found");
  return here.deployment;
}

function requireTarget(ctx: Ctx): void {
  sandbox();
  const refusals = sampleRefusals(ctx.company);
  if (refusals.length) throw userError(`Sample data was not written: ${refusals.join(" ")}`);
}

function checkedKey(key: string): string {
  if (!KEY.test(key)) throw userError("That is not a sample key.");
  return key;
}

type Entry = { key: string; outcome: string; table: string | null; id: string | null; why: string | null; at: number };

/** The latest entry of every sample key. Read in the same transaction as a write, so two runs can't both add a key. */
async function entries(ctx: Ctx): Promise<Map<string, Entry>> {
  const rows = await ctx.db
    .query("events")
    .withIndex("by_company_subject_at", (q) => q.eq("companyId", ctx.companyId).eq("subjectId", ctx.companyId))
    .take(MAX_LEDGER + 1);
  if (rows.length > MAX_LEDGER) throw userError("This company's record of samples is full.");
  const out = new Map<string, Entry>();
  for (const row of rows) {
    if (row.type !== RECORDED) continue;
    const data = (row.data ?? {}) as Record<string, unknown>;
    const words = (value: unknown) => (typeof value === "string" && value ? value : null);
    const key = words(data.key);
    if (key) out.set(key, { key, outcome: words(data.outcome) ?? "created", table: words(data.table), id: words(data.id), why: words(data.why), at: row.at });
  }
  return out;
}

async function record(ctx: MutationCtx & Ctx & { member: Doc<"members"> }, entry: { key: string; outcome: string; table?: string; id?: string; why?: string }) {
  await recordEvent(ctx, {
    companyId: ctx.companyId,
    type: RECORDED,
    actor: byMember(ctx),
    subject: { table: "companies", id: ctx.companyId },
    data: { key: entry.key, outcome: entry.outcome, ...(entry.table ? { table: entry.table } : {}), ...(entry.id ? { id: entry.id } : {}), ...(entry.why ? { why: entry.why.slice(0, 300) } : {}) },
  });
}

/** Whether sample data may be written to this company, decided here and not by the caller. */
export const target = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const deployment = sandbox();
    return { deployment, companyId: ctx.companyId, company: ctx.company.name, timezone: ctx.company.timezone, owner: ctx.member._id, refusals: sampleRefusals(ctx.company) };
  },
});

/** One run writes at a time. `holder` is a number the run picked for itself; a lease nobody renews lapses in 90 seconds. */
export const lease = ownerMutation({
  args: { holder: v.number(), release: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    requireTarget(ctx);
    const key = `sandbox-sample:${ctx.companyId}`;
    const now = Date.now();
    const row = await ctx.db
      .query("rateLimits")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();
    const mine = row?.count === args.holder;
    if (row && !mine && now - row.windowStart < LEASE_MS) return { held: false as const };
    if (args.release) {
      if (row && mine) await ctx.db.delete(row._id);
      return { held: true as const };
    }
    if (row) await ctx.db.patch(row._id, { count: args.holder, windowStart: now });
    else await ctx.db.insert("rateLimits", { key, count: args.holder, windowStart: now });
    return { held: true as const };
  },
});

export const ledger = ownerQuery({
  args: {},
  handler: async (ctx) => {
    sandbox();
    return [...(await entries(ctx)).values()];
  },
});

/** Keeps what became of sample rows. An entry that says what the last one said adds nothing. */
export const note = ownerMutation({
  args: { entries: v.array(v.object({ key: v.string(), outcome: v.union(v.literal("created"), v.literal("reused"), v.literal("held"), v.literal("ineligible"), v.literal("failed"), v.literal("unsupported")), table: v.optional(v.string()), id: v.optional(v.string()), why: v.optional(v.string()) })) },
  handler: async (ctx, args) => {
    requireTarget(ctx);
    if (args.entries.length > 100) throw userError("Record at most 100 entries at a time.");
    const known = await entries(ctx);
    let added = 0;
    for (const entry of args.entries) {
      const last = known.get(checkedKey(entry.key));
      if (last && last.outcome === entry.outcome && last.id === (entry.id ?? null) && last.why === (entry.why?.slice(0, 300) ?? null)) continue;
      await record(ctx, entry);
      added += 1;
    }
    return { added };
  },
});

/**
 * Books one sample visit, once per key. With `done`, the visit already happened: it is recorded with the cleaner who
 * worked it and its completion, and is refused if that cleaner was on another visit then. It sends nothing.
 */
export const visit = ownerMutation({
  fullPlan: true,
  args: { key: v.string(), visit: v.object(createVisitArgs), done: v.optional(v.object({ cleanerIds: v.array(v.id("cleaners")), reviewed: v.boolean() })) },
  handler: async (ctx, args) => {
    requireTarget(ctx);
    const key = checkedKey(args.key);
    const before = (await entries(ctx)).get(key);
    if (before?.id) return { jobId: before.id as Id<"jobs">, created: false };
    const now = Date.now();
    const { startsAt, endsAt } = args.visit;
    if (args.done ? endsAt > now : startsAt <= now) throw userError(args.done ? "A visit that is done must have ended." : "A sample visit is booked ahead. Say who worked it to record a past one.");
    const crew = [];
    for (const cleanerId of new Set(args.done?.cleanerIds ?? [])) {
      const cleaner = await owned(ctx, cleanerId);
      if (cleaner.status !== "ready") throw userError(`${cleaner.name} is not ready to work.`);
      crew.push(cleaner);
    }
    if (args.done) {
      if (!crew.length || crew.length > 6) throw userError("Say who worked the visit, up to six cleaners.");
      const near = await ctx.db
        .query("jobs")
        .withIndex("by_company_start", (q) => q.eq("companyId", ctx.companyId).gt("startsAt", startsAt - DAY).lt("startsAt", endsAt))
        .collect();
      for (const job of near) {
        if (job.endsAt <= startsAt || job.status === "cancelled") continue;
        const others = await ctx.db
          .query("assignments")
          .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
          .collect();
        const busy = crew.find((cleaner) => others.some((row) => row.cleanerId === cleaner._id && row.status === "accepted"));
        if (busy) throw userError(`${busy.name} was on another visit then.`);
      }
    }
    const jobId = await createVisit(ctx, byMember(ctx), args.visit);
    if (args.done) {
      const job = (await ctx.db.get(jobId))!;
      if (crew.length !== (job.requiredCrew ?? 1)) throw userError(`This visit needs ${job.requiredCrew ?? 1} on the crew.`);
      const offeredAt = startsAt - 5 * DAY;
      const reportedAt = endsAt - 5 * 60_000;
      for (const [index, cleaner] of crew.entries()) {
        const role = index === 0 ? ("lead" as const) : ("support" as const);
        const pay = payFor(cleaner, job, { rule: crewPayOf(ctx.company), role });
        if (!pay.ok) throw userError(`${cleaner.name} ${pay.reason}.`);
        // The office recorded this answer; no link or text was ever sent, so it never counts as the cleaner's own.
        await ctx.db.insert("assignments", { companyId: ctx.companyId, jobId, cleanerId: cleaner._id, status: "accepted", scope: job.scope, payCents: pay.payCents, offeredAt, respondBy: offeredAt + DAY, respondedAt: offeredAt + 2 * 3_600_000, answeredVia: "office", offerKind: "initial", role, jobStartsAt: startsAt, checkIn: { at: startsAt + 4 * 60_000 }, completion: { submittedAt: reportedAt, incomplete: false } });
      }
      await ctx.db.patch(jobId, { status: "completed", completionReportedAt: reportedAt, ...(args.done.reviewed ? { completionReview: { decision: "closed" as const, by: ctx.member._id, at: Math.min(now, endsAt + 3_600_000) } } : {}) });
      // Dispatch settles it as it would after a real completion, so no "nobody accepted" task stays behind.
      await coverJob(ctx, jobId);
    }
    await record(ctx, { key, outcome: "created", table: "jobs", id: jobId });
    return { jobId, created: true };
  },
});

/** A sample message from a customer, read by Care as an email from their address would be. Once per key. */
export const clientMessage = ownerMutation({
  fullPlan: true,
  args: { key: v.string(), customerId: v.id("customers"), text: v.string() },
  handler: async (ctx, args) => {
    requireTarget(ctx);
    const key = checkedKey(args.key);
    const customer = await owned(ctx, args.customerId);
    const from = customer.email ? normalAddress("email", customer.email) : null;
    // A real address is refused even here: samples use names the internet can never resolve.
    if (!from || !from.endsWith(".invalid")) throw userError("Sample messages come only from a sample customer's .invalid address.");
    const text = args.text.trim();
    if (!text || text.length > 1000) throw userError("Write the message, up to 1,000 characters.");
    const received = await receive(ctx, { companyId: ctx.companyId, channel: "email", from, text, receivedAt: Date.now(), providerKey: `sample:${key}` });
    if (received.taken && !received.repeated) await record(ctx, { key, outcome: "created", table: "careMessages", id: received.messageId });
    return received;
  },
});

/**
 * A sample person applies through the application form, as someone does on the company's careers page. The link the
 * form needs is made and withdrawn inside this one step: nobody is sent it, and no page ever opens with it. The
 * applicant has agreed to nothing, so nothing here records a permission to write to them. Once per key.
 */
export const applicantForm = ownerMutation({
  args: { key: v.string(), needId: v.id("hiringNeeds"), name: v.string(), email: v.string(), answers: answersValidator },
  handler: async (ctx, args): Promise<{ applicationId: Id<"applications">; created: boolean }> => {
    requireTarget(ctx);
    const key = checkedKey(args.key);
    const before = (await entries(ctx)).get(key);
    if (before?.id) return { applicationId: before.id as Id<"applications">, created: false };
    const need = await owned(ctx, args.needId);
    if (need.status !== "open") throw userError("This role is not open.");
    const address = normalAddress("email", args.email);
    if (!address || !address.endsWith(".invalid")) throw userError("Sample forms are only for a sample applicant's .invalid address.");
    const name = args.name.trim().slice(0, 80);
    if (!name) throw userError("Give the applicant's name.");
    const now = Date.now();
    const where = "the application form, as the applicant wrote it";
    const applicantId = await ctx.db.insert("applicants", { companyId: ctx.companyId, name, email: address, createdAt: now });
    const applicationId = await ctx.db.insert("applications", {
      companyId: ctx.companyId,
      applicantId,
      needId: need._id,
      roleSeen: need.title,
      source: "website",
      appliedAt: now,
      stage: "application_started",
      contact: { status: "direct", address, evidence: [{ address, kind: "direct", where }] },
      facts: [{ field: "name", value: name, from: "form", where }],
      nextAction: { what: "Finish and submit the application form", by: "applicant", dueAt: now + DAY },
      followUpsSent: 0,
      formStartedAt: now,
      createdAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "application.received", actor: byMember(ctx), subject: { table: "applications", id: applicationId }, data: { source: "website", contact: "direct", matchedRole: true, sample: true } });
    const link = await issueApplicantLink(ctx, { application: (await ctx.db.get(applicationId))!, purpose: "apply", expiresAt: now + 60_000, actor: byMember(ctx) });
    const token = link && (await tokenFor(link));
    if (!link || !token) throw userError("Applicant links are not set up on this backend.");
    await ctx.runMutation(api.applicantPages.submit, { token, answers: args.answers, attested: true });
    await revokeApplicantLink(ctx, (await ctx.db.get(link._id))!, "A sample form, submitted by the sandbox loader. Nobody was sent this link.", byMember(ctx));
    await record(ctx, { key, outcome: "created", table: "applications", id: applicationId, why: "Applied through the application form. No link was sent." });
    return { applicationId, created: true };
  },
});
