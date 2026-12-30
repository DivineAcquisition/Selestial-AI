/** Shared by the Convex tests. Kept outside convex/ so it is never bundled into a deployment. */
import { onTestFinished, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../convex/lib/growth/policy";
import { convexTest } from "convex-test";
import type { FunctionReference } from "convex/server";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";
import { SELESTIAL_POSTAL_ADDRESS } from "../convex/lib/email/platformIdentity";
import { SEED } from "../convex/lib/trust/seed";
import { currentVersion } from "../convex/lib/trust/documents";

const modules = import.meta.glob(["../convex/**/*.ts", "!../convex/**/*.test.ts"]);

/** `limits`: refuse a call that reads or writes more than Convex allows in one (4,096 lookups and the rest). */
export function start(limits = false) {
  return limits ? convexTest({ schema, modules, transactionLimits: true }) : convexTest(schema, modules);
}
/** The same, held to what the real backend lets one step read, write and schedule: a step that asks for more fails whole. */
export function startWithLimits() {
  return start(true);
}
export type T = ReturnType<typeof start>;

/**
 * Lets background work a test scheduled (runAfter(0) and the like) finish while the test's fakes are still in
 * place. Call it in afterEach before vi.unstubAllGlobals(): otherwise a job that starts after the fake is
 * removed would reach for the real provider (tests/networkGuard.ts refuses it and fails the test).
 */
export async function drainScheduled(t: T) {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await t.finishInProgressScheduledFunctions();
}

/**
 * Finishes every upload check still running, as the scheduler would a moment after the upload. A file is held
 * while it is checked (convex/lib/files/intake.ts), so a test that reads or serves a file it just uploaded calls
 * this first, the way a person sees the file once its check finishes.
 */
export async function finishFileChecks(t: T) {
  const waiting = await t.run((ctx) =>
    ctx.db
      .query("fileChecks")
      .filter((q) => q.eq(q.field("status"), "checking"))
      .collect(),
  );
  for (const row of waiting) await t.action(internal.fileChecks.inspect, { checkId: row._id });
}

/**
 * Runs, as the scheduler would, only the later steps a sweep scheduled for itself (keyed by function name, like
 * "servicePlans:bookAll"), until none are left. Anything else it scheduled is left alone.
 */
export async function runSteps(t: T, steps: Record<string, FunctionReference<"mutation", "internal">>) {
  for (let round = 0; round < 1000; round += 1) {
    const pending = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.name in steps && row.state.kind === "pending"));
    if (!pending.length) return round;
    for (const job of pending) {
      await t.run((ctx) => ctx.scheduler.cancel(job._id));
      await t.mutation(steps[job.name], job.args[0] as never);
    }
  }
  throw new Error("The sweep kept scheduling more steps.");
}

/** Companies with nothing in them, created before the test's own, so sweeps have to page past them. */
export async function placeholderCompanies(t: T, count: number) {
  await t.run(async (ctx) => {
    for (let i = 0; i < count; i += 1) await ctx.db.insert("companies", { name: `Company ${i}`, timezone: "America/Chicago", pausedAgents: [], createdBy: `user-${i}`, createdAt: 0 } as never);
  });
}

/**
 * A signed-in person, as the session token describes them. The token's `fva` claim says how many minutes
 * ago the first and second factors were confirmed; by default this person confirmed both a minute ago, as
 * staff must (convex/lib/support/access.ts requireStaffSecondFactor). Pass `fva: [1, -1]` for someone with
 * no second factor, or omit it with `fva: undefined` for a token that doesn't say.
 */
export function person(subject: string, extra: Record<string, string | boolean | number[] | undefined> = {}) {
  const email = `${subject}@example.com`;
  return {
    subject,
    email,
    emailVerified: true,
    name: subject,
    issuer: "https://clerk.selestial.test",
    tokenIdentifier: `https://clerk.selestial.test|${subject}`,
    fva: [1, 1],
    ...extra,
  };
}

