/**
 * What the hiring run on the sandbox needs and can't do as a person (tests/backend/hiring.mjs): let its made-up people in,
 * give their made-up company the settings an Owner has once email is set up, read the mail and texts addressed to them, put
 * many earlier applications on file at once, count what came of it, and take all of it away again.
 *
 * Internal only (the deployment's own key), and each asks first: it is "Not found." on production, the demo and any backend
 * that isn't the sandbox, and refused while anything could reach a real service or a real person. It touches only companies
 * made in the name of one of these made-up people.
 */
import { v } from "convex/values";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { DEFAULT_FREQUENCY, writeProfile } from "./lib/compliance/profile";
import { tokenFor } from "./lib/dispatch/links";
import { userError } from "./lib/errors";
import { firewallInstalled, internalEnvironment } from "./lib/presenter/identity";
import { liveAiSwitch } from "./lib/presenter/sandboxAi";
import { sandboxAllowedHosts } from "./lib/presenter/sandboxIntegrations";
import { autoHiringAvailable } from "./lib/recruiter/match/policy";
import { matchingAvailable, screenByRules } from "./lib/recruiter/match/store";
import { syncSearch } from "./lib/recruiter/match/search";
import { answersValidator } from "./lib/recruiter/schema";
import schema from "./schema";

type Env = Record<string, string | undefined>;
/** Every made-up person's address ends like this. `.invalid` is reserved, so none can ever exist. */
const NOBODY = "@hiring-load.invalid";
const SUBJECT = "hiring-load:";

/** Why the run may not go ahead here now. Empty on a sandbox nothing can leave. */
export function hiringLoadRefusals(env: Env = process.env): string[] {
  const out: string[] = [];
  if (!firewallInstalled()) out.push("The outbound firewall did not load in this runtime.");
  if (sandboxAllowedHosts(env).length) out.push("SANDBOX_ALLOWED_HOSTS lists a host, so a request could reach a real service.");
  if (liveAiSwitch(env)) out.push("SANDBOX_LIVE_AI is on, so an agent could make a paid model call.");
  if ((env.TEST_RECIPIENTS ?? "").trim()) out.push("TEST_RECIPIENTS lists an address, so a message could be delivered.");
  if (env.EMAIL_PROVIDER?.trim().toLowerCase() !== "mock") out.push("EMAIL_PROVIDER is not mock.");
  if (env.MESSAGING_PROVIDER?.trim().toLowerCase() !== "mock") out.push("MESSAGING_PROVIDER is not mock.");
  return out;
}

/** The deployment, when this is the sandbox. Everywhere else these functions don't exist. */
function sandbox(): string {
  const here = internalEnvironment();
  if (here.kind !== "sandbox") throw userError("Not found.", "not_found");
  return here.deployment;
}

function requireSandbox(): void {
  sandbox();
  const refusals = hiringLoadRefusals();
  if (refusals.length) throw userError(`The hiring run did not go ahead: ${refusals.join(" ")}`);
}

async function madeUp(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"companies">> {
  const company = await ctx.db.get(companyId);
  if (!company || !company.createdBy?.startsWith(SUBJECT)) throw userError("Not found.", "not_found");
  return company;
}

export const target = internalQuery({
  args: {},
  handler: async () => ({ deployment: sandbox(), refusals: hiringLoadRefusals(), screening: matchingAvailable(), autoHiring: autoHiringAvailable() }),
});

/** Lets a made-up person in, as a Founder's invitation would. Nobody can sign in as them: their address can't exist. */
export const admit = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    requireSandbox();
    if (!args.email.endsWith(NOBODY)) throw userError("Only the run's own made-up people.");
    const there = await ctx.db.query("internalAccess").withIndex("by_email", (q) => q.eq("email", args.email)).unique();
    const now = Date.now();
    if (!there) await ctx.db.insert("internalAccess", { email: args.email, role: "developer", status: "active", invitedBy: "hiring load run", invitedAt: now, updatedAt: now });
    return null;
  },
});

