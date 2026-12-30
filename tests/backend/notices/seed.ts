/**
 * Copied into convex/ as `noticesStress.ts` on the backend being tested only (container.ts, which also points its imports
 * there), never deployed with the product. What the product has no screen for: a plan without a purchase, a texting number
 * without a registration, many made-up visits at once, and reading the run's own rows back to check them. Every function
 * works on one company this run made, and refuses production.
 */
import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";

import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "../../../convex/_generated/server";
import { applyPermission } from "../../../convex/permissions";
import { companyIndex } from "../../../convex/companyDeletion";
import { DELETION_PLAN } from "../../../convex/lib/trust/companyDeletion";
import { issueLink, tokenFor } from "../../../convex/lib/dispatch/links";
import { commitMove, planMove } from "../../../convex/lib/dispatch/reschedule";
import { deploymentName, environment } from "../../../convex/lib/environment";
import { userError } from "../../../convex/lib/errors";
import { byMember } from "../../../convex/lib/events";
import { cancelVisit } from "../../../convex/lib/jobs/visits";
import { approveDraft, markTold } from "../../../convex/lib/notices/engine";
import { tellCancelled, tellMoved } from "../../../convex/lib/notices/visitChange";
import { liveAiSwitch } from "../../../convex/lib/presenter/sandboxAi";
import { sandboxAllowedHosts } from "../../../convex/lib/presenter/sandboxIntegrations";
import { linkToken } from "../../../convex/lib/sales/links";
import { AGENTS } from "../../../convex/lib/statuses";
import { publishPage } from "../../../convex/lib/texting/pages";

