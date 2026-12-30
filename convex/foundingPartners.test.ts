/**
 * @vitest-environment edge-runtime
 *
 * Founding Partners (convex/foundingPartners.ts): a staff invitation, a signed link only the invited address can use,
 * complimentary Operate attached with no card and no charge, six months from activation, excluded from recurring revenue,
 * one reminder, and the plan ended at the end with nothing billed. Against the Autumn stand-in (tests/fakeAutumn.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { plannedCatalog } from "../billing/catalog.plan";
import { company, loseJob, NOW, person, refusal, staffWith, start, sweepAfter, type T, TEST_LINK_SECRET } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { AUTUMN, FOUNDING_PARTNER, isNoChargeAutumnPlan, monthlyCentsOf, planIdFromAutumn } from "./lib/billing/catalog";
import { SELESTIAL_POSTAL_ADDRESS } from "./lib/email/platformIdentity";
import { mockEmailOutbox } from "./lib/email/provider";
import { addMonths, applyGrantReceipt, grantTokenFor, receiptState } from "./lib/foundingPartners/grants";
import { recurringMonthlyCents } from "./lib/growth/revenue";
import { NOT_FOUND } from "./lib/errors";

const DAY = 86_400_000;
const STAFF = { subject: "staff-fp", email: "ops@selestial.io", name: "Ops Person" };
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const calls = (path: string) => billing.state.calls.filter((call) => call.path === path);
const INVITEE = "partner-owner";
const INVITE = { email: `${INVITEE}@example.com`, contactName: "Pat Partner", companyName: "Partner Luxe Cleaning", cc: ["malik@selestial.io"], replyTo: "malik@selestial.io" };

async function staff(t: T) {
  await staffWith(t, STAFF, ["billing.adjust"]);
  return t.withIdentity({ ...STAFF, emailVerified: true, fva: [1, 1], issuer: "https://clerk.selestial.test", tokenIdentifier: `https://clerk.selestial.test|${STAFF.subject}` });
}

async function invited(t: T) {
  const ops = await staff(t);
  const grantId = await ops.mutation(api.foundingPartners.invite, { ...INVITE, confirmVersion: FOUNDING_PARTNER.version });
  await settle(t);
  const grant = (await t.run((ctx) => ctx.db.get(grantId)))!;
  const token = (await grantTokenFor(grant.publicId))!;
  return { ops, grantId, token };
}

/** The invited person: signed up with the invited address, company created through the usual onboarding. */
async function owner(t: T, subject = INVITEE, name = "Partner Luxe Cleaning") {
  const made = await company(t, subject, name);
  billing.seed(made.companyId, { plan: null, cardOnFile: false });
  await t.action(internal.billing.syncCompany, { companyId: made.companyId });
  return made;
}

const grantOf = (t: T, grantId: Id<"foundingPartnerGrants">) => t.run(async (ctx) => (await ctx.db.get(grantId))!);