/** The words a refused call carries. A message meant for a person travels as ConvexError data. */
export async function refusal(run: Promise<unknown>): Promise<string> {
  try {
    await run;
  } catch (error) {
    const data = (error as { data?: { message?: unknown } }).data;
    if (data && typeof data.message === "string") return data.message;
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected a refusal");
}

/** The Terms in force: every new company is created with the Owner's agreement to them (convex/companies.ts create). */
export const TERMS = currentVersion("terms").id;

export async function company(t: T, subject: string, name: string) {
  const as = t.withIdentity(person(subject));
  const companyId = await as.mutation(api.companies.create, { name, timezone: "America/Chicago", acceptTerms: TERMS });
  return { as, companyId };
}

/**
 * A company made before the guided cleaner onboarding: it keeps the earlier starting template (identity
 * documents, office-recorded training), which is what every company that already had cleaners still uses.
 */
export async function legacyCompany(t: T, subject: string, name: string) {
  const made = await company(t, subject, name);
  await t.run(async (ctx) => {
    const row = (await ctx.db.get(made.companyId))!;
    await ctx.db.patch(made.companyId, { cleaners: { ...(row.cleaners ?? {}), startingTemplate: "v1" } });
  });
  return made;
}

/**
 * A messaging setup that can text: a sender name, a texting number and an approved registration. In the
 * product only Selestial staff can mark a registration approved, so tests write it directly. Each
 * company gets its own number, since inbound texts find the company by it.
 */
export async function readyMessaging(t: T, companyId: Id<"companies">, senderName = "Test Cleaning") {
  return t.run(async (ctx) => {
    const count = (await ctx.db.query("complianceProfiles").collect()).length;
    const smsNumber = `+1512555${String(1000 + count).padStart(4, "0")}`;
    const now = Date.now();
    await ctx.db.insert("complianceProfiles", {
      companyId,
      identity: {},
      messaging: {
        senderName,
        smsNumber,
        registration: { status: "approved", updatedAt: now, updatedBy: "staff" },
        quietHours: { start: "21:00", end: "08:00", appliesToOperational: false },
        frequency: { marketingPerWeek: 2, recruitingPerWeek: 7 },
      },
      updatedAt: now,
    });
    return smsNumber;
  });
}

/** A cleaner's permission for work texts, as their onboarding form would give it. */
export async function workTextsAllowed(as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">, cleanerId: Id<"cleaners">) {
  await as.mutation(api.consent.record, {
    companyId,
    recipient: { kind: "cleaner", id: cleanerId },
    channel: "sms",
    category: "operational",
    status: "granted",
    source: "onboarding",
    evidence: "Signed onboarding form.",
  });
}

/** A company with no address of its own to email from, as one made before Selestial gave each its own at sign-up. */
export async function withoutEmailAddress(t: T, companyId: Id<"companies">) {
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("emailSenders").withIndex("by_company", (q) => q.eq("companyId", companyId)).collect()) await ctx.db.patch(row._id, { status: "retired" });
  });
}

/** A link secret for tests. It is not a real one: nothing outside the test run is signed with it. */
export const TEST_LINK_SECRET = "test-only-secret-for-action-links-0123456789";

/** Runs `work` with a link secret set, and puts the setting back as it was. Inviting needs one. */
export async function withLinkSecret<R>(work: () => Promise<R>): Promise<R> {
  const before = process.env.ACTION_LINK_SECRET;
  if (!before) process.env.ACTION_LINK_SECRET = TEST_LINK_SECRET;
  try {
    return await work();
  } finally {
    if (!before) delete process.env.ACTION_LINK_SECRET;
  }
}

/** Adds a person to a company the way the product does: the Owner invites, the person joins. */
export async function addMember(t: T, owner: ReturnType<T["withIdentity"]>, companyId: Id<"companies">, subject: string, role: "manager" | "office") {
  await withLinkSecret(() => owner.mutation(api.invitations.create, { companyId, email: `${subject}@example.com`, name: subject, role }));
  const as = t.withIdentity(person(subject));
  await as.mutation(api.members.join, { companyId });
  return as;
}

// Tuesday March 2, 2027, 10:00 to 12:00 in Chicago (UTC-6 on that date).
export const TUESDAY = 2;
export const JOB_START = Date.UTC(2027, 2, 2, 16, 0);
export const JOB_END = Date.UTC(2027, 2, 2, 18, 0);
/** "Now" in the tests: the day before, at noon UTC. */
export const NOW = Date.UTC(2027, 2, 1, 12, 0);
export const HOUR = 60 * 60 * 1000;

/** A customer with a property, a ready cleaner who works Tuesdays 8:00 to 17:00, and a scheduled job. */
export async function seedVisit(as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">) {
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home" });
  const propertyId = await as.mutation(api.properties.create, {
    companyId,
    customerId,
    kind: "home",
    address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" },
  });
  const cleanerId = await readyCleaner(as, companyId, "Rosa");
  const jobId = await as.mutation(api.jobs.create, {
    companyId,
    customerId,
    propertyId,
    serviceType: "standard",
    scope: "3 bed, 2 bath standard clean",
    startsAt: JOB_START,
    endsAt: JOB_END,
  });
  return { customerId, propertyId, cleanerId, jobId };
}

export async function readyCleaner(as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">, name: string, skills: string[] = []) {
  const cleanerId = await as.mutation(api.cleaners.create, { companyId, name, engagement: "contractor", skills });
  await as.mutation(api.cleaners.setStatus, { companyId, cleanerId, status: "ready" });
  await as.mutation(api.availability.setWeek, { companyId, cleanerId, windows: [{ weekday: TUESDAY, startMinute: 8 * 60, endMinute: 17 * 60 }] });
  return cleanerId;
}

// ── Dispatch ────────────────────────────────────────────────────────────────────────────────────

export const AREA = "78701";
/** The price of the seeded visit: $160.00. */
export const PRICE = 16000;

/**
 * A cleaner Dispatch can ask: ready, works Tuesdays 8:00 to 17:00 in the seeded area, and paid half of
 * the job unless `shareBps` says otherwise (null leaves pay unset).
 */