/** Whoever this run signs in as. Nobody else's company is ever read or written. */
const MADE_BY = /^nstress-/;
function throwaway() {
  if (environment() === "production") throw new Error("Synthetic data is never written to production.");
  if (!/^http:\/\/127\.0\.0\.1:|^terrific-avocet-835$/.test(deploymentName() ?? "")) throw new Error("Only a backend on this machine, or the sandbox.");
}
async function mine(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"companies">> {
  throwaway();
  const company = await ctx.db.get(companyId);
  if (!company || !MADE_BY.test(company.createdBy ?? "")) throw new Error("That company isn't one this run made.");
  return company;
}

export const prepare = internalMutation({
  args: { companyId: v.id("companies"), smsNumber: v.string(), senderName: v.string(), timezone: v.string() },
  handler: async (ctx, args) => {
    const company = await mine(ctx, args.companyId);
    const now = Date.now();
    await ctx.db.patch(company._id, { plan: "expand", timezone: args.timezone });
    const messaging = { senderName: args.senderName, emailFromAddress: "messages@mail.selestial.test", smsNumber: args.smsNumber, registration: { status: "approved" as const, updatedAt: now, updatedBy: "staff" as const }, quietHours: { start: "21:00", end: "08:00", appliesToOperational: false }, frequency: { marketingPerWeek: 2, recruitingPerWeek: 7 } };
    const profile = await ctx.db.query("complianceProfiles").withIndex("by_company", (q) => q.eq("companyId", company._id)).first();
    if (profile) await ctx.db.patch(profile._id, { messaging, updatedAt: now });
    else await ctx.db.insert("complianceProfiles", { companyId: company._id, identity: {}, messaging, updatedAt: now });
    for (const row of await ctx.db.query("companySetups").withIndex("by_company", (q) => q.eq("companyId", company._id)).collect()) await ctx.db.delete(row._id);
    // Every agent switched off, as an Owner does it. On the sandbox a model can answer and costs money: Dispatch looked into this
    // run's cancelled visits by itself once, and only that day's spent budget turned it down. The work here is never an agent's.
    for (const agent of AGENTS) {
      const settings = await ctx.db.query("agentRuntimeSettings").withIndex("by_company_agent", (q) => q.eq("companyId", company._id).eq("agent", agent)).first();
      const off = { enabled: false, switchedOff: true, updatedAt: now };
      if (settings) await ctx.db.patch(settings._id, off);
      else await ctx.db.insert("agentRuntimeSettings", { companyId: company._id, agent, ...off });
    }
    return null;
  },
});

// ── Everybody at the one balance ────────────────────────────────────────────
//
// Every message a company sends is written against its one balance. Most that meet there are sorted out by the database itself, so
// here the same row is written again and again while the messages go: a few seconds on, a few off. Some messages have to be
// tried again, and none may stop part way. A company without a balance has nothing to meet at, and would prove nothing.

export const balance = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    await mine(ctx, args.companyId);
    return (await ctx.db.query("billingAccounts").withIndex("by_company_env", (q) => q.eq("companyId", args.companyId)).first())?.messaging?.remaining ?? null;
  },
});
export const touchBalance = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    await mine(ctx, args.companyId);
    const row = await ctx.db.query("billingAccounts").withIndex("by_company_env", (q) => q.eq("companyId", args.companyId)).first();
    if (!row) throw new Error("This company has no balance to crowd.");
    // A millisecond later each time: writing what is already there changes nothing, and nobody meets it.
    await ctx.db.patch(row._id, { syncedAt: row.syncedAt + 1 });
    return null;
  },
});
export const crowdBalance = internalAction({
  args: { companyId: v.id("companies"), forMs: v.number() },
  handler: async (ctx, args) => {
    throwaway();
    const touch = makeFunctionReference<"mutation">("noticesStress:touchBalance") as never;
    const began = Date.now();
    let written = 0;
    while (Date.now() - began < Math.min(args.forMs, 90_000)) {
      if ((Date.now() - began) % 7_000 < 3_000) written += (await Promise.allSettled([1, 2, 3].map(() => ctx.runMutation(touch, { companyId: args.companyId } as never)))).filter((one) => one.status === "fulfilled").length;
      else await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return written;
  },
});

// ── Where nobody may sign in ───────────────────────────────────────────────────────────
//
// The sandbox admits only the people on its own list, and a made-up person isn't put on it. There, a company is made here
// and the office's buttons are pressed from behind: each of these does what the button's own function does after it has
// checked who is asking (convex/jobs.ts cancel and reschedule, convex/notices.ts approve and markContacted), by the same code.

export const found = internalMutation({
  args: { subject: v.string(), name: v.string(), timezone: v.string() },
  handler: async (ctx, args) => {
    throwaway();
    if (!MADE_BY.test(args.subject)) throw new Error("Only this run's own people.");
    const now = Date.now();
    const companyId = await ctx.db.insert("companies", { name: args.name, timezone: args.timezone, pausedAgents: [], createdBy: args.subject, createdAt: now, excludeFromCounts: true });
    await ctx.db.insert("members", { companyId, name: "Robin Owner", email: `${args.subject}@example.com`, role: "owner", status: "active", createdAt: now } as never);
    return companyId;
  },
});
export const join = internalMutation({
  args: { companyId: v.id("companies"), name: v.string(), email: v.string(), role: v.union(v.literal("manager"), v.literal("office")) },
  handler: async (ctx, args) => {
    await mine(ctx, args.companyId);
    await ctx.db.insert("members", { companyId: args.companyId, name: args.name, email: args.email, role: args.role, status: "active", createdAt: Date.now() } as never);
    return null;
  },
});
const somebody = async (ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, role: "owner" | "manager") => {
  const company = await mine(ctx, companyId);
  const member = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).collect()).find((row) => row.role === role)!;
  return { company, member, companyId };
};
const visitOf = async (ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, jobId: Id<"jobs">) => {
  const job = await ctx.db.get(jobId);
  if (!job || job.companyId !== companyId) throw new Error("Another company's visit.");
  return job;
};
export const officeLook = internalQuery({
  args: { companyId: v.id("companies"), jobId: v.id("jobs"), startsAt: v.number(), endsAt: v.number() },
  handler: async (ctx, args) => {
    const company = await mine(ctx, args.companyId);
    return { version: (await planMove(ctx, company, await visitOf(ctx, args.companyId, args.jobId), { startsAt: args.startsAt, endsAt: args.endsAt })).plan.version };
  },
});
export const officeMove = internalMutation({
  args: { companyId: v.id("companies"), role: v.union(v.literal("owner"), v.literal("manager")), jobId: v.id("jobs"), startsAt: v.number(), endsAt: v.number(), version: v.string() },
  handler: async (ctx, args) => {
    const who = await somebody(ctx, args.companyId, args.role);
    const job = await visitOf(ctx, args.companyId, args.jobId);
    await commitMove({ ...ctx, ...who } as never, who.company, job, { startsAt: args.startsAt, endsAt: args.endsAt }, args.version, byMember(who));
    await tellMoved(ctx, who.company, (await ctx.db.get(job._id))!, job.startsAt, { actor: byMember(who), member: who.member, choice: "notify" });
    return null;
  },
});
export const officeCancel = internalMutation({
  args: { companyId: v.id("companies"), role: v.union(v.literal("owner"), v.literal("manager")), jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const who = await somebody(ctx, args.companyId, args.role);
    const job = await visitOf(ctx, args.companyId, args.jobId);
    await cancelVisit({ ...ctx, companyId: args.companyId } as never, job, "Client asked", byMember(who));
    await tellCancelled(ctx, who.company, (await ctx.db.get(job._id))!, { actor: byMember(who), member: who.member, choice: "notify" });
    return null;
  },
});
export const officeDecide = internalMutation({
  args: { companyId: v.id("companies"), role: v.union(v.literal("owner"), v.literal("manager")), obligationId: v.id("noticeObligations"), seen: v.optional(v.number()), told: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const who = await somebody(ctx, args.companyId, args.role);
    const row = await ctx.db.get(args.obligationId);
    if (!row || row.companyId !== args.companyId) throw new Error("Another company's notice.");
    if (args.told !== undefined) return void (await markTold(ctx, row, who.member, args.told));
    const result = await approveDraft(ctx, row, who.member, args.seen!);
    if (!result.ok) throw userError(result.why, "conflict");
  },
});
export const officeLevel = internalMutation({
  args: { companyId: v.id("companies"), action: v.string(), level: v.union(v.literal("off"), v.literal("propose"), v.literal("execute_and_report"), v.literal("execute")) },
  handler: async (ctx, args) => {
    const who = await somebody(ctx, args.companyId, "owner");
    await applyPermission({ ...ctx, ...who } as never, { action: args.action, level: args.level });
    return null;
  },
});

