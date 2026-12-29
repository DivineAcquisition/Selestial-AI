/**
 * A short check of the company's notices on an isolated backend, with people it makes up and removes again
 * (docs/notifications/02-rollout.md):
 *
 *   npx convex run noticesSmoke:run                       on a sandbox nothing can leave
 *   npx vitest run convex/noticesSmoke.test.ts            the same check on this machine
 *
 * It is "Not found." anywhere that isn't the sandbox. On a sandbox it still refuses while anything could get out: an allowed
 * host, a listed recipient, or requests passed on to another backend (MOVED_TO). It says how many are listed, never what.
 * It sends nothing: the point is to see the messages planned, refused by the backend's own guard, and a person asked.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { environment, movedTo } from "./lib/environment";
import { userError } from "./lib/errors";
import { cancelVisit } from "./lib/jobs/visits";
import { publicIdentity } from "./lib/messaging/identity";
import { RULE_KEYS, RULES } from "./lib/notices/catalog";
import { remindClient } from "./lib/notices/dayOf";
import { tellCancelled } from "./lib/notices/visitChange";
import { compose, problemsIn, SAMPLE_VARS } from "./lib/notices/words";
import { internalEnvironment } from "./lib/presenter/identity";
import { sandboxAllowedHosts } from "./lib/presenter/sandboxIntegrations";

const HOUR = 60 * 60_000;
const NAME = "Notices smoke test (made up)";
/** What the check can write. Its own company's rows only, removed at the end and looked for once more. */
const TOUCHED = ["noticeObligations", "noticeSettings", "noticeTemplates", "sendIntents", "messages", "tasks", "retentionLinks", "contactPermissions", "assignments", "jobs", "properties", "customers", "cleaners", "branches", "complianceProfiles", "events", "members"] as const;

/** Why this backend may not run it. Empty on a sandbox nothing can leave, and on a machine running the tests. */
export function smokeRefusals(env: Record<string, string | undefined> = process.env): string[] {
  const out: string[] = [];
  const hosts = sandboxAllowedHosts(env).length;
  const recipients = (env.TEST_RECIPIENTS ?? "").split(",").filter((item) => item.trim()).length;
  if (hosts) out.push(`SANDBOX_ALLOWED_HOSTS lists ${hosts}, so a request could reach a real service.`);
  if (recipients) out.push(`TEST_RECIPIENTS lists ${recipients}, so a message could be delivered.`);
  if (movedTo(env)) out.push("MOVED_TO is set, so this backend passes requests on to another one. It isn't isolated.");
  return out;
}

function here(): string {
  const kind = internalEnvironment();
  if (kind.kind === "sandbox") return kind.deployment;
  // A test run has no deployment at all.
  if (kind.kind === "off" && environment() === "unknown") return "this machine";
  throw userError("Not found.", "not_found");
}

export const preflight = internalQuery({ args: {}, handler: async () => ({ backend: here(), refusals: smokeRefusals() }) });

const makeUp = async (ctx: MutationCtx) => {
  const now = Date.now();
  const companyId = await ctx.db.insert("companies", { name: NAME, timezone: "America/Chicago", pausedAgents: [], createdBy: "notices-smoke", createdAt: now, excludeFromCounts: true });
  const memberId = await ctx.db.insert("members", { companyId, name: "Robin Smoke", email: "robin@example.com", role: "owner", status: "active", createdAt: now } as never);
  await ctx.db.insert("complianceProfiles", { companyId, identity: {}, messaging: { senderName: "Smoke Test Cleaning", smsNumber: "+15125550100", registration: { status: "approved", updatedAt: now, updatedBy: "staff" }, quietHours: { start: "21:00", end: "08:00", appliesToOperational: false }, frequency: { marketingPerWeek: 2, recruitingPerWeek: 7 } }, updatedAt: now });
  await ctx.db.insert("noticeSettings", { companyId, state: "preview", rules: { reminder_day_before: { enabled: true } }, revision: 1, updatedAt: now, updatedBy: memberId as Id<"members"> });
  const customerId = await ctx.db.insert("customers", { companyId, name: "Maya Example", kind: "home", status: "active", email: "maya@example.com", createdAt: now });
  await ctx.db.insert("contactPermissions", { companyId, recipient: { kind: "customer", id: customerId }, channel: "email", category: "operational", status: "granted", source: "web_form", evidence: "Made up for a check.", recordedBy: { kind: "member", memberId: memberId as Id<"members"> }, at: now } as never);
  const propertyId = await ctx.db.insert("properties", { companyId, customerId, kind: "home", status: "active", address: { line1: "1 Example St", city: "Austin", region: "TX", postalCode: "78701" }, createdAt: now });
  const startsAt = now + 24 * HOUR;
  const jobId = await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "Standard clean", scope: "Made up for a check.", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, arrivalWindowMinutes: 60, status: "scheduled", createdAt: now - HOUR });
  return { companyId, memberId: memberId as Id<"members">, jobId };
};