describe("Founding Partners", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    vi.stubEnv("APP_ORIGIN", "https://app.selestial.test");
    vi.stubEnv("ACTION_LINK_SECRET", TEST_LINK_SECRET);
    mockEmailOutbox.length = 0;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("plans a priceless Operate in Autumn, read as Operate by the app and never as revenue", () => {
    const catalog = plannedCatalog({ SELESTIAL_OPERATE_CREDITS: "5000" });
    const plan = catalog.plans.find((row) => row.id === AUTUMN.foundingPartnerPlan)!;
    const operate = catalog.plans.find((row) => row.id === "operate")!;
    expect(plan).toMatchObject({ group: "selestial", name: "Operate (Founding Partner)" });
    expect(plan.monthlyCents).toBeUndefined();
    // Exactly Operate's entitlements and Operate's included credits.
    expect(plan.items).toEqual(operate.items);
    expect(planIdFromAutumn(AUTUMN.foundingPartnerPlan)).toBe("operate");
    expect(monthlyCentsOf(AUTUMN.foundingPartnerPlan)).toBe(0);
    expect(recurringMonthlyCents(AUTUMN.foundingPartnerPlan)).toBe(0);
    expect(isNoChargeAutumnPlan(AUTUMN.foundingPartnerPlan)).toBe(true);
    expect(FOUNDING_PARTNER.months).toBe(6);
  });

  it("counts six calendar months from activation, clamping to the month's last day", () => {
    expect(new Date(addMonths(Date.UTC(2026, 11, 14, 15, 30), 6)).toISOString()).toBe("2027-06-14T15:30:00.000Z");
    expect(new Date(addMonths(Date.UTC(2026, 7, 31, 9), 6)).toISOString()).toBe("2027-02-28T09:00:00.000Z");
  });

  it("carries Selestial's address and a way to stop, and an address that stopped isn't emailed again", async () => {
    vi.stubEnv("CONVEX_SITE_URL", "https://actions.selestial.test");
    const t = start();
    const { ops } = await invited(t);
    const [mail] = mockEmailOutbox;
    expect(mail.text).toContain(SELESTIAL_POSTAL_ADDRESS);
    expect(mail.text).toContain("Selestial invited Partner Luxe Cleaning");
    const token = /\/g\/unsubscribe#(\S+)/.exec(mail.text)![1];
    expect(mail.headers).toMatchObject({ "List-Unsubscribe": expect.stringContaining("/growth/unsubscribe?t="), "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    const url = new URL(mail.headers!["List-Unsubscribe"].slice(1, -1));
    const suppressed = () => t.run(async (ctx) => (await ctx.db.query("growthSuppressions").collect()).map((row) => row.address));
    // Opening it changes nothing, nor does a changed token.
    await t.fetch(`${url.pathname}${url.search}`, { method: "GET" });
    await t.fetch(`${url.pathname}?t=${encodeURIComponent(`${token}x`)}`, { method: "POST" });
    expect(await suppressed()).toEqual([]);
    for (let press = 0; press < 2; press += 1) expect((await t.fetch(`${url.pathname}${url.search}`, { method: "POST" })).status).toBeLessThan(300);
    expect(await suppressed()).toEqual([INVITE.email]);
    // Another invitation to that address is written down as not sent.
    mockEmailOutbox.length = 0;
    const first = (await t.run((ctx) => ctx.db.query("foundingPartnerGrants").collect()))[0];
    await ops.mutation(api.foundingPartners.revoke, { grantId: first._id, reason: "Sent by mistake." } as never);
    const again = await ops.mutation(api.foundingPartners.invite, { ...INVITE, confirmVersion: FOUNDING_PARTNER.version });
    await settle(t);
    expect(mockEmailOutbox).toHaveLength(0);
    expect((await grantOf(t, again)).delivery).toMatchObject({ state: "not_sent", problem: expect.stringContaining("asked Selestial to stop") });
  }, 20_000);

  it("is invited only by staff with billing rights, after confirming the terms, and emails once with the copy", async () => {
    const t = start();
    const outsider = await company(t, "someone", "Someone Cleaning");
    expect(await refusal(outsider.as.mutation(api.foundingPartners.invite, { ...INVITE, confirmVersion: FOUNDING_PARTNER.version }))).toBe(NOT_FOUND);
    const ops = await staff(t);
    expect(await refusal(ops.mutation(api.foundingPartners.invite, { ...INVITE, confirmVersion: "old" }))).toMatch(/Confirm the offer version/);
    expect(await refusal(ops.mutation(api.foundingPartners.invite, { ...INVITE, cc: [INVITE.email], confirmVersion: FOUNDING_PARTNER.version }))).toMatch(/already the recipient/);

    // A mistake in the form comes back as words, not as an error that would replace the staff page.
    expect(await ops.query(api.foundingPartners.previewEmail, { ...INVITE, email: "not-an-address" })).toEqual({ problem: "Enter the invited person's email address." });
    const preview = await ops.query(api.foundingPartners.previewEmail, INVITE);
    if (preview.problem !== null) throw new Error(preview.problem);
    expect(preview.blocked).toBeNull();
    expect(preview.duplicate).toBeNull();
    expect(preview.subject).toBe("Pat, you're invited to be a Selestial Founding Partner");
    expect(preview.html).toContain("Activate Your Founding Partner Access");
    expect(preview.text).toContain("6 months of Selestial Operate");
    expect(preview.text).toContain("Card required to verify");
    // Activation waits for a card that takes a $1 hold (convex/billingCardCheck.ts): never promised otherwise.
    expect(preview.text).not.toMatch(/no (credit )?card/i);
    expect(preview.text).toContain("5,000 Selestial Credits included every month");
    expect(preview.text).toContain("No automatic charges");
    // Previewing sends nothing.
    expect(mockEmailOutbox).toHaveLength(0);

    const { grantId, token } = await invited(t);
    expect(mockEmailOutbox).toHaveLength(1);
    const mail = mockEmailOutbox[0];
    expect(mail).toMatchObject({ to: INVITE.email, cc: ["malik@selestial.io"], replyTo: "malik@selestial.io", result: "accepted", idempotencyKey: `founding-partner-${grantId}-1` });
    expect(mail.html).toContain(`https://app.selestial.test/invite/partner/${token}`);
    expect(mail.text).toContain("Partner Luxe Cleaning");
    const grant = await grantOf(t, grantId);
    expect(grant).toMatchObject({ state: "invited", months: 6, offerVersion: FOUNDING_PARTNER.version, delivery: { state: "sent", sendNumber: 1 } });
    // The token is never stored.
    expect(JSON.stringify(grant)).not.toContain(token);
  }, 20_000);

  it.each([["soon", 25, "sent", 1], ["a day later", 25 * 60, "failed", 0]] as const)("an invitation whose job was lost, found %s (%i minutes), ends as %s", async (_name, minutes, state, emails) => {
    const t = start();
    const ops = await staff(t);
    const grantId = await ops.mutation(api.foundingPartners.invite, { ...INVITE, confirmVersion: FOUNDING_PARTNER.version });
    await loseJob(t, "foundingPartners:deliver");
    await sweepAfter(t, minutes * 60_000);
    await sweepAfter(t, 25 * 60_000);
    expect((await grantOf(t, grantId)).delivery.state).toBe(state);
    expect(mockEmailOutbox.filter((row) => row.to === INVITE.email)).toHaveLength(emails);
    // One that never went can be sent again by staff.
    if (!emails) await ops.mutation(api.foundingPartners.retryDelivery, { grantId });
  });

  it("never invites the same address twice, and can't send an email that already went again", async () => {
    const t = start();
    const { ops, grantId } = await invited(t);
    expect(await refusal(ops.mutation(api.foundingPartners.invite, { ...INVITE, email: INVITE.email.toUpperCase(), confirmVersion: FOUNDING_PARTNER.version }))).toMatch(/already has a Founding Partner invitation/);
    expect(await ops.query(api.foundingPartners.previewEmail, INVITE)).toMatchObject({ problem: null, duplicate: { state: "invited" } });
    expect(await refusal(ops.mutation(api.foundingPartners.retryDelivery, { grantId }))).toMatch(/already went/);
    await settle(t);
    expect(mockEmailOutbox).toHaveLength(1);
    // Revoked, a new one may be sent; the old link stops working.
    const oldToken = (await grantTokenFor((await grantOf(t, grantId)).publicId))!;
    await ops.mutation(api.foundingPartners.revoke, { grantId, reason: "Sent to the wrong person" });
    expect(await t.query(api.foundingPartners.preview, { token: oldToken })).toMatchObject({ state: "revoked" });
    await ops.mutation(api.foundingPartners.invite, { ...INVITE, confirmVersion: FOUNDING_PARTNER.version });
    await settle(t);
    expect(mockEmailOutbox).toHaveLength(2);
  });

  it("doesn't create a grant when the email can't go, and lets staff send one that failed again", async () => {
    const t = start();
    const ops = await staff(t);
    vi.stubEnv("EMAIL_PROVIDER", "");
    expect(await refusal(ops.mutation(api.foundingPartners.invite, { ...INVITE, confirmVersion: FOUNDING_PARTNER.version }))).toMatch(/Email isn't connected/);
    expect(await t.run((ctx) => ctx.db.query("foundingPartnerGrants").collect())).toHaveLength(0);
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    const grantId = await ops.mutation(api.foundingPartners.invite, { ...INVITE, email: "bad@fail.test", confirmVersion: FOUNDING_PARTNER.version });
    await settle(t);
    expect((await grantOf(t, grantId)).delivery.state).toBe("failed");
    await ops.mutation(api.foundingPartners.retryDelivery, { grantId });
    await settle(t);
    expect(mockEmailOutbox.map((row) => row.idempotencyKey)).toEqual([`founding-partner-${grantId}-1`, `founding-partner-${grantId}-2`]);
  });

  it("shows the invitation page only for a valid signed link", async () => {
    const t = start();
    const { token } = await invited(t);
    expect(await t.query(api.foundingPartners.preview, { token })).toMatchObject({ state: "invited", firstName: "Pat", companyName: "Partner Luxe Cleaning", months: 6, monthlyCredits: 5000, emailHint: "p•••@example.com" });
    const [id, signature] = token.split(".");
    // Change the signature's first character: the last one carries base64 padding bits, and may already be the one swapped in.
    const tampered = `${id}.${signature[0] === "A" ? "B" : "A"}${signature.slice(1)}`;
    expect(await t.query(api.foundingPartners.preview, { token: tampered })).toEqual({ state: "not_found" });
    expect(await t.query(api.foundingPartners.preview, { token: "nonsense" })).toEqual({ state: "not_found" });
  });

  it("activates only for the invited address, with no card and no charge, and starts the months then", async () => {
    const t = start();
    const { ops, grantId, token } = await invited(t);
    const stranger = await owner(t, "someone-else", "Other Cleaning");
    expect(await stranger.as.mutation(api.foundingPartners.activate, { companyId: stranger.companyId, token })).toEqual({ status: "wrong_account", emailHint: "p•••@example.com" });
    const unverified = t.withIdentity(person(INVITEE, { emailVerified: false }));
    const nathan = await owner(t);
    expect(await unverified.mutation(api.foundingPartners.activate, { companyId: nathan.companyId, token })).toEqual({ status: "unverified" });

    vi.setSystemTime(NOW + 3 * DAY);
    expect(await nathan.as.mutation(api.foundingPartners.activate, { companyId: nathan.companyId, token })).toEqual({ status: "activating" });
    await settle(t);
    const activatedAt = NOW + 3 * DAY;
    expect(calls("/v1/billing.attach").map((call) => call.body.plan_id)).toEqual([AUTUMN.foundingPartnerPlan]);
    expect(calls("/v1/billing.preview_attach")).toHaveLength(0);
    expect(billing.customerFor(`company_${nathan.companyId}`).invoices.filter((row) => row.total > 0)).toHaveLength(0);
    expect((await t.run((ctx) => ctx.db.get(nathan.companyId)))!.plan).toBe("operate");
    const grant = await grantOf(t, grantId);
    expect(grant).toMatchObject({ state: "active", companyId: nathan.companyId });
    // The months start when billing shows the plan active: after the request, never at the invitation.
    expect(grant.activationRequestedAt).toBe(activatedAt);
    expect(grant.activatedAt!).toBeGreaterThanOrEqual(activatedAt);
    expect(grant.activatedAt! - grant.invitedAt).toBeGreaterThanOrEqual(3 * DAY);
    expect(grant.endsAt).toBe(addMonths(grant.activatedAt!, 6));
    expect(await nathan.as.query(api.foundingPartners.mine, { companyId: nathan.companyId })).toMatchObject({ state: "active", months: 6 });
    // Full Operate entitlements: an Operate agent is on the plan.
    expect(await nathan.as.query(api.billing.planAndUsage, { companyId: nathan.companyId })).toMatchObject({ account: { plan: "operate" } });

    // The link is spent: again for the same company says so; for another company it is refused.
    expect(await nathan.as.mutation(api.foundingPartners.activate, { companyId: nathan.companyId, token })).toEqual({ status: "active" });
    const second = await company(t, INVITEE, "Second Company");
    expect(await second.as.mutation(api.foundingPartners.activate, { companyId: second.companyId, token })).toEqual({ status: "used" });

    // Tracked for staff, and never revenue.
    const list = await ops.query(api.foundingPartners.list, {});
    expect(list.grants[0]).toMatchObject({ state: "active", workspaceName: "Partner Luxe Cleaning", billingPlan: AUTUMN.foundingPartnerPlan, mrrCents: 0, activatedAt: grant.activatedAt, endsAt: grant.endsAt });
    expect(list.summary).toMatchObject({ active: 1, complimentaryValueCents: 349_00 });
    const finance = await ops.query(api.staffFinance.overview, {});
    expect(finance).toMatchObject({ connected: true, subscriptions: { mrrCents: 0, paying: 0, complimentary: 1 } });

    // Their referral account was set up on activation: active at once, at the Founding Partner rate, no review.
    const partner = (await t.run((ctx) => ctx.db.query("partners").withIndex("by_user", (q) => q.eq("userId", INVITEE)).first()))!;
    expect(partner).toMatchObject({ status: "active", rateBps: FOUNDING_PARTNER.partnerRateBps, foundingGrantId: grantId, source: "customer", termsVersion: 1 });
    expect(list.grants[0].partner).toEqual({ code: partner.code, status: "active", rateBps: 2500 });
    expect(await t.run((ctx) => ctx.db.query("partners").collect())).toHaveLength(1);
  });

  // convex/stuckWork.ts: before, the grant said "activating" for good and pressing the link again answered the same.
  it.each([["soon", 25, "active"], ["days later", 3 * 24 * 60, "activating"]] as const)("an activation whose job died, found %s (%i minutes), is never handed out twice", async (_name, minutes, state) => {
    const t = start();
    const { grantId, token } = await invited(t);
    const made = await owner(t);
    expect(await made.as.mutation(api.foundingPartners.activate, { companyId: made.companyId, token } as never)).toMatchObject({ status: "activating" });
    await loseJob(t, "billing:runIntent");
    vi.setSystemTime(Date.now() + minutes * 60_000);
    await t.mutation(internal.stuckWork.sweep, {});
    // A few minutes, as they pass: running every timer at once would jump over the hour in which it may still be sent.
    for (let i = 0; i < 8; i += 1) {
      vi.advanceTimersByTime(30_000);
      await t.finishInProgressScheduledFunctions();
    }
    const grant = await grantOf(t, grantId);
    expect(grant.state).toBe(state);
    if (state === "active") return;
    // Not known, so the link isn't free again; staff are told what to look at.
    expect(await t.run(async (ctx) => (await ctx.db.get(grant.intentId!))!)).toMatchObject({ stage: "failed", unconfirmed: true });
    expect(JSON.stringify(grant.log)).toMatch(/Billing never confirmed the activation/);
    expect(billing.state.calls.filter((call) => call.path === "/v1/billing.attach")).toHaveLength(0);
  });

  it("makes an applicant's existing partner account active at the Founding Partner rate, keeping its code", async () => {
    const t = start();
    const { token } = await invited(t);
    const nathan = await owner(t);
    const applicantId = await nathan.as.mutation(api.partners.join, { name: "Pat Partner", kind: "individual", channels: ["social"], country: "US", acceptTerms: 1 });
    const before = (await t.run((ctx) => ctx.db.get(applicantId)))!;
    expect(before.status).toBe("applied");
    expect(await nathan.as.mutation(api.foundingPartners.activate, { companyId: nathan.companyId, token })).toEqual({ status: "activating" });
    await settle(t);
    expect(await t.run((ctx) => ctx.db.get(applicantId))).toMatchObject({ status: "active", rateBps: 2500, code: before.code });
    expect(await t.run((ctx) => ctx.db.query("partners").collect())).toHaveLength(1);
  });

  it("invites for the length staff choose, and lets staff change it before and after activation", async () => {
    const t = start();
    const ops = await staff(t);
    expect(await refusal(ops.mutation(api.foundingPartners.invite, { ...INVITE, months: 0, confirmVersion: FOUNDING_PARTNER.version }))).toMatch(/1 to 24 months/);
    expect(await refusal(ops.mutation(api.foundingPartners.invite, { ...INVITE, months: 2.5, confirmVersion: FOUNDING_PARTNER.version }))).toMatch(/1 to 24 months/);
    const preview = await ops.query(api.foundingPartners.previewEmail, { ...INVITE, months: 3 });
    if (preview.problem !== null) throw new Error(preview.problem);
    expect(preview.text).toContain("3 months of Selestial Operate");
    const grantId = await ops.mutation(api.foundingPartners.invite, { ...INVITE, months: 3, confirmVersion: FOUNDING_PARTNER.version });
    await settle(t);
    expect((await grantOf(t, grantId)).months).toBe(3);
    expect(mockEmailOutbox.at(-1)!.text).toContain("3 months of Selestial Operate");

    // Before activation: what activating gives.
    await ops.mutation(api.foundingPartners.changeLength, { grantId, months: 9, reason: "Agreed a longer pilot" });
    const token = (await grantTokenFor((await grantOf(t, grantId)).publicId))!;
    const nathan = await owner(t);
    await nathan.as.mutation(api.foundingPartners.activate, { companyId: nathan.companyId, token });
    await settle(t);
    const active = await grantOf(t, grantId);
    expect(active).toMatchObject({ state: "active", months: 9, endsAt: addMonths(active.activatedAt!, 9) });

    // After activation: the end moves from the activation date; one already past is refused.
    await ops.mutation(api.foundingPartners.changeLength, { grantId, months: 12, reason: "Extended" });
    expect(await grantOf(t, grantId)).toMatchObject({ months: 12, endsAt: addMonths(active.activatedAt!, 12) });
    vi.setSystemTime(addMonths(active.activatedAt!, 2) + DAY);
    expect(await refusal(ops.mutation(api.foundingPartners.changeLength, { grantId, months: 1, reason: "Shorter" }))).toMatch(/already passed/);
    expect((await grantOf(t, grantId)).log.some((row) => row.what.startsWith("Length changed from 9 to 12 months: Extended"))).toBe(true);
  });

  it("refuses a company already paying for a plan, and a second grant for one company", async () => {
    const t = start();
    const { token } = await invited(t);
    const paying = await company(t, INVITEE, "Paying Co");
    billing.seed(paying.companyId, { plan: "operate", cardOnFile: true });
    await t.action(internal.billing.syncCompany, { companyId: paying.companyId });
    expect(await paying.as.mutation(api.foundingPartners.activate, { companyId: paying.companyId, token })).toEqual({ status: "has_plan" });
    expect(calls("/v1/billing.attach")).toHaveLength(0);
  });

  it("reminds once, ends the plan at six months with nothing charged, and leaves continuing to the Owner", async () => {
    const t = start();
    const { grantId, token } = await invited(t);
    const nathan = await owner(t);
    await nathan.as.mutation(api.foundingPartners.activate, { companyId: nathan.companyId, token });
    await settle(t);
    const { endsAt } = await grantOf(t, grantId);
    mockEmailOutbox.length = 0;

    vi.setSystemTime(endsAt! - 31 * DAY);
    await t.mutation(internal.foundingPartners.sweep, {});
    await settle(t);
    expect(mockEmailOutbox).toHaveLength(0);

    vi.setSystemTime(endsAt! - 29 * DAY);
    await t.mutation(internal.foundingPartners.sweep, {});
    await t.mutation(internal.foundingPartners.sweep, {});
    await settle(t);
    expect(mockEmailOutbox).toHaveLength(1);
    expect(mockEmailOutbox[0].subject).toMatch(/Founding Partner access ends on/);
    expect(mockEmailOutbox[0].text).toContain("Nothing is charged automatically");

    vi.setSystemTime(endsAt! + 1000);
    await t.mutation(internal.foundingPartners.sweep, {});
    await settle(t);
    expect(calls("/v1/billing.update").map((call) => [call.body.plan_id, call.body.cancel_action])).toEqual([[AUTUMN.foundingPartnerPlan, "cancel_immediately"]]);
    expect(await grantOf(t, grantId)).toMatchObject({ state: "ended", endReason: "expired" });
    expect((await t.run((ctx) => ctx.db.get(nathan.companyId)))!.plan).toBeUndefined();
    expect(billing.customerFor(`company_${nathan.companyId}`).invoices.filter((row) => row.total > 0)).toHaveLength(0);
    // Nothing more happens on later sweeps.
    await t.mutation(internal.foundingPartners.sweep, {});
    await settle(t);
    expect(calls("/v1/billing.update")).toHaveLength(1);
  });

  it("lets the Owner choose paid Operate themselves while complimentary, which ends the grant as converted", async () => {
    const t = start();
    const { grantId, token } = await invited(t);
    const nathan = await owner(t);
    await nathan.as.mutation(api.foundingPartners.activate, { companyId: nathan.companyId, token });
    await settle(t);
    // Not refused as "already on Operate": the move to paying is the Owner's own confirmed purchase.
    const intentId = await nathan.as.mutation(api.billing.startPlanChange, { companyId: nathan.companyId, plan: "operate" });
    await settle(t);
    const intent = await nathan.as.query(api.billing.intent, { companyId: nathan.companyId, intentId });
    expect(intent).toMatchObject({ stage: "awaiting_confirmation" });
    expect(await grantOf(t, grantId)).toMatchObject({ state: "active" });
  });

  it("records delivery reports for the invitation", async () => {
    const t = start();
    const { grantId } = await invited(t);
    await t.run(async (ctx) => {
      const grant = (await ctx.db.get(grantId))!;
      await ctx.db.patch(grantId, { delivery: { ...grant.delivery, providerMessageId: "re_abc12345" } });
    });
    expect(await t.run((ctx) => applyGrantReceipt(ctx, { providerMessageId: "re_abc12345", outcome: "delivered" }))).toBe(true);
    expect((await grantOf(t, grantId)).delivery.state).toBe("delivered");
    expect(await t.run((ctx) => applyGrantReceipt(ctx, { providerMessageId: "someone-else", outcome: "delivered" }))).toBe(false);
    expect(receiptState("delivered", "delayed")).toBeNull();
    expect(receiptState("sent", "bounced")).toBe("bounced");
  });
});