export const choose = internalMutation({
  args: { companyId: v.id("companies"), state: v.union(v.literal("off"), v.literal("preview"), v.literal("on")), rules: v.any() },
  handler: async (ctx, args) => {
    await mine(ctx, args.companyId);
    const member = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", args.companyId)).first())!;
    const now = await ctx.db.query("noticeSettings").withIndex("by_company", (q) => q.eq("companyId", args.companyId)).first();
    if (now) await ctx.db.patch(now._id, { state: args.state, rules: args.rules, revision: now.revision + 1 });
    else await ctx.db.insert("noticeSettings", { companyId: args.companyId, state: args.state, rules: args.rules, revision: 1, updatedAt: Date.now(), updatedBy: member._id });
    return null;
  },
});

/** Clients who agreed, each with a visit a cleaner has accepted and that cleaner's private link. */
export const visits = internalMutation({
  args: {
    companyId: v.id("companies"),
    place: v.object({ region: v.string(), postal: v.string() }),
    rows: v.array(v.object({ n: v.number(), name: v.string(), phone: v.union(v.string(), v.null()), email: v.union(v.string(), v.null()), crewPhone: v.string(), startsAt: v.number(), /** When it was booked. Somebody who books today isn't reminded of it an hour later. */ bookedAt: v.optional(v.number()) })),
  },
  handler: async (ctx, args) => {
    const { _id: companyId } = await mine(ctx, args.companyId);
    const member = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!;
    const by = { kind: "member", memberId: member._id } as const;
    const now = Date.now();
    const branches = await ctx.db.query("branches").withIndex("by_company", (q) => q.eq("companyId", companyId)).collect();
    const out: { jobId: Id<"jobs">; assignmentId: Id<"assignments">; customerId: Id<"customers">; token: string }[] = [];
    for (const row of args.rows) {
      const branchId = branches[row.n % Math.max(1, branches.length)]?._id;
      const customerId = await ctx.db.insert("customers", { companyId, name: row.name, kind: "home", status: "active", ...(branchId ? { branchId } : {}), ...(row.phone ? { phone: row.phone } : {}), ...(row.email ? { email: row.email } : {}), createdAt: now } as never) as Id<"customers">;
      for (const channel of ["sms", "email"] as const) if (channel === "sms" ? row.phone : row.email) await ctx.db.insert("contactPermissions", { companyId, recipient: { kind: "customer", id: customerId }, channel, category: "operational", status: "granted", source: "web_form", evidence: "Agreed on the booking form.", recordedBy: by, at: now } as never);
      const propertyId = await ctx.db.insert("properties", { companyId, customerId, kind: "home", status: "active", ...(branchId ? { branchId } : {}), address: { line1: `${100 + row.n} Juniper Ave`, city: "Fernhollow", region: args.place.region, postalCode: args.place.postal }, accessInstructions: `Gate code ${7000 + row.n}`, createdAt: now } as never) as Id<"properties">;
      const cleanerId = await ctx.db.insert("cleaners", { companyId, name: `Alex ${row.n}`, engagement: "contractor", status: "ready", phone: row.crewPhone, skills: [], serviceAreas: [args.place.postal], createdAt: now } as never) as Id<"cleaners">;
      await ctx.db.insert("contactPermissions", { companyId, recipient: { kind: "cleaner", id: cleanerId }, channel: "sms", category: "operational", status: "granted", source: "onboarding", evidence: "Signed onboarding form.", recordedBy: by, at: now } as never);
      const jobId = await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "Standard clean", scope: "As booked", requiredSkills: [], startsAt: row.startsAt, endsAt: row.startsAt + 2 * 3_600_000, arrivalWindowMinutes: 30, priceCents: 18_000, status: "scheduled", createdAt: row.bookedAt ?? now });
      const assignmentId = await ctx.db.insert("assignments", { companyId, jobId, cleanerId, status: "accepted", scope: "As booked", payCents: 9100, offeredAt: now, respondBy: now, respondedAt: now, role: "lead", jobStartsAt: row.startsAt });
      const link = await issueLink(ctx, { assignment: (await ctx.db.get(assignmentId))!, purpose: "job", expiresAt: row.startsAt + 48 * 3_600_000, actor: by });
      out.push({ jobId, assignmentId, customerId, token: (link && (await tokenFor(link))) ?? "" });
    }
    return out;
  },
});
export const branches = internalMutation({
  args: { companyId: v.id("companies"), names: v.array(v.string()) },
  handler: async (ctx, args) => {
    await mine(ctx, args.companyId);
    const member = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", args.companyId)).first())!;
    for (const [i, name] of args.names.entries()) await ctx.db.insert("branches", { companyId: args.companyId, name, nameKey: name.toLowerCase(), main: i === 0, status: "active", createdBy: member._id, createdAt: Date.now(), updatedAt: Date.now() });
    return null;
  },
});

