/**
 * @vitest-environment edge-runtime
 *
 * Recruiter's guided setup, from a verified purchase to a live application (convex/recruiterOnboarding.ts,
 * docs/recruiter/13-purchase-onboarding.md): nothing is prepared before billing verifies the plan, the
 * general setup is never forced and never counts as Recruiter being set up, the application, the workforce
 * agreement and the messages are prepared in the background once each, the Owner's edits are kept, the link
 * works without Gmail, publishing needs the Owner's explicit confirmation, and the one notice goes once.
 *
 * Nothing here sends to an applicant or buys anything: billing is the Autumn stand-in (tests/setupBilling.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { backoff, claim, fail, finish, MAX_ATTEMPTS, queueAll, readyWords, settled } from "./lib/recruiter/onboarding";
import { agentAccessFor, eligiblePlanFor, entitlementsOf, surfaceForPath } from "./lib/billing/entitlements";

const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function recruiterCompany(plan: "recruiter" | null = "recruiter") {
  const t = start();
  const owner = await company(t, "owner-r", "Bright Homes Cleaning");
  billing.seed(owner.companyId, { plan, grant: 300 });
  await sync(t, owner.companyId);
  return { t, ...owner };
}

const ROLE = {
  title: "House Cleaner",
  engagement: "contractor" as const,
  openings: 2,
  location: "Austin, TX",
  requiredAvailability: "Weekdays, 8am to 4pm.",
  responsibilities: "Clean clients' homes following each visit's checklist.",
  pay: { kind: "share" as const, shareBps: 5000 },
  // A schedule from the list and an explicitly chosen governing state (docs/recruiter/14-activation-repairs.md):
  // free-text schedules and the business address are no longer written into the agreement.
  payFrequency: "weekly",
  governingState: "TX",
};

async function throughRole(s: Awaited<ReturnType<typeof recruiterCompany>>) {
  await s.as.mutation(api.recruiterOffer.enter, { companyId: s.companyId });
  await s.as.mutation(api.recruiterOnboarding.saveCompany, { companyId: s.companyId, name: "Bright Homes Cleaning", timezone: "America/Chicago", city: "Austin", state: "tx", contactEmail: "hello@brighthomes.example" });
  await s.as.mutation(api.recruiterOnboarding.saveRole, { companyId: s.companyId, ...ROLE });
  await settle(s.t);
}

// The state is a union (exists or not); these tests read whichever branch they set up.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const view = (s: { as: { query: (...a: never[]) => unknown }; companyId: Id<"companies"> }) => (s.as as never as { query: (f: unknown, a: unknown) => Promise<any> }).query(api.recruiterOnboarding.state, { companyId: s.companyId });

describe("Recruiter onboarding", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("waits for billing to verify the purchase, never forces the general setup, and opens the guided setup once verified", async () => {
    const s = await recruiterCompany(null);
    await s.as.mutation(api.recruiterOffer.enter, { companyId: s.companyId });
    const before = await s.as.query(api.setup.state, { companyId: s.companyId });
    // Not yet chosen how to start Recruiter: the Owner is taken back to its start page, never to the general setup.
    expect(before).toMatchObject({ required: false, recruiterRequired: true, recruiter: { status: "purchase" } });
    // A checkout return, a URL or a click is not a payment: nothing can be prepared.
    expect(await refusal(s.as.mutation(api.recruiterOnboarding.saveCompany, { companyId: s.companyId, name: "Bright Homes", timezone: "America/Chicago" }))).toMatch(/isn't confirmed yet/);
    // The general setup was not marked entered: Recruiter being set up is its own record.
    const general = await s.t.run((ctx) => ctx.db.query("companySetups").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).first());
    expect(general?.status).toBe("in_progress");
    // Billing confirms later (the tab may be closed): the setup opens by itself.
    billing.customerFor(`company_${s.companyId}`).plan = "recruiter";
    await sync(s.t, s.companyId);
    expect(await s.as.query(api.setup.state, { companyId: s.companyId })).toMatchObject({ required: false, recruiterRequired: true, recruiter: { status: "in_progress", stage: "company" } });
  });

  it("prepares the application, a contractor agreement and the messages in the background, free, without inventing pay", async () => {
    const s = await recruiterCompany();
    await throughRole(s);
    const state = await view(s);
    expect(state.stage).toBe("inbox");
    expect(state.tasks.map((t: { key: string; state: string }) => [t.key, t.state])).toEqual([
      ["application", "ready"],
      ["agreement", expect.stringMatching(/ready|needs_info/)],
      ["messages", "ready"],
    ]);
    expect(state.checklist.application).toMatchObject({ live: false, words: "Draft prepared" });
    const agreements = await s.t.run((ctx) => ctx.db.query("agreements").collect());
    expect(agreements).toHaveLength(1);
    expect(agreements[0]).toMatchObject({ docType: "contractor_agreement", workflow: "draft", provenance: "unsigned", governingState: "TX" });
    expect(agreements[0].terms).toMatchObject({ roleTitle: "House Cleaner", payBasis: "share of job price", payRateText: "50% of the job price", payFrequency: "Weekly", governingState: "TX" });
    // The application has contact (with its own texting permission), location, experience, availability, a resume and getting to jobs.
    const form = (await s.t.run((ctx) => ctx.db.query("applicationForms").collect()))[0];
    const labels = form.draft.sections.flatMap((section) => section.fields.map((field) => field.id + ":" + field.label));
    expect(labels.join("|")).toMatch(/smsConsent/);
    expect(labels.join("|")).toMatch(/resume/);
    expect(labels.join("|")).toMatch(/transportation/);
    expect(form.publishedVersion).toBeUndefined();
    // No AI was used for any of it: no model calls were recorded.
    expect(await s.t.run((ctx) => ctx.db.query("chatRuns").collect())).toHaveLength(0);
  });

  it("saves one answer at a time, prepares nothing until the last, and finds every answer again", async () => {
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterOffer.enter, { companyId: s.companyId });
    await s.as.mutation(api.recruiterOnboarding.saveCompany, { companyId: s.companyId, name: "Bright Homes", timezone: "America/Chicago", city: "Austin", state: "TX" });
    const say = (answer: Record<string, unknown>) => s.as.mutation(api.recruiterOnboarding.saveRole, { companyId: s.companyId, part: true, ...answer } as never);
    await say({ kind: "residential" });
    let state = await view(s);
    // A stored default is not an answer: one opening and "contractor" are not shown as chosen.
    expect(state.details.role).toMatchObject({ title: "Residential Cleaner", openingsChosen: false, engagement: null, responsibilities: "", suggestedDuties: expect.stringMatching(/kitchens/) });
    await say({ openings: 3, location: "Austin, TX" });
    await say({ engagement: "contractor" });
    await say({ requiredAvailability: "Weekdays" });
    await say({ responsibilities: state.details.role.suggestedDuties });
    state = await view(s);
    expect(state).toMatchObject({ stage: "role", settled: false });
    expect(state.details.role).toMatchObject({ openings: 3, openingsChosen: true, engagement: "contractor", requiredAvailability: "Weekdays", dutiesAreStock: true });
    expect(state.tasks.every((task: { state: string }) => task.state === "not_started")).toBe(true);
    const need = (await s.t.run((ctx) => ctx.db.query("hiringNeeds").collect()))[0];
    expect(need.provenance?.find((row) => row.field === "responsibilities")?.source).toBe("suggested");
    await s.as.mutation(api.recruiterOnboarding.saveRole, { companyId: s.companyId, pay: { kind: "share", shareBps: 4500 }, later: [] });
    await settle(s.t);
    expect(await view(s)).toMatchObject({ stage: "inbox", details: { role: { pay: { kind: "share", shareBps: 4500 } } } });
    // Now an employee: a share of the job is not an hourly rate, so pay is the Owner's to set again, and the documents follow.
    await say({ engagement: "employee" });
    await settle(s.t);
    state = await view(s);
    expect(state.details.role).toMatchObject({ engagement: "employee", pay: null });
    expect(state.checklist.agreement.title).toMatch(/Offer/);
  });

  it("confirms what the website said only as the Owner sees it, and fills in only what is empty", async () => {
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterOffer.enter, { companyId: s.companyId });
    await s.as.mutation(api.recruiterOnboarding.confirmWebsite, { companyId: s.companyId, facts: { "company.location": "Austin, TX", "services.categories": ["residential"], "contact.phone": "(512) 555-0100", "contact.email": "not an email" } });
    let state = await view(s);
    expect(state).toMatchObject({ stage: "company", details: { company: { city: "Austin", state: "TX", contactPhone: "(512) 555-0100", contactEmail: null } } });
    const facts = await s.t.run((ctx) => ctx.db.query("companyFacts").collect());
    expect(facts.find((row) => row.key === "company.location")).toMatchObject({ value: "Austin, TX", state: "confirmed" });
    await s.as.mutation(api.recruiterOnboarding.confirmWebsite, { companyId: s.companyId, facts: { "company.location": "Dallas, TX" } });
    state = await view(s);
    expect(state.details.company.city).toBe("Austin");
    // Only what a website can tell: nothing else gets in by this door.
    expect(await refusal(s.as.mutation(api.recruiterOnboarding.confirmWebsite, { companyId: s.companyId, facts: { "workforce.arrangement": ["employees"] } }))).toMatch(/not something setup records/);
  });

  it("leaves pay unset when the Owner leaves it for later, and lists it as their decision", async () => {
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterOffer.enter, { companyId: s.companyId });
    await s.as.mutation(api.recruiterOnboarding.saveCompany, { companyId: s.companyId, name: "Bright Homes", timezone: "America/Chicago", state: "TX" });
    const { pay: _pay, payFrequency: _f, governingState: _g, ...noPay } = ROLE;
    void _g;
    void _pay;
    void _f;
    await s.as.mutation(api.recruiterOnboarding.saveRole, { companyId: s.companyId, ...noPay, later: ["Pay"] });
    await settle(s.t);
    const agreement = (await s.t.run((ctx) => ctx.db.query("agreements").collect()))[0];
    expect(agreement.terms.payRateText).toBeUndefined();
    const state = await view(s);
    expect(state.checklist.decisions.join(" ")).toMatch(/Set the pay/);
    expect(state.checklist.agreement.decisions.length).toBeGreaterThan(0);
  });

  it("publishes only with an address and the Owner's confirmation, works without Gmail, and tells the Owner once", async () => {
    const s = await recruiterCompany();
    await throughRole(s);
    await s.as.mutation(api.recruiterOnboarding.chooseInbox, { companyId: s.companyId, choice: "later" });
    expect(await refusal(s.as.mutation(api.recruiterOnboarding.publish, { companyId: s.companyId, confirm: true }))).toMatch(/application address/);
    const suggestion = (await view(s)).details.handle.suggestion;
    expect(suggestion).toBe("bright-homes-cleaning");
    await s.as.mutation(api.recruiterOnboarding.setHandle, { companyId: s.companyId, handle: suggestion });
    expect((await view(s)).details.canPublish).toBe(true);
    // Nothing went to an applicant or anyone outside the company: the only messages are notices to its own members.
    expect((await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((m) => m.purpose !== "member_notice")).toHaveLength(0);
    await s.as.mutation(api.recruiterOnboarding.publish, { companyId: s.companyId, confirm: true });
    await settle(s.t);
    const state = await view(s);
    expect(state.status).toBe("complete");
    expect(state.checklist.application).toMatchObject({ live: true, words: "Application live", url: expect.stringMatching(/\/apply\/bright-homes-cleaning\/house-cleaner$/) });
    expect(state.checklist.inbox).toMatchObject({ connected: false });
    // The general setup counts as entered now, and the Owner is no longer led to setup.
    expect(await s.as.query(api.setup.state, { companyId: s.companyId })).toMatchObject({ required: false, recruiterRequired: false, recruiter: { status: "complete" } });
    // The agreement is still a draft: never approved, sent or signed by setup.
    expect((await s.t.run((ctx) => ctx.db.query("agreements").collect()))[0]).toMatchObject({ workflow: "draft", provenance: "unsigned" });
    // One notice in the app and one email to the Owner, with only what's true.
    const notices = await s.t.run((ctx) => ctx.db.query("memberNotices").collect());
    expect(notices).toHaveLength(1);
    expect(notices[0].summary).toBe("Your application is ready to share, and your contractor agreement draft is ready for review. Connect your hiring inbox to collect applicants who contact you by email.");
    const emails = (await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((m) => m.notice?.event === "recruiter_ready");
    expect(emails).toHaveLength(1);
    // A retry and the sweep afterwards send nothing more and make no second copy of anything.
    await s.as.mutation(api.recruiterOnboarding.retry, { companyId: s.companyId, key: "agreement" });
    await s.t.mutation(internal.recruiterOnboarding.sweep, {});
    await settle(s.t);
    expect(await s.t.run((ctx) => ctx.db.query("memberNotices").collect())).toHaveLength(1);
    expect((await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((m) => m.notice?.event === "recruiter_ready")).toHaveLength(1);
    expect(await s.t.run((ctx) => ctx.db.query("agreements").collect())).toHaveLength(1);
    expect(await s.t.run((ctx) => ctx.db.query("applicationForms").collect())).toHaveLength(1);
    // Publishing again changes nothing.
    expect(await s.as.mutation(api.recruiterOnboarding.publish, { companyId: s.companyId, confirm: true })).toMatchObject({ already: true });
  });

  it("keeps the Owner's own agreement edits when the role changes", async () => {
    const s = await recruiterCompany();
    await throughRole(s);
    const agreement = (await s.t.run((ctx) => ctx.db.query("agreements").collect()))[0];
    const version = await s.t.run(async (ctx) => (await ctx.db.query("agreementVersions").withIndex("by_company_agreement_version", (q) => q.eq("companyId", s.companyId).eq("agreementId", agreement._id)).order("desc").first())!);
    await s.as.mutation(api.companyAgreements.saveText, { companyId: s.companyId, agreementId: agreement._id, baseVersion: agreement.currentVersion, markdown: `${version.markdown}\n\nOur own added clause.` });
    const edited = (await s.t.run((ctx) => ctx.db.get(agreement._id)))!;
    await s.as.mutation(api.recruiterOnboarding.saveRole, { companyId: s.companyId, ...ROLE, pay: { kind: "share", shareBps: 5500 } });
    await settle(s.t);
    const after = (await s.t.run((ctx) => ctx.db.get(agreement._id)))!;
    expect(after.currentVersion).toBe(edited.currentVersion);
    expect((await view(s)).checklist.agreement.words).toMatch(/kept as you edited it/);
    expect(await s.t.run((ctx) => ctx.db.query("agreements").collect())).toHaveLength(1);
  });

  it("refuses another tab's stale save, and shows staff the status without the Owner's questions", async () => {
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterOffer.enter, { companyId: s.companyId });
    const { revision } = await view(s);
    await s.as.mutation(api.recruiterOnboarding.saveCompany, { companyId: s.companyId, revision, name: "Bright Homes", timezone: "America/Chicago" });
    expect(await refusal(s.as.mutation(api.recruiterOnboarding.saveCompany, { companyId: s.companyId, revision, name: "Old Tab", timezone: "America/Chicago" }))).toMatch(/another tab/);
    const manager = await addMember(s.t, s.as, s.companyId, "manager-m", "manager");
    const seen = await manager.query(api.recruiterOnboarding.state, { companyId: s.companyId });
    expect(seen).toMatchObject({ exists: true, owner: false, details: null });
    expect(await manager.query(api.setup.state, { companyId: s.companyId })).toMatchObject({ recruiterRequired: false });
    expect(await refusal(manager.mutation(api.recruiterOnboarding.saveRole, { companyId: s.companyId, ...ROLE }))).toBeTruthy();
  });

  it("answers every screen from one entitlement policy: Recruiter to finish, other agents as upgrades from the live catalog", async () => {
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterOffer.enter, { companyId: s.companyId });
    const before = await s.as.query(api.billing.entitlements, { companyId: s.companyId });
    expect(before).toMatchObject({ plan: "recruiter", recruiterOnly: true, onboarding: { status: "in_progress" } });
    const by = (id: string) => before.agents.find((a: { agent: string }) => a.agent === id)!;
    expect(by("recruiter")).toMatchObject({ state: "awaiting_setup", executable: true });
    expect(by("sales")).toMatchObject({ state: "upgrade", executable: false, plan: { id: eligiblePlanFor("sales") } });
    expect(by("sales").plan?.id).not.toBe("recruiter");
    await throughRole(s);
    await s.as.mutation(api.recruiterOnboarding.setHandle, { companyId: s.companyId, handle: "bright-homes" });
    await s.as.mutation(api.recruiterOnboarding.publish, { companyId: s.companyId, confirm: true });
    const after = await s.as.query(api.billing.entitlements, { companyId: s.companyId });
    expect(after.agents.find((a: { agent: string }) => a.agent === "recruiter")).toMatchObject({ state: "included" });
  });

  it("a company that only visited the Recruiter page and then bought a full plan gets the full setup, not Recruiter's", async () => {
    const s = await recruiterCompany(null);
    await s.as.mutation(api.recruiterOffer.enter, { companyId: s.companyId });
    billing.customerFor(`company_${s.companyId}`).plan = "operate";
    await sync(s.t, s.companyId);
    const state = await s.as.query(api.setup.state, { companyId: s.companyId });
    expect(state).toMatchObject({ required: true, recruiterRequired: false, recruiter: null });
    expect(await view(s)).toMatchObject({ exists: false });
    // Opening the Recruiter page again doesn't revive it.
    await s.as.mutation(api.recruiterOffer.enter, { companyId: s.companyId });
    expect(await s.as.query(api.setup.state, { companyId: s.companyId })).toMatchObject({ required: true, recruiterRequired: false });
  });

  it("the sweep finds a run that died even when many finished setups exist, and Retry frees it", async () => {
    const s = await recruiterCompany();
    await throughRole(s);
    const row = (await s.t.run((ctx) => ctx.db.query("recruiterOnboardings").first()))!;
    // Sixty finished setups (nothing due), then the application task's run dies while it holds the task.
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...rest } = row;
      void _id;
      void _creationTime;
      for (let i = 0; i < 60; i++) await ctx.db.insert("recruiterOnboardings", { ...rest, status: "in_progress", tasks: [], nextAt: undefined });
      const tasks = row.tasks.map((t) => (t.key === "application" ? { ...t, state: "working" as const, leaseUntil: Date.now() - 1 } : t));
      await ctx.db.patch(row._id, { tasks, nextAt: Date.now() - 1 });
    });
    expect(await s.t.mutation(internal.recruiterOnboarding.sweep, {})).toMatchObject({ started: 1 });
    // The Owner's Retry also frees a task whose run died, instead of answering "already working".
    expect(await s.as.mutation(api.recruiterOnboarding.retry, { companyId: s.companyId, key: "application" })).toEqual({ already: false });
  });

  it("repairs an older subscriber after a dry run, adopting what it has and never asking again", async () => {
    const s = await recruiterCompany();
    const needId = await s.as.mutation(api.hiringNeeds.create, { companyId: s.companyId, title: "House Cleaner", responsibilities: "Homes in Austin.", location: "Austin, TX", requiredAvailability: "Weekdays.", engagement: "contractor", openings: 1 });
    await s.t.run((ctx) => ctx.db.patch(needId, { status: "open", publicApply: true, slug: "house-cleaner" }));
    await s.t.run(async (ctx) => {
      await ctx.db.insert("bookingSettings", { companyId: s.companyId, profile: { displayName: "Bright", brandColor: "#6838ef", accentColor: "#8e5bff" }, scheduling: { mode: "capacity", noticeHours: 24, horizonDays: 45, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 }, paymentPolicies: [], agreements: [], handle: "bright", revision: 1, updatedAt: NOW });
    });
    const report = await s.t.query(internal.recruiterOnboarding.repairReport, {});
    expect(report.counts).toMatchObject({ needRepair: 1, alreadyLive: 1 });
    expect(JSON.stringify(report)).not.toMatch(/applicant/i);
    expect(await s.t.mutation(internal.recruiterOnboarding.repair, { companyIds: [s.companyId], apply: false })).toEqual([{ companyId: s.companyId, result: "would_repair", complete: true }]);
    expect(await s.t.run((ctx) => ctx.db.query("recruiterOnboardings").collect())).toHaveLength(0);
    await s.t.mutation(internal.recruiterOnboarding.repair, { companyIds: [s.companyId], apply: true });
    await settle(s.t);
    expect(await s.as.query(api.setup.state, { companyId: s.companyId })).toMatchObject({ recruiterRequired: false, recruiter: { status: "complete" } });
    // The open role was not changed, and a repaired company that was already live gets no "ready" notice.
    expect(await s.t.run((ctx) => ctx.db.get(needId))).toMatchObject({ status: "open", slug: "house-cleaner" });
    expect(await s.t.run((ctx) => ctx.db.query("memberNotices").collect())).toHaveLength(0);
    // Running it again is a no-op.
    expect(await s.t.mutation(internal.recruiterOnboarding.repair, { companyIds: [s.companyId], apply: true })).toEqual([{ companyId: s.companyId, result: "skipped", complete: false }]);
  });
});

describe("the preparation queue", () => {
  it("claims a task once, retries with a growing wait, then waits for the Owner", () => {
    const now = 1_000_000;
    let tasks = queueAll([], 1, now);
    expect(tasks.map((t) => t.state)).toEqual(["queued", "queued", "queued"]);
    const claimed = claim(tasks, "agreement", 1, now)!;
    expect(claimed.find((t) => t.key === "agreement")).toMatchObject({ state: "working", attempts: 1 });
    // A second run of the same task finds it held.
    expect(claim(claimed, "agreement", 1, now + 1000)).toBeNull();
    // An older version is never run.
    expect(claim(tasks, "agreement", 0, now)).toBeNull();
    tasks = claimed;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const failed = fail(tasks, "agreement", "Billing could not be reached.", now);
      tasks = failed.tasks;
      if (attempt < MAX_ATTEMPTS) {
        expect(failed.retryIn).toBe(backoff(attempt));
        expect(tasks.find((t) => t.key === "agreement")!.state).toBe("retrying");
        tasks = claim(tasks, "agreement", 1, now + 10 * 60_000)!;
      } else {
        expect(failed.retryIn).toBeNull();
        expect(tasks.find((t) => t.key === "agreement")).toMatchObject({ state: "failed", problem: "Billing could not be reached." });
      }
    }
    // The others are untouched by one task's failure.
    expect(tasks.filter((t) => t.key !== "agreement").map((t) => t.state)).toEqual(["queued", "queued"]);
  });

  it("requeues work finished for an older version, and settles only when all are done for the current one", () => {
    const now = 5_000;
    let tasks = queueAll([], 1, now);
    for (const key of ["application", "agreement", "messages"] as const) tasks = finish(claim(tasks, key, 1, now)!, key, 1, 1, { state: "ready", words: "done", missing: [] }, now);
    expect(settled(tasks, 1)).toBe(true);
    const again = queueAll(tasks, 2, now);
    expect(settled(again, 2)).toBe(false);
    const stale = finish(claim(again, "messages", 2, now)!, "messages", 2, 3, { state: "ready", words: "done", missing: [] }, now);
    expect(stale.find((t) => t.key === "messages")).toMatchObject({ state: "queued", version: 3 });
  });

  it("writes the notice only with what is true", () => {
    expect(readyWords({ linkLive: true, agreement: "contractor", agreementReady: true, inboxConnected: false }).body).toBe("Your application is ready to share, and your contractor agreement draft is ready for review. Connect your hiring inbox to collect applicants who contact you by email.");
    expect(readyWords({ linkLive: true, agreement: null, agreementReady: false, inboxConnected: true }).body).toBe("Your application is ready to share.");
    expect(readyWords({ linkLive: false, agreement: "employee", agreementReady: true, inboxConnected: true }).body).toBe("Your offer letter draft is ready for review.");
  });
});

describe("the entitlement policy", () => {
  it("names the cheapest plan on sale for each locked agent, and never shows unreleased agents as purchasable", () => {
    const recruiterOnly = { plan: "recruiter" as const };
    expect(agentAccessFor(recruiterOnly, "recruiter")).toMatchObject({ state: "included", executable: true });
    expect(agentAccessFor(recruiterOnly, "recruiter", false)).toMatchObject({ state: "awaiting_setup" });
    const sales = agentAccessFor(recruiterOnly, "sales");
    expect(sales.state === "upgrade" || sales.state === "unavailable" || sales.state === "not_released").toBe(true);
    expect(sales.executable).toBe(false);
    if (sales.state === "upgrade") expect(sales.plan?.id).toBe(eligiblePlanFor("sales"));
    const all = entitlementsOf(recruiterOnly);
    expect(all.recruiterOnly).toBe(true);
    expect(all.agents.filter((a) => a.agent !== "recruiter").every((a) => !a.executable)).toBe(true);
    // A company still choosing its plan behaves as before.
    expect(entitlementsOf({ plan: undefined } as never).agents.find((a) => a.agent === "sales")).toMatchObject({ state: expect.stringMatching(/open|not_released/) });
  });

  it("maps every agent page to a locked surface and Recruiter's dependencies to open ones", () => {
    expect(surfaceForPath("/app/agents/sales/leads")).toMatchObject({ owner: "sales", recruiterPlan: "locked" });
    expect(surfaceForPath("/app/agents/recruiter/applicants")).toMatchObject({ owner: "recruiter", recruiterPlan: "full" });
    expect(surfaceForPath("/app/agreements/abc")).toMatchObject({ recruiterPlan: "full" });
    expect(surfaceForPath("/app/clients")).toMatchObject({ recruiterPlan: "view_and_export" });
    expect(surfaceForPath("/app")).toBeNull();
  });
});