/** What an Owner has once their plan, business email and application page are set up. */
export const equip = internalMutation({
  args: { companyId: v.id("companies"), handle: v.string(), manager: v.object({ subject: v.string(), issuer: v.string(), email: v.string(), name: v.string() }) },
  handler: async (ctx, args) => {
    requireSandbox();
    const company = await madeUp(ctx, args.companyId);
    if (!args.manager.subject.startsWith(SUBJECT) || !args.manager.email.endsWith(NOBODY)) throw userError("Only the run's own made-up people.");
    const now = Date.now();
    // Any hour of the day, so a run at night still sends.
    await ctx.db.patch(company._id, { plan: "recruiter", recruiter: { ...(company.recruiter ?? {}), sendDays: [], sendFromMinute: 0, sendUntilMinute: 1440 } });
    await writeProfile(ctx, company._id, { messaging: { senderName: company.name, smsNumber: "+15125550100", emailFromAddress: `hiring${NOBODY}`, registration: { status: "approved", updatedAt: now, updatedBy: "staff" }, quietHours: null, frequency: DEFAULT_FREQUENCY } });
    const settings = await ctx.db.query("bookingSettings").withIndex("by_company", (q) => q.eq("companyId", company._id)).first();
    const page = { handle: args.handle, profile: { displayName: company.name, brandColor: "#1f5fbf", accentColor: "#1f5fbf" } };
    if (settings) await ctx.db.patch(settings._id, page);
    else await ctx.db.insert("bookingSettings", { companyId: company._id, ...page, scheduling: { mode: "capacity", noticeHours: 24, horizonDays: 45, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 }, paymentPolicies: [], agreements: [], revision: 1, updatedAt: now });
    await ctx.db.insert("members", { companyId: company._id, userId: args.manager.subject, userIssuer: args.manager.issuer, email: args.manager.email, name: args.manager.name, role: "manager", status: "active", createdAt: now });
    return null;
  },
});

/** Opens the public application page's form, as Selestial's own site does for a visitor. The site's secret stays here. */
export const begin = internalMutation({
  args: { companyId: v.id("companies"), handle: v.string(), slug: v.string(), name: v.string(), email: v.string(), visitor: v.string() },
  handler: async (ctx, args): Promise<{ token: string; applicationId: Id<"applications"> }> => {
    requireSandbox();
    await madeUp(ctx, args.companyId);
    if (!args.email.endsWith(NOBODY)) throw userError("Only the run's own made-up people.");
    const secret = process.env.PUBLIC_FORM_SECRET?.trim();
    if (!secret) throw userError("PUBLIC_FORM_SECRET is not set.");
    const started = (await ctx.runMutation(api.applyPublic.start, { secret, handle: args.handle, slug: args.slug, name: args.name, email: args.email, website: "", visitorKey: args.visitor })) as { token?: string; refused?: string; checkEmail?: string };
    if (!started.token) throw userError(started.refused ?? started.checkEmail ?? "The page didn't start.");
    const person = (await ctx.db.query("applicants").withIndex("by_company_email", (q) => q.eq("companyId", args.companyId).eq("email", args.email)).order("desc").first())!;
    const application = (await ctx.db.query("applications").withIndex("by_company_applicant", (q) => q.eq("companyId", args.companyId).eq("applicantId", person._id)).order("desc").first())!;
    return { token: started.token, applicationId: application._id };
  },
});