/** The sign-up wording a company publishes while its number is being registered: without it no form offers texts. */
export const textingWords = internalMutation({
  args: { companyId: v.id("companies"), name: v.string() },
  handler: async (ctx, args) => {
    await mine(ctx, args.companyId);
    const member = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", args.companyId)).first())!;
    await publishPage(ctx, { companyId: args.companyId, kind: "signup", body: `Text me about my bookings from ${args.name} at the number I provided. Message frequency varies. Msg & data rates may apply. Reply HELP for help, STOP to opt out.`, by: member._id });
    return null;
  },
});

/** "Pay after the visit" on a form's draft, and the address before the end, as the booking tests' own companies have it. */
export const payAfter = internalMutation({
  args: { companyId: v.id("companies"), experienceId: v.id("bookingExperiences"), policyId: v.string() },
  handler: async (ctx, args) => {
    await mine(ctx, args.companyId);
    const row = (await ctx.db.get(args.experienceId))!;
    if (row.companyId !== args.companyId) throw new Error("Another company's form.");
    await ctx.db.patch(row._id, { draft: { ...row.draft, behavior: { ...row.draft.behavior, paymentPolicyId: args.policyId, detailsTiming: "before_payment" } } });
    return null;
  },
});

/** The company's own rows of one table, a page at a time. */
export const rows = internalQuery({
  args: { companyId: v.id("companies"), table: v.string(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    await mine(ctx, args.companyId);
    const index = companyIndex(args.table);
    if (!index) throw new Error(`${args.table} can't be read by company.`);
    const out = await ctx.db.query(args.table as "tasks").withIndex(index as "by_company_key", (q) => q.eq("companyId", args.companyId)).paginate({ cursor: args.cursor, numItems: 400 });
    return { rows: out.page, cursor: out.isDone ? null : out.continueCursor };
  },
});

/**
 * What the backend's scheduler still has to do: the ones made since `since`, and what became of the ones already known. A long
 * run makes a hundred thousand of them, so nobody reads them all each time.
 */
export const pending = internalQuery({
  args: { since: v.number(), known: v.array(v.id("_scheduled_functions")) },
  handler: async (ctx, args) => {
    throwaway();
    const made = await ctx.db.system.query("_scheduled_functions").withIndex("by_creation_time", (q) => q.gt("_creationTime", args.since)).take(3000);
    const rows = [...made, ...(await Promise.all(args.known.map((id) => ctx.db.system.get(id)))).filter((row) => row !== null)];
    return {
      now: Date.now(),
      since: made.at(-1)?._creationTime ?? args.since,
      more: made.length === 3000,
      open: rows.flatMap((row) => (row.state.kind === "inProgress" || row.state.kind === "pending" ? [{ id: row._id, at: row.state.kind === "inProgress" ? 0 : row.scheduledTime }] : [])),
      failed: rows.flatMap((row) => (row.state.kind === "failed" ? [`${row.name}: ${row.state.error.slice(0, 160)}`] : [])),
    };
  },
});

/** Everything one company of this run made. Answers with the tables that still had some, to be asked again. */
export const clear = internalMutation({
  args: { companyId: v.id("companies"), tables: v.array(v.string()) },
  handler: async (ctx, args) => {
    await mine(ctx, args.companyId);
    let gone = 0;
    const again: string[] = [];
    for (const table of args.tables) {
      const index = companyIndex(table);
      if (!index) continue;
      if (gone >= 1500) {
        again.push(table);
        continue;
      }
      const found = await ctx.db.query(table as "tasks").withIndex(index as "by_company_key", (q) => q.eq("companyId", args.companyId)).take(300);
      for (const row of found) await ctx.db.delete(row._id);
      gone += found.length;
      if (found.length) again.push(table);
    }
    return { gone, again };
  },
});
export const clearCompany = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await mine(ctx, args.companyId);
    await ctx.db.delete(company._id);
    return null;
  },
});
/** The texts that came in from this run's own people, which are kept by their event and not by company. */
export const clearReceipts = internalMutation({
  args: {},
  handler: async (ctx) => {
    throwaway();
    const rows = await ctx.db.query("providerReceipts").withIndex("by_provider_event", (q) => q.eq("provider", "telnyx").gte("eventId", "nstress-").lt("eventId", "nstress.")).take(500);
    for (const row of rows) await ctx.db.delete(row._id);
    return rows.length;
  },
});
/** Every table with rows of one company, by its own schema. */
export const tables = internalQuery({ args: {}, handler: async () => DELETION_PLAN.map((plan) => plan.table).filter((table) => companyIndex(table) !== null) });
/** Companies a run left behind: made by it, and by nobody else. */
export const leftBehind = internalQuery({
  args: {},
  handler: async (ctx) => {
    throwaway();
    const out: { id: Id<"companies">; name: string }[] = [];
    for await (const row of ctx.db.query("companies").order("desc")) {
      if (MADE_BY.test(row.createdBy ?? "")) out.push({ id: row._id, name: row.name });
      if (out.length >= 100) break;
    }
    return out;
  },
});

