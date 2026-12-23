/**
 * @vitest-environment edge-runtime
 *
 * The Expand and Enterprise waitlists (convex/waitlist.ts): checked answers, one entry per plan and address, consent kept
 * apart, rate limits, the confirmation email, signed-in customers joining with what Selestial knows, staff review and
 * invitations, and the conversion recorded from billing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, person, refusal, start, staffWith, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockEmailOutbox } from "./lib/email/provider";

const SECRET = "test-public-form-secret";
const ADMIN = { subject: "staff-admin", email: "staff-admin@example.com", name: "Staff Admin" };
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });

const answers = (fields: Record<string, unknown> = {}) => ({
  plan: "expand",
  name: "Dana Rivera",
  email: "Dana@Example.com ",
  companyName: "Rivera Cleaning Group",
  teamSize: "30_74",
  locations: "2_3",
  platform: "jobber",
  reasons: ["new_locations", "larger_workforce"],
  visitorKey: "visitor-1",
  secret: SECRET,
  ...fields,
});

const entries = (t: T) => t.run((ctx) => ctx.db.query("waitlistEntries").collect());

describe("the waitlists", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.PUBLIC_FORM_SECRET = SECRET;
    process.env.EMAIL_PROVIDER = "mock";
    mockEmailOutbox.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.PUBLIC_FORM_SECRET;
    delete process.env.EMAIL_PROVIDER;
  });

  it("takes a visitor's request only from the web server, checks it, and keeps one entry per plan and address", async () => {
    const t = start();
    expect(await refusal(t.mutation(api.waitlist.join, answers({ secret: "wrong" }) as never))).toMatch(/not found/i);
    expect(await t.mutation(api.waitlist.join, answers({ email: "not-an-email" }) as never)).toEqual({ status: "invalid", problem: "Add a business email address we can reach you at." });
    expect(await t.mutation(api.waitlist.join, answers({ reasons: [] }) as never)).toMatchObject({ status: "invalid" });
    expect(await t.mutation(api.waitlist.join, answers({ reasons: ["other"] }) as never)).toMatchObject({ status: "invalid", problem: expect.stringMatching(/what else/) });
    expect(await t.mutation(api.waitlist.join, answers({ teamSize: "huge" }) as never)).toMatchObject({ status: "invalid" });
    expect(await t.mutation(api.waitlist.join, answers({ phone: "call me" }) as never)).toMatchObject({ status: "invalid", problem: expect.stringMatching(/phone number/) });

    expect(await t.mutation(api.waitlist.join, answers() as never)).toEqual({ status: "saved", already: false });
    // The same person again, typed differently: their one entry is updated, and they're told it's saved.
    expect(await t.mutation(api.waitlist.join, answers({ email: "dana@example.com", teamSize: "75_plus", visitorKey: "visitor-2" }) as never)).toEqual({ status: "saved", already: true });
    expect(await t.mutation(api.waitlist.join, answers({ plan: "enterprise", visitorKey: "visitor-3" }) as never)).toEqual({ status: "saved", already: false });
    const rows = await entries(t);
    expect(rows.map((row) => [row.plan, row.email, row.teamSize, row.submissions])).toEqual([
      ["expand", "dana@example.com", "75_plus", 2],
      ["enterprise", "dana@example.com", "30_74", 1],
    ]);
  });

  it("saves Selestial's own labelled test with no email and no prospect, and removes only those", async () => {
    const t = start();
    expect(await t.mutation(api.waitlist.join, answers({ email: "Owner+turnstile-test@selestial.io" }) as never)).toEqual({ status: "saved", already: false });
    await settle(t);
    expect(mockEmailOutbox).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("prospects").collect())).toHaveLength(0);
    await t.mutation(api.waitlist.join, answers({ email: "dana+turnstile-test@example.com", visitorKey: "visitor-2" }) as never);
    await settle(t);
    expect(mockEmailOutbox).toHaveLength(1);
    expect(await t.mutation(internal.waitlist.removeControlledTests, {})).toEqual({ removed: 1 });
    expect((await entries(t)).map((row) => row.email)).toEqual(["dana+turnstile-test@example.com"]);
  });

  it("keeps waitlist consent apart from marketing and texts, which are only what the person chose", async () => {
    const t = start();
    await t.mutation(api.waitlist.join, answers({ sms: true }) as never);
    let [row] = await entries(t);
    expect(row.consent.waitlistAt).toBeDefined();
    expect(row.consent.marketingAt).toBeUndefined();
    // Texts need a number as well as the box.
    expect(row.consent.smsAt).toBeUndefined();
    await t.mutation(api.waitlist.join, answers({ marketing: true, sms: true, phone: "+1 (512) 555-0100", visitorKey: "visitor-2" }) as never);
    [row] = await entries(t);
    expect(row.consent.marketingAt).toBeDefined();
    expect(row.consent.smsAt).toBeDefined();
    expect(row.consent.wording).toMatch(/Expand's availability/);
    await t.mutation(api.waitlist.join, answers({ visitorKey: "visitor-3" }) as never);
    [row] = await entries(t);
    expect(row.consent.marketingAt).toBeUndefined();
  });

  it("files the entry under a Growth prospect without starting any journey, and emails one confirmation", async () => {
    const t = start();
    await t.mutation(api.waitlist.join, answers() as never);
    await settle(t);
    const [row] = await entries(t);
    const prospect = await t.run(async (ctx) => (await ctx.db.get(row.prospectId!))!);
    expect(prospect).toMatchObject({ email: "dana@example.com", company: "Rivera Cleaning Group" });
    expect(prospect.tags).toContain("waitlist:expand");
    expect(await t.run((ctx) => ctx.db.query("growthEnrollments").collect())).toEqual([]);
    expect(row.confirmation?.state).toBe("sent");
    expect(mockEmailOutbox).toHaveLength(1);
    expect(mockEmailOutbox[0]).toMatchObject({ to: "dana@example.com", subject: "You’re on the Expand waitlist" });
    expect(mockEmailOutbox[0].text).toContain("You’re on the list.");
    expect(mockEmailOutbox[0].text).toContain("We’ll keep you updated as Selestial becomes available for businesses operating at your scale.");
    expect(mockEmailOutbox[0].text).not.toMatch(/\$\d/);
    // A repeat request sends no second confirmation.
    await t.mutation(api.waitlist.join, answers({ visitorKey: "visitor-2" }) as never);
    await settle(t);
    expect(mockEmailOutbox).toHaveLength(1);
  });

  it("slows down a flood from one visitor", async () => {
    const t = start();
    for (let i = 0; i < 5; i += 1) expect((await t.mutation(api.waitlist.join, answers({ email: `owner${i}@example.com` }) as never)).status).toBe("saved");
    expect(await t.mutation(api.waitlist.join, answers({ email: "owner9@example.com" }) as never)).toEqual({ status: "limited" });
  });

  it("lets a signed-in Owner or Manager join with what Selestial knows, and every member sees it on any device", async () => {
    const t = start();
    const owner = await company(t, "owner-w", "Willow Cleaning");
    const manager = await addMember(t, owner.as, owner.companyId, "mgr", "manager");
    const office = await addMember(t, owner.as, owner.companyId, "office", "office");
    expect(await refusal(office.mutation(api.waitlist.joinFromApp, { companyId: owner.companyId, plan: "expand", reasons: ["service_quality"] }))).toMatch(/not allowed|permission/i);
    expect(await manager.mutation(api.waitlist.joinFromApp, { companyId: owner.companyId, plan: "expand", reasons: ["service_quality"], source: "agent:quality" })).toEqual({ already: false });
    const [row] = await entries(t);
    expect(row).toMatchObject({ companyId: owner.companyId, email: "mgr@example.com", companyName: "Willow Cleaning", platform: "selestial", teamSize: "1_4", locations: "1", source: "app:agent:quality" });
    expect(await office.query(api.waitlist.mine, { companyId: owner.companyId })).toEqual([{ plan: "expand", joinedAt: row.createdAt, invited: false, converted: false }]);
  });

  it("lets staff review, invite and track the entry; the invitation opens Expand to that company alone", async () => {
    const t = start();
    const invited = await company(t, "dana", "Rivera Cleaning Group");
    await t.mutation(api.waitlist.join, answers({ email: "dana@example.com" }) as never);
    await staffWith(t, ADMIN, ["billing.adjust"]);
    const staff = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
    const owner = await company(t, "owner-z", "Zulu Cleaning");
    expect(await refusal(owner.as.query(api.waitlist.entries, {}))).toMatch(/not found/i);
    const list = await staff.query(api.waitlist.entries, { plan: "expand", minTeamSize: "15_29" });
    expect(list.entries).toHaveLength(1);
    expect(list.entries[0]).toMatchObject({ companyName: "Rivera Cleaning Group", teamSize: "30–74 cleaners", reasons: ["Expand into new locations", "Manage a larger workforce"], qualification: "new" });
    expect(list.counts).toMatchObject({ expand: 1, enterprise: 0 });
    const entryId = list.entries[0].id;
    await staff.mutation(api.waitlist.review, { entryId, contacted: true, note: "Two new territories in spring." });
    expect((await staff.query(api.waitlist.entries, {})).entries[0]).toMatchObject({ qualification: "contacted", notes: [{ text: "Two new territories in spring." }] });

    await staff.mutation(api.subscriptions.setRelease, { plan: "expand", state: "invitation_only", reason: "First waitlist invitations", expandEconomicsReviewed: true });
    expect(await refusal(invited.as.mutation(api.billing.startPlanChange, { companyId: invited.companyId, plan: "expand" }))).toMatch(/invitation only/);
    expect(await staff.mutation(api.waitlist.invite, { entryId })).toEqual({ companyId: invited.companyId });
    await invited.as.mutation(api.billing.startPlanChange, { companyId: invited.companyId, plan: "expand" });
    expect(await refusal(owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "expand" }))).toMatch(/invitation only/);

    // Billing reports the plan: the entry is converted.
    billing.seed(invited.companyId, { plan: "expand" });
    await sync(t, invited.companyId);
    const [row] = await entries(t);
    expect(row.conversion).toMatchObject({ companyId: invited.companyId, plan: "expand" });
    expect(row.invitation.state).toBe("accepted");
  });
});