export async function dispatchCleaner(
  as: ReturnType<T["withIdentity"]>,
  companyId: Id<"companies">,
  name: string,
  options: { skills?: string[]; areas?: string[]; shareBps?: number | null; hourlyCents?: number } = {},
) {
  const employee = options.hourlyCents !== undefined;
  const cleanerId = await as.mutation(api.cleaners.create, {
    companyId,
    name,
    engagement: employee ? "employee" : "contractor",
    skills: options.skills ?? [],
    serviceAreas: options.areas ?? [AREA],
  });
  await as.mutation(api.cleaners.setStatus, { companyId, cleanerId, status: "ready" });
  await as.mutation(api.availability.setWeek, { companyId, cleanerId, windows: [{ weekday: TUESDAY, startMinute: 8 * 60, endMinute: 17 * 60 }] });
  await workTextsAllowed(as, companyId, cleanerId);
  if (employee) await as.mutation(api.cleaners.setPay, { companyId, cleanerId, pay: { kind: "hourly", hourlyCents: options.hourlyCents! } });
  else if (options.shareBps !== null) await as.mutation(api.cleaners.setPay, { companyId, cleanerId, pay: { kind: "share", shareBps: options.shareBps ?? 5000 } });
  return cleanerId;
}

/** A customer and their home in the seeded area. */
export async function dispatchPlace(as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">) {
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home" });
  const propertyId = await as.mutation(api.properties.create, {
    companyId,
    customerId,
    kind: "home",
    address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: AREA },
  });
  return { customerId, propertyId };
}

/** A priced visit on the seeded Tuesday. Creating it is what first sets Dispatch to work on it. */
export async function dispatchJob(
  as: ReturnType<T["withIdentity"]>,
  companyId: Id<"companies">,
  place: { customerId: Id<"customers">; propertyId: Id<"properties"> },
  fields: { startsAt?: number; endsAt?: number; priceCents?: number | null; requiredSkills?: string[] } = {},
) {
  return as.mutation(api.jobs.create, {
    companyId,
    ...place,
    serviceType: "standard",
    scope: "3 bed, 2 bath standard clean",
    startsAt: fields.startsAt ?? JOB_START,
    endsAt: fields.endsAt ?? JOB_END,
    requiredSkills: fields.requiredSkills,
    ...(fields.priceCents === null ? {} : { priceCents: fields.priceCents ?? PRICE }),
  });
}

/** A Selestial staff admin holding these granted capabilities (convex/lib/support/catalog.ts), as an admin would grant them. */
export async function staffWith(t: T, identity: { subject: string; email: string; name: string }, capabilities: ("billing.adjust" | "communications.send" | "records.destroy" | "outbound.suspend")[]) {
  await t.run((ctx) => ctx.db.insert("staff", { userId: identity.subject, email: identity.email.toLowerCase(), name: identity.name, role: "admin", status: "active", addedAt: Date.now(), addedBy: "console", capabilities }));
}

/**
 * What live Growth email needs: the verified trust record gives the same mailing address Growth email shows
 * (convex/lib/growth/address.ts). The test sets ACTION_LINK_SECRET itself when it expects email to go.
 */
export async function readyForGrowthEmail(t: T): Promise<void> {
  await t.run(async (ctx) => {
    if (await ctx.db.query("trustSettings").first()) return;
    await ctx.db.insert("trustSettings", { key: "public", ...SEED.settings, mailingAddress: SELESTIAL_POSTAL_ADDRESS, updatedAt: Date.now(), updatedBy: "test" });
  });
}

/**
 * GoHighLevel switched on as Selestial's own CRM, as it was before December 24, 2026. Retired is the default now
 * (convex/lib/growth/policy.ts); staff can still turn the sync back on, and these tests hold what it then does.
 */
export async function highLevelOn(t: T): Promise<T> {
  await t.run((ctx) => ctx.db.insert("growthSettings", { key: "main", ...DEFAULT_SETTINGS, ghl: "sync", updatedAt: Date.now() }));
  return t;
}

/** Workflows are on for every company nobody has set. A test about a company that has them off starts with this. */
export function workflowsOffByDefault() {
  process.env.WORKFLOWS_DEFAULT = "off";
  onTestFinished(() => {
    delete process.env.WORKFLOWS_DEFAULT;
  });
}

/** The job is lost, the way production loses one: it was scheduled, and its machine stopped before it did anything. `name`: "file:function". */
export async function loseJob(t: T, name: string): Promise<void> {
  const lost = await t.run(async (ctx) => {
    const rows = (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.state.kind === "pending" && row.name === name);
    for (const row of rows) await ctx.scheduler.cancel(row._id);
    return rows.length;
  });
  if (!lost) throw new Error(`${name} wasn't scheduled, so it can't be lost`);
}

/** `ms` passes, then the sweep for work whose job was lost looks (convex/stuckWork.ts), with everything it starts. Needs a fake clock. */
export async function sweepAfter(t: T, ms: number): Promise<void> {
  vi.setSystemTime(Date.now() + ms);
  await t.mutation(internal.stuckWork.sweep, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}