/** The private page a client's message opens. Its address is made as the message goes, and here none may go. */
export const carePage = internalQuery({
  args: { companyId: v.id("companies"), jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    await mine(ctx, args.companyId);
    const message = (await ctx.db.query("messages").withIndex("by_company_job", (q) => q.eq("companyId", args.companyId).eq("jobId", args.jobId)).collect()).find((row) => row.careLinkId);
    const link = message?.careLinkId ? await ctx.db.get(message.careLinkId) : null;
    return link ? await linkToken("care", link.publicId) : null;
  },
});

/**
 * What this backend would let out, as counts. Stripe's address may be open on the sandbox for the owner's own payment pilot:
 * nothing this run makes has a payment account, so it can't be reached from here. Anything else stops the run.
 */
export const openings = internalQuery({
  args: {},
  handler: async () => {
    throwaway();
    const hosts = sandboxAllowedHosts();
    return { hosts: hosts.length, others: hosts.filter((host) => host !== "api.stripe.com").length, recipients: (process.env.TEST_RECIPIENTS ?? "").split(",").filter((one) => one.trim()).length, liveAi: liveAiSwitch() };
  },
});

/** When the product's own round last looked at messages whose answer was lost (convex/operations.ts). */
export const lastRound = internalQuery({
  args: {},
  handler: async (ctx) => (throwaway(), (await ctx.db.query("monitorChecks").withIndex("by_check", (q) => q.eq("check", "uncertain_messages")).first())?.lastFinishedAt ?? 0),
});
export const clock = internalQuery({ args: {}, handler: async () => Date.now() });
