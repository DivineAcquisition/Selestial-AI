/**
 * @vitest-environment edge-runtime
 *
 * Recruiter's role list (convex/recruiterRoles.ts, lib/recruiter/roleDefinition.ts): several roles set up together,
 * each its own draft role with its own screening, application and agreement; saving again makes nothing more; a
 * published role is never changed from the list; the Owner is told once, when every role is live, with each role's own
 * link; and a failed email is sent again without touching any role.
 *
 * Nothing here sends to an applicant or buys anything: billing is the Autumn stand-in (tests/setupBilling.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, start, TEST_LINK_SECRET, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { checkRole, daysWords, engagementFromFacts, needFieldsFor, type RoleDefinition } from "./lib/recruiter/roleDefinition";

const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function recruiterCompany() {
  const t = start();
  const owner = await company(t, "owner-r", "Bright Homes Cleaning");
  billing.seed(owner.companyId, { plan: "recruiter", grant: 300 });
  await sync(t, owner.companyId);
  await owner.as.mutation(api.recruiterOffer.enter, { companyId: owner.companyId });
  await owner.as.mutation(api.recruiterOnboarding.saveCompany, { companyId: owner.companyId, name: "Bright Homes Cleaning", timezone: "America/Chicago", city: "Austin", state: "tx", contactEmail: "hello@brighthomes.example" });
  await owner.as.mutation(api.recruiterOnboarding.setHandle, { companyId: owner.companyId, handle: "bright-homes" });
  return { t, ...owner };
}

/** The brief's scenario: three evening commercial contractors and one daytime residential employee. */
const EVENING: RoleDefinition = { key: "evening_commercial", title: "Evening Office Cleaner", engagement: "contractor", openings: 3, serviceTypes: ["commercial"], location: "Austin, TX", days: [0, 1, 2, 3, 4], shift: "evening", payBasis: "per_job", requirements: ["Can pass a building security sign-in"] };
const DAYTIME: RoleDefinition = { key: "daytime_residential", title: "House Cleaner", engagement: "employee", openings: 1, serviceTypes: ["residential"], location: "Austin, TX", days: [0, 1, 2, 3, 4], shift: "daytime", payBasis: "hourly", requirements: [] };