/** The link in the last email of this kind that was sent to a made-up applicant, or null when none has gone. */
export const mail = internalQuery({
  args: { companyId: v.id("companies"), applicationId: v.id("applications"), purpose: v.union(v.literal("hiring-offer"), v.literal("clarify")) },
  handler: async (ctx, args) => {
    requireSandbox();
    await madeUp(ctx, args.companyId);
    const links = await ctx.db.query("applicantLinks").withIndex("by_company_application", (q) => q.eq("companyId", args.companyId).eq("applicationId", args.applicationId)).order("desc").take(20);
    const link = links.find((row) => row.purpose === args.purpose);
    if (!link) return null;
    const messages = await ctx.db.query("messages").withIndex("by_company_application", (q) => q.eq("companyId", args.companyId).eq("applicationId", args.applicationId)).order("desc").take(20);
    const sent = messages.find((row) => row.applicantLinkId === link._id);
    return sent && sent.status !== "queued" && sent.status !== "not_sent" && sent.status !== "failed" ? { token: await tokenFor(link), status: sent.status } : null;
  },
});

/** The code in the last text to a made-up phone. Texts are never kept with their code: this reads it from the send itself. */
export const textedCode = internalQuery({
  args: { companyId: v.id("companies"), phone: v.string() },
  handler: async (ctx, args) => {
    requireSandbox();
    await madeUp(ctx, args.companyId);
    if (!/^\+1512555\d{4}$/.test(args.phone)) throw userError("Only the run's own made-up phones.");
    const texts = (await ctx.db.query("messages").withIndex("by_company_to", (q) => q.eq("companyId", args.companyId).eq("to", args.phone)).order("desc").take(20)).filter((row) => row.purpose === "verification_code");
    if (!texts.length) return null;
    const jobs = await ctx.db.system.query("_scheduled_functions").order("desc").take(2_000);
    for (const text of texts) {
      const job = jobs.find((row) => (row.args[0] as { messageId?: string } | undefined)?.messageId === text._id);
      const code = (job?.args[0] as { code?: string } | undefined)?.code;
      if (code) return { code, status: text.status };
    }
    return null;
  },
});

/** Applications that were already on file, with the shapes the form writes, screened by the real rules. A batch at a time. */
export const earlier = internalMutation({
  args: { companyId: v.id("companies"), needId: v.id("hiringNeeds"), from: v.number(), people: v.array(v.object({ name: v.string(), answers: answersValidator })) },
  handler: async (ctx, args): Promise<Id<"applications">[]> => {
    requireSandbox();
    await madeUp(ctx, args.companyId);
    const need = await ctx.db.get(args.needId);
    if (!need || need.companyId !== args.companyId) throw userError("Not found.", "not_found");
    const rubric = (await ctx.db.query("screeningRubrics").withIndex("by_company_need", (q) => q.eq("companyId", args.companyId).eq("needId", args.needId)).first())?.publishedVersion;
    const form = need.formId ? await ctx.db.get(need.formId) : null;
    const ids: Id<"applications">[] = [];
    for (const [index, person] of args.people.slice(0, 50).entries()) {
      const at = Date.now() - 86_400_000 * 20 + (args.from + index) * 60_000;
      const email = `earlier${args.from + index}${NOBODY}`;
      const applicantId = await ctx.db.insert("applicants", { companyId: args.companyId, name: person.name, email, createdAt: at });
      const applicationId = await ctx.db.insert("applications", { companyId: args.companyId, applicantId, needId: args.needId, source: "website", appliedAt: at, stage: "screening", contact: { status: "direct", address: email, evidence: [] }, facts: [], followUpsSent: 0, formStartedAt: at, submittedAt: at, nextAction: { what: "Decide the next step", by: "owner", dueAt: Date.now() + 86_400_000 }, createdAt: at });
      await ctx.db.insert("formSessions", { companyId: args.companyId, applicationId, answers: person.answers, ...(form?.publishedVersion !== undefined ? { form: { formId: form._id, version: form.publishedVersion } } : {}), ...(rubric !== undefined ? { rubric } : {}), startedAt: at, savedAt: at, submittedAt: at });
      await screenByRules(ctx, applicationId, { trigger: "submitted", actor: { kind: "system" } });
      // Sending one in for real ends the same way: without it they are in nobody's list, and a fast list proves nothing.
      await syncSearch(ctx, applicationId);
      ids.push(applicationId);
    }
    return ids;
  },
});