/** One transaction for what a day would do: a preview looked at twice, then a cancellation told once and asked for again. */
export const act = internalMutation({
  args: {},
  handler: async (ctx) => {
    here();
    if (smokeRefusals().length) throw userError("This backend isn't isolated, so nothing was made.");
    const made = await makeUp(ctx);
    const company = (await ctx.db.get(made.companyId))!;
    const member = (await ctx.db.get(made.memberId))!;
    const actor = { kind: "member", memberId: member._id } as const;
    const job = (await ctx.db.get(made.jobId))!;
    for (let i = 0; i < 2; i += 1) await remindClient(ctx, company, job, Date.now() + 60_000);
    const previewed = await ctx.db.query("noticeObligations").withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id)).collect();
    await cancelVisit({ ...ctx, companyId: company._id }, job, "Made up for a check.", actor);
    const cancelled = (await ctx.db.get(job._id))!;
    for (let i = 0; i < 2; i += 1) await tellCancelled(ctx, company, cancelled, { actor, member, choice: "notify" });
    const planned = await ctx.db.query("messages").withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id)).collect();
    return { ...made, released: process.env.VISIT_NOTICES?.trim().toLowerCase() === "on", previewed: previewed.map((row) => row.state), planned: planned.filter((row) => row.obligationId).map((row) => row._id), name: (await publicIdentity(ctx, company)).name };
  },
});

export const outcome = internalQuery({
  args: { companyId: v.id("companies"), jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("noticeObligations").withIndex("by_company_job", (q) => q.eq("companyId", args.companyId).eq("jobId", args.jobId)).collect();
    const messages = await ctx.db.query("messages").withIndex("by_company_job", (q) => q.eq("companyId", args.companyId).eq("jobId", args.jobId)).collect();
    const tasks = await ctx.db.query("tasks").withIndex("by_company_about", (q) => q.eq("companyId", args.companyId).eq("about.id", args.jobId)).collect();
    return { visit: (await ctx.db.get(args.jobId))?.status ?? null, cancelled: rows.filter((row) => row.rule === "visit_cancelled").map((row) => row.state), messages: messages.filter((row) => row.obligationId).map((row) => row.status), asked: tasks.filter((task) => /^Tell /.test(task.title) && task.status !== "done").length };
  },
});

/** Removes everything the check made, a table at a time, and says what is left. */
export const clear = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    here();
    const company = await ctx.db.get(args.companyId);
    if (!company || company.createdBy !== "notices-smoke" || company.name !== NAME) throw userError("That isn't a company this check made.");
    let left = 0;
    for (const table of TOUCHED) {
      // Its own rows, found by the company first in every one of these tables' indexes or, failing that, by filter: there are a few dozen at most.
      const rows = await ctx.db.query(table).filter((q) => q.eq(q.field("companyId"), args.companyId)).take(200);
      for (const row of rows) await ctx.db.delete(row._id);
      left += (await ctx.db.query(table).filter((q) => q.eq(q.field("companyId"), args.companyId)).take(1)).length;
    }
    await ctx.db.delete(args.companyId);
    return { left };
  },
});

type Check = { name: string; ok: boolean; detail?: string };

export const run = internalAction({
  args: {},
  handler: async (ctx): Promise<{ backend: string; ok: boolean; refusals: string[]; checks: Check[] }> => {
    const { backend, refusals } = await ctx.runQuery(internal.noticesSmoke.preflight, {});
    if (refusals.length) return { backend, ok: false, refusals, checks: [] };
    const checks: Check[] = [];
    const check = (name: string, ok: boolean, detail?: unknown) => void checks.push({ name, ok, ...(ok ? {} : { detail: JSON.stringify(detail ?? null).slice(0, 300) }) });

    const broken = RULE_KEYS.flatMap((key) => {
      const { words, channels } = RULES[key];
      if (!words) return [];
      const problems = problemsIn(key, words).map((problem) => `${key}.${problem.part}: ${problem.words}`);
      if (!problems.length) for (const channel of channels) compose(words, channel, { ...SAMPLE_VARS, company: "Smoke Test Cleaning" });
      return problems;
    });
    check("every standard wording can be sent as it is", broken.length === 0, broken);

    const made = await ctx.runMutation(internal.noticesSmoke.act, {});
    try {
      check("the customer sees the company's own name", made.name === NAME.replace(/\s+/g, " "), made.name);
      check("a preview plans nothing, and looking twice records it once", made.released ? made.previewed.length === 1 && made.previewed[0] === "preview" : made.previewed.length === 0, made.previewed);
      check("a cancellation is never planned twice, however often it is asked for", made.planned.length <= 1, made.planned);
      // Where email is connected here, the sender itself, now rather than when the queue comes round. The backend's own guard refuses the address.
      for (const messageId of made.planned) await ctx.runAction(internal.messaging.deliver, { messageId });
      const after = await ctx.runQuery(internal.noticesSmoke.outcome, { companyId: made.companyId, jobId: made.jobId });
      check("the visit is cancelled whatever became of the message", after.visit === "cancelled", after);
      check("nothing was handed to a provider", !after.messages.some((state) => state === "sent" || state === "delivered" || state === "unconfirmed"), after.messages);
      check("a person is asked, once, to tell them", after.asked === 1 && after.cancelled.length === 1, after);
    } finally {
      const { left } = await ctx.runMutation(internal.noticesSmoke.clear, { companyId: made.companyId });
      check("everything it made is gone", left === 0, left);
    }
    return { backend, ok: checks.every((row) => row.ok), refusals, checks };
  },
});