type S = Awaited<ReturnType<typeof recruiterCompany>>;
const list = (s: S) => s.as.query(api.recruiterRoles.list, { companyId: s.companyId });
const needs = (s: S) => s.t.run((ctx) => ctx.db.query("hiringNeeds").collect());
const agreements = (s: S) => s.t.run((ctx) => ctx.db.query("agreements").collect());
const forms = (s: S) => s.t.run((ctx) => ctx.db.query("applicationForms").collect());
/** The role list's notice emails (their key starts "roles:"), not the guided setup's own. */
const roleEmails = async (s: S) => (await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((m) => m.notice?.event === "recruiter_ready" && m.dedupeKey?.includes(":roles:"));

async function publishRole(s: S, needId: Id<"hiringNeeds">) {
  await s.as.mutation(api.recruiterRoles.workOn, { companyId: s.companyId, needId });
  const workspace = await s.as.query(api.recruiterSetup.workspace, { companyId: s.companyId });
  const result = await s.as.mutation(api.recruiterSetup.publish, { companyId: s.companyId, expectedRevision: workspace.setup!.revision });
  expect(result).toMatchObject({ ok: true });
}

describe("one role definition", () => {
  it("checks every part, all at once, and never accepts a share of the job for an employee", () => {
    const bad = checkRole({ key: "x", title: "", engagement: "employee", openings: 0, serviceTypes: [], location: "", days: [], shift: "noon", payBasis: "share", requirements: [] });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.problems).toEqual(
        expect.arrayContaining([expect.stringMatching(/Name the role/), expect.stringMatching(/how many people/), expect.stringMatching(/kind of cleaning/), expect.stringMatching(/where/), expect.stringMatching(/days/), expect.stringMatching(/when in the day/), expect.stringMatching(/isn't paid a share/)]),
      );
    }
    expect(checkRole({ ...EVENING, openings: 2.5 }).ok).toBe(false);
    expect(checkRole(EVENING).ok).toBe(true);
  });

  it("screens each role for what it needs, never deciding judgment by code", () => {
    const evening = needFieldsFor(EVENING, "Bright Homes");
    const daytime = needFieldsFor(DAYTIME, "Bright Homes");
    expect(evening.requiredAvailability).toBe("Monday to Friday, evenings, after business hours");
    expect(evening.questions.map((q) => q.key)).toEqual(["transport", "supplies", "evenings"]);
    expect(daytime.questions.map((q) => q.key)).toEqual(["transport"]);
    expect(evening.criteria.map((c) => c.key)).toContain("evenings_ok");
    expect(daytime.criteria.map((c) => c.key)).not.toContain("evenings_ok");
    expect([...evening.criteria, ...daytime.criteria].every((c) => !c.fixed)).toBe(true);
    expect(evening.requiredSkills).toEqual(["Can pass a building security sign-in"]);
    expect(daysWords([5, 6])).toBe("Saturday and Sunday");
    expect(daysWords([0, 2, 4])).toBe("Monday, Wednesday and Friday");
  });

  it("asks instead of turning a mixed workforce into one employee vacancy, and never treats an unknown one as decided", () => {
    expect(engagementFromFacts(["employees", "contractors"])).toHaveProperty("ask");
    expect(engagementFromFacts(["subcontractors"])).toHaveProperty("ask");
    // Nothing said: a draft may be prepared, but the choice stays the Owner's (the role can't open until it is made).
    expect(engagementFromFacts([])).toEqual({ engagement: "employee", confirmed: false });
    expect(engagementFromFacts(["contractors"])).toEqual({ engagement: "contractor", confirmed: true });
    expect(engagementFromFacts(["employees"])).toEqual({ engagement: "employee", confirmed: true });
  });
});

describe("the role list", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    // Application links are signed; the public page refuses to start an application without this (not a real secret).
    process.env.ACTION_LINK_SECRET = TEST_LINK_SECRET;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.ACTION_LINK_SECRET;
  });

  it("never offers a link as live when application links can't work, and tells nobody", async () => {
    delete process.env.ACTION_LINK_SECRET;
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: 0, roles: [DAYTIME] });
    const need = (await needs(s)).find((n) => n.roleKey === DAYTIME.key)!;
    await publishRole(s, need._id);
    await settle(s.t);
    const view = await list(s);
    expect(view.roles[0]).toMatchObject({ status: "open", link: { url: null, why: "Application links aren't available right now." } });
    expect(view.notice).toMatchObject({ state: "not_sent_yet" });
    expect(await roleEmails(s)).toHaveLength(0);
  });

  it("sets up 3 evening commercial contractors and 1 daytime residential employee as two roles, each with its own drafts", async () => {
    const s = await recruiterCompany();
    const before = { needs: (await needs(s)).length, agreements: (await agreements(s)).length, forms: (await forms(s)).length };
    const saved = await s.as.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: 0, roles: [EVENING, DAYTIME] });
    expect(saved.roles.map((r) => r.outcome)).toEqual(["created", "created"]);

    const made = (await needs(s)).filter((n) => n.roleKey);
    expect(made).toHaveLength(2);
    const evening = made.find((n) => n.roleKey === EVENING.key)!;
    const daytime = made.find((n) => n.roleKey === DAYTIME.key)!;
    expect(evening).toMatchObject({ status: "draft", engagement: "contractor", openings: 3, serviceTypes: ["commercial"], schedule: { days: [0, 1, 2, 3, 4], shift: "evening" }, payBasis: "per_job" });
    expect(daytime).toMatchObject({ status: "draft", engagement: "employee", openings: 1, serviceTypes: ["residential"], schedule: { shift: "daytime" }, payBasis: "hourly" });
    // Pay amounts are never set from the list: only how pay is worked out.
    expect([evening.compensation, daytime.compensation]).toEqual([undefined, undefined]);
    expect(evening.questions.map((q) => q.key)).toContain("evenings");
    expect(daytime.questions.map((q) => q.key)).not.toContain("evenings");

    // Two distinct agreement drafts: a contractor agreement and an employee offer letter. Never approved, sent or signed.
    const docs = (await agreements(s)).slice(before.agreements);
    expect(docs.map((d) => d.docType).sort()).toEqual(["contractor_agreement", "employee_offer"]);
    expect(docs.every((d) => d.workflow === "draft")).toBe(true);
    expect(docs.find((d) => d.docType === "contractor_agreement")!.title).toMatch(/Evening Office Cleaner/);
    expect(docs.find((d) => d.docType === "employee_offer")!.title).toMatch(/House Cleaner/);
    // Two application drafts, one per role.
    expect((await forms(s)).length - before.forms).toBe(2);
    expect((await needs(s)).length - before.needs).toBe(2);

    // Neither link is offered as live before it is published, and nobody is told yet.
    const view = await list(s);
    expect(view.roles.map((r) => r.link.url)).toEqual([null, null]);
    expect(view.notice).toMatchObject({ state: "not_sent_yet", canRetry: false });
    expect(await roleEmails(s)).toHaveLength(0);
    // Nothing went to anyone outside the company.
    expect((await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((m) => m.purpose !== "member_notice")).toHaveLength(0);
  });

  it("makes nothing more when the same list is saved again, and refuses an older tab's save", async () => {
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: 0, roles: [EVENING, DAYTIME] });
    const counts = { needs: (await needs(s)).length, agreements: (await agreements(s)).length, forms: (await forms(s)).length };
    const again = await s.as.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: 1, roles: [EVENING, DAYTIME] });
    expect(again.roles.map((r) => r.outcome)).toEqual(["unchanged", "unchanged"]);
    expect({ needs: (await needs(s)).length, agreements: (await agreements(s)).length, forms: (await forms(s)).length }).toEqual(counts);
    expect(await refusal(s.as.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: 1, roles: [EVENING] }))).toMatch(/another tab/);
  });

  it("updates a draft without losing what was added to it elsewhere, and never changes a published role", async () => {
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: 0, roles: [EVENING, DAYTIME] });
    const daytime = (await needs(s)).find((n) => n.roleKey === DAYTIME.key)!;
    // The Owner added a question of their own on the role's screen.
    await s.t.run((ctx) => ctx.db.patch(daytime._id, { questions: [...daytime.questions, { key: "pets", label: "Are you comfortable around pets?", kind: "yes_no", required: false }] }));
    const evening = (await needs(s)).find((n) => n.roleKey === EVENING.key)!;
    await publishRole(s, evening._id);

    const saved = await s.as.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: 1, roles: [{ ...EVENING, openings: 5 }, { ...DAYTIME, shift: "evening", openings: 2 }] });
    expect(saved.roles.map((r) => r.outcome)).toEqual(["kept_published", "updated"]);
    const after = await needs(s);
    expect(after.find((n) => n._id === evening._id)!.openings).toBe(3);
    const updated = after.find((n) => n._id === daytime._id)!;
    expect(updated.openings).toBe(2);
    expect(updated.questions.map((q) => q.key)).toEqual(["transport", "evenings", "pets"]);
    // Still one role per key: the employee role wasn't merged into the contractors or copied.
    expect(after.filter((n) => n.roleKey)).toHaveLength(2);
  });

  it("tells the Owner once, when both applications are live, with each role's own link; a failed email is sent again without rebuilding", async () => {
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: 0, roles: [EVENING, DAYTIME] });
    const [evening, daytime] = [EVENING.key, DAYTIME.key].map((key) => s.t.run(async (ctx) => (await ctx.db.query("hiringNeeds").collect()).find((n) => n.roleKey === key)!));
    const eveningNeed = await evening;
    const daytimeNeed = await daytime;

    await publishRole(s, eveningNeed._id);
    expect(await roleEmails(s)).toHaveLength(0);
    expect((await list(s)).notice).toMatchObject({ state: "not_sent_yet" });
    await publishRole(s, daytimeNeed._id);
    await settle(s.t);

    const view = await list(s);
    const links = view.roles.map((r) => r.link.url);
    expect(links[0]).toMatch(/\/apply\/bright-homes\/evening-office-cleaner$/);
    expect(links[1]).toMatch(/\/apply\/bright-homes\/house-cleaner$/);
    // Each role's link opens its own role on the public page.
    for (const [i, need] of [eveningNeed, daytimeNeed].entries()) {
      const page = await s.t.query(api.applyPublic.role, { handle: "bright-homes", slug: links[i]!.split("/").pop()! });
      expect(page?.role?.title).toBe(need.title);
    }
    const emails = await roleEmails(s);
    expect(emails).toHaveLength(1);
    const formsBefore = (await forms(s)).length;
    const agreementsBefore = (await agreements(s)).length;
    const counts = { needs: (await needs(s)).length };

    // Saving the same roles again, or opening one again, sends nothing more.
    await s.as.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: view.revision, roles: [EVENING, DAYTIME] });
    await settle(s.t);
    expect(await roleEmails(s)).toHaveLength(1);

    // Once it went, it isn't sent again.
    await s.t.run((ctx) => ctx.db.patch(emails[0]._id, { status: "sent" }));
    expect(await refusal(s.as.mutation(api.recruiterRoles.retryNotice, { companyId: s.companyId }))).toMatch(/already went/);
    // The email fails at the provider. Sending it again plans one new email and nothing else.
    await s.t.run((ctx) => ctx.db.patch(emails[0]._id, { status: "failed", problem: "The email provider refused it." }));
    expect((await list(s)).notice).toMatchObject({ state: "failed", canRetry: true });
    const retried = await s.as.mutation(api.recruiterRoles.retryNotice, { companyId: s.companyId });
    expect(retried.planned).toBe(1);
    await settle(s.t);
    expect(await roleEmails(s)).toHaveLength(2);
    expect((await forms(s)).length).toBe(formsBefore);
    expect((await agreements(s)).length).toBe(agreementsBefore);
    expect({ needs: (await needs(s)).length }).toEqual(counts);
    // A second click while the new one is on its way does nothing.
    const fresh = (await roleEmails(s)).find((m) => m._id !== emails[0]._id)!;
    expect(fresh.dedupeKey).toMatch(/:retry1:/);
    await s.t.run((ctx) => ctx.db.patch(fresh._id, { status: "queued" }));
    expect(await refusal(s.as.mutation(api.recruiterRoles.retryNotice, { companyId: s.companyId }))).toMatch(/on its way/);
    expect(await roleEmails(s)).toHaveLength(2);
  });

  it("does not send again while it is unknown whether the last email went", async () => {
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: 0, roles: [DAYTIME] });
    const need = (await needs(s)).find((n) => n.roleKey === DAYTIME.key)!;
    await publishRole(s, need._id);
    await settle(s.t);
    const [email] = await roleEmails(s);
    await s.t.run((ctx) => ctx.db.patch(email._id, { status: "unconfirmed" }));
    expect((await list(s)).notice).toMatchObject({ state: "unknown", canRetry: false });
    expect(await refusal(s.as.mutation(api.recruiterRoles.retryNotice, { companyId: s.companyId }))).toMatch(/isn't known/);
  });

  it("is the Owner's: a Manager sees the roles but not how pay is worked out, and can't save them", async () => {
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: 0, roles: [EVENING] });
    const manager = await addMember(s.t, s.as, s.companyId, "manager-m", "manager");
    const seen = await manager.query(api.recruiterRoles.list, { companyId: s.companyId });
    expect(seen.roles).toHaveLength(1);
    expect(seen.roles[0].payBasis).toBeNull();
    expect(seen.roles[0].definition.payBasis).toBeNull();
    expect(await refusal(manager.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: 1, roles: [EVENING] }))).toBeTruthy();
  });

  it("refuses the whole list when any role is incomplete, writing nothing", async () => {
    const s = await recruiterCompany();
    const before = (await needs(s)).length;
    expect(await refusal(s.as.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: 0, roles: [EVENING, { ...DAYTIME, days: [] }] }))).toMatch(/days/);
    expect(await refusal(s.as.mutation(api.recruiterRoles.save, { companyId: s.companyId, revision: 0, roles: [EVENING, { ...DAYTIME, key: EVENING.key }] }))).toMatch(/same key/);
    expect((await needs(s)).length).toBe(before);
  });
});