const COUNTED = ["hiringOffers", "hiringRoutes", "onboardingHandoffs", "agreements", "agreementSigningLinks", "cleaners", "applications", "applicationSearch", "matchEvaluations", "tasks"] as const;
/** One page of one kind of record, only the parts the run checks. No names, answers or words. */
export const facts = internalQuery({
  args: { companyId: v.id("companies"), table: v.union(...COUNTED.map((name) => v.literal(name))), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    requireSandbox();
    await madeUp(ctx, args.companyId);
    const page = await ctx.db.query(args.table as "hiringOffers").filter((q) => q.eq(q.field("companyId"), args.companyId)).paginate({ numItems: 200, cursor: args.cursor });
    const KEEP = ["_id", "status", "state", "code", "stage", "workflow", "applicationId", "needId", "agreementId", "signerEmail", "policy", "standing", "cleanerId", "title", "attempt"];
    const rows = (page.page as unknown as Record<string, unknown>[]).map((row) => ({
      ...Object.fromEntries(KEEP.filter((key) => row[key] !== undefined).map((key) => [key, row[key]])),
      ...(row.signature ? { signedAt: (row.signature as { at: number }).at, standing: (row.signature as { standing?: unknown }).standing } : {}),
      ...(args.table === "agreements" ? { signers: (row.parties as { role: string; email?: string }[]).map((party) => ({ role: party.role, email: party.email })) } : {}),
    }));
    return { rows, cursor: page.continueCursor, done: page.isDone };
  },
});

type Loose = { query(table: string): { withIndex(name: string, range: (q: { eq(field: string, value: unknown): unknown }) => unknown): { take(count: number): Promise<{ _id: string }[]> } }; delete(id: string): Promise<void> };
const INDEXED = Object.entries(schema.tables as unknown as Record<string, { " indexes"(): { indexDescriptor: string; fields: string[] }[] }>).flatMap(([table, definition]) => {
  const index = definition[" indexes"]().find((row) => row.fields[0] === "companyId");
  return index ? [{ table, index: index.indexDescriptor }] : [];
});
/** Takes a made-up company away, a batch at a time: every record that names it, then itself. Call it until it answers done. */
export const tidy = internalMutation({
  args: { companyId: v.id("companies"), from: v.number() },
  handler: async (ctx, args): Promise<{ from: number; removed: number; done: boolean }> => {
    sandbox();
    if (!(await ctx.db.get(args.companyId))) return { from: 0, removed: 0, done: true };
    await madeUp(ctx, args.companyId);
    const db = ctx.db as unknown as Loose;
    let removed = 0;
    for (let at = args.from; at < INDEXED.length; at += 1) {
      const rows = await db.query(INDEXED[at].table).withIndex(INDEXED[at].index, (q) => q.eq("companyId", args.companyId)).take(400 - removed);
      for (const row of rows) await db.delete(row._id);
      removed += rows.length;
      if (removed >= 400) return { from: at, removed, done: false };
    }
    // Only a whole pass that found nothing ends it: work that was under way may have written more.
    if (args.from > 0 || removed > 0) return { from: 0, removed, done: false };
    await ctx.db.delete(args.companyId);
    return { from: 0, removed, done: true };
  },
});

/** Takes the run's made-up people off the sandbox's access list. */
export const tidyPeople = internalMutation({
  args: {},
  handler: async (ctx) => {
    sandbox();
    const rows = (await ctx.db.query("internalAccess").collect()).filter((row) => row.email.endsWith(NOBODY));
    for (const row of rows) await ctx.db.delete(row._id);
    return rows.length;
  },
});

/** The made-up companies still there, so a run that stopped half way can be taken away too. */
export const left = internalQuery({
  args: {},
  handler: async (ctx) => {
    sandbox();
    return (await ctx.db.query("companies").order("desc").take(200)).filter((row) => row.createdBy?.startsWith(SUBJECT)).map((row) => row._id);
  },
});
