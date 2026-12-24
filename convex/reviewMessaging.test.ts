/** @vitest-environment edge-runtime */
/**
 * Platform review (P4-025 to P4-029): messaging compliance and member notifications. Held member texts, quiet
 * hours, approval reminder routing, marketing sending hours and marketing email opt-out.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import { addMember, company, HOUR, start } from "../tests/harness";
import { mailingAddress, retentionSetup } from "../tests/retentionHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { requestApproval } from "./lib/approvalQueue";
import { mockEmails, mockNotices } from "./lib/messaging/email";
import { mockOutbox } from "./lib/messaging/provider";
import { notifyMembers } from "./lib/notify/route";

const CODES_FROM = "+18885550100";
const NOTICES_FROM = "+18885550101";
const MANAGER_PHONE = "+15125550177";
const DAY = 24 * 60 * 60 * 1000;

const PLATFORM_ENV = ["PLATFORM_SMS_CODES_FROM", "PLATFORM_SMS_CODES_PROFILE_ID", "PLATFORM_SMS_NOTICES_FROM", "PLATFORM_SMS_NOTICES_PROFILE_ID", "EMAIL_PROVIDER"];

let undo = () => {};
beforeEach(() => {
  undo = dispatchTestEnv();
  process.env.PLATFORM_SMS_CODES_FROM = CODES_FROM;
  process.env.PLATFORM_SMS_CODES_PROFILE_ID = "profile-codes";
  process.env.PLATFORM_SMS_NOTICES_FROM = NOTICES_FROM;
  process.env.PLATFORM_SMS_NOTICES_PROFILE_ID = "profile-notices";
  mockEmails.length = 0;
});
afterEach(() => {
  undo();
  for (const name of PLATFORM_ENV) delete process.env[name];
});

type S = Awaited<ReturnType<typeof setup>>;

/** A manager who confirmed their own phone and turned on approval texts, with quiet hours covering now. */
async function managerWithTexts(s: S) {
  const manager = await addMember(s.t, s.as, s.companyId, "manny", "manager");
  await manager.mutation(api.myPhone.start, { phone: MANAGER_PHONE });
  await flush(s.t);
  const codeText = mockOutbox.find((row) => row.from === CODES_FROM && row.to === MANAGER_PHONE)!;
  await manager.mutation(api.myPhone.confirm, { code: /(\d{6})/.exec(codeText.body)![1] });
  await manager.mutation(api.notifications.setText, { companyId: s.companyId, category: "approvals", on: true });
  await manager.mutation(api.notifications.setTextQuiet, { companyId: s.companyId, start: "00:00", end: "23:59" });
  const memberId = await s.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.email === "manny@example.com")!._id as Id<"members">);
  return { manager, memberId };
}
const noticeTextsTo = (to: string) => mockOutbox.filter((row) => row.from === NOTICES_FROM && row.to === to && row.result === "accepted");

describe("Member notifications by text", () => {
  it("does not text a held notice to a member who was removed from the company before it went", async () => {
    const s = await setup(["Lena"]);
    const { memberId } = await managerWithTexts(s);
    // An agent asks for approval while the manager's text quiet hours are on: the text waits for the morning.
    await s.t.run(async (ctx) => notifyMembers(ctx, { companyId: s.companyId, event: "approval_needed", ref: "approval-1" }));
    await flush(s.t);
    expect(noticeTextsTo(MANAGER_PHONE)).toHaveLength(0);
    // Overnight the Owner removes the manager from the company.
    await s.as.mutation(api.members.remove, { companyId: s.companyId, memberId });
    vi.advanceTimersByTime(DAY);
    await flush(s.t);
    // A person who no longer has access is never told about this company's approvals.
    expect(noticeTextsTo(MANAGER_PHONE).map((row) => row.body)).toEqual([]);
  });

  it("does not text a held notice after the member turned that category's texts off", async () => {
    const s = await setup(["Lena"]);
    const { manager } = await managerWithTexts(s);
    await s.t.run(async (ctx) => notifyMembers(ctx, { companyId: s.companyId, event: "approval_needed", ref: "approval-2" }));
    await flush(s.t);
    await manager.mutation(api.notifications.setText, { companyId: s.companyId, category: "approvals", on: false });
    vi.advanceTimersByTime(DAY);
    await flush(s.t);
    expect(noticeTextsTo(MANAGER_PHONE).map((row) => row.body)).toEqual([]);
  });

  it("does not turn quiet hours with the same start and end into texts at that hour of the night", async () => {
    const s = await setup(["Lena"]);
    const { manager } = await managerWithTexts(s);
    // 11:00 AM on the company's clock (Chicago).
    vi.setSystemTime(Date.UTC(2027, 2, 1, 17, 0));
    // The settings page offers two time inputs and saves whatever they hold, equal or not.
    const refused = await manager.mutation(api.notifications.setTextQuiet, { companyId: s.companyId, start: "22:00", end: "22:00" }).then(
      () => false,
      () => true,
    );
    // Refusing an empty window (as the company's own quiet hours do) is one correct answer; the other is no quiet window.
    if (refused) return;
    await s.t.run(async (ctx) => notifyMembers(ctx, { companyId: s.companyId, event: "approval_needed", ref: "approval-3" }));
    await flush(s.t);
    // Not held until 10 PM: there is no quiet window, so it goes now, at 11 AM.
    expect(noticeTextsTo(MANAGER_PHONE)).toHaveLength(1);
  });
});

describe("Approval reminders follow the approval's routing", () => {
  it("reminds only the people who can decide an Owner-only approval, as the first notice did", async () => {
    process.env.EMAIL_PROVIDER = "mock";
    mockNotices.length = 0;
    const DAYTIME = Date.UTC(2027, 2, 1, 17, 0); // 11:00 AM in Chicago.
    vi.setSystemTime(DAYTIME);
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await addMember(t, owner, companyId, "manny", "manager");
    const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
    await settle();
    mockNotices.length = 0;
    // A refund above the limit is always the Owner's to decide (OWNER_DECIDES).
    await t.run((ctx) => requestApproval(ctx, { companyId, action: "retention.refund_above_limit", summary: "Refund $400 to the Hendersons", reason: "Two missed visits.", decideBy: DAYTIME + 3 * HOUR, authorizes: "Ask the Owner to refund $400." }));
    await settle();
    expect(mockNotices.map((m) => m.to)).toEqual(["owner-a@example.com"]);
    mockNotices.length = 0;
    vi.setSystemTime(DAYTIME + 90 * 60_000);
    await t.mutation(internal.notifications.hourly, {});
    await settle();
    // The reminder goes to the same people: a Manager can't decide it and was never asked.
    expect(mockNotices.map((m) => m.to).sort()).toEqual(["owner-a@example.com"]);
  });
});

describe("Sending hours for marketing", () => {
  it("never sends a marketing text at night just because the person texted the company earlier", async () => {
    const s = await setup(["Lena"]);
    const DANA = "+15550107777";
    await s.as.mutation(api.customers.update, { companyId: s.companyId, customerId: s.place.customerId, phone: DANA });
    const { disclosureId } = await s.as.mutation(api.compliance.addDisclosure, { companyId: s.companyId, channel: "sms", category: "marketing", text: "Yes, text me offers from Alpha Cleaning. Up to 2 a week. Reply STOP to stop." });
    await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: s.place.customerId }, channel: "sms", category: "marketing", status: "granted", source: "web_form", disclosureId, evidence: "Sign-up form." });
    // The Owner turns the company's own quiet hours off. Selestial's floor (no texts 9 PM to 8 AM, recipient's time)
    // is documented as one an owner "can narrow, never widen".
    await s.as.mutation(api.compliance.updateMessaging, { companyId: s.companyId, quietHours: null });
    // 10:00 PM in Austin (Dana's property is in TX).
    vi.setSystemTime(Date.UTC(2027, 2, 2, 4, 0));
    const marketing = () => s.as.query(api.consent.check, { companyId: s.companyId, channel: "sms", to: DANA, recipient: { kind: "customer", id: s.place.customerId }, category: "marketing", origin: "agent" });
    expect(await marketing()).toMatchObject({ ok: false, code: "quiet_hours" });
    // Dana texts the company about something else.
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: DANA, body: "Is my Tuesday visit still on?", receivedAt: Date.now() });
    vi.setSystemTime(Date.UTC(2027, 2, 2, 4, 30));
    // A marketing text is not an answer to her: it still waits for the morning.
    expect(await marketing()).toMatchObject({ ok: false, code: "quiet_hours" });
  });
});

describe("Marketing email opt-out", () => {
  it("gives a Retention return offer (marketing email) a way to unsubscribe", async () => {
    const s = await retentionSetup();
    await s.completed({});
    const customer = await s.t.run(async (ctx) => (await ctx.db.get(s.place.customerId))!);
    await s.as.mutation(api.clients.setRelationship, { companyId: s.companyId, customerId: s.place.customerId, expectedRevision: customer.revision ?? 0, relationship: "former", note: "Moved to a smaller place." });
    await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: s.place.customerId }, channel: "email", category: "marketing", status: "granted", source: "web_form", evidence: "Newsletter form." });
    await s.as.mutation(api.customers.update, { companyId: s.companyId, customerId: s.place.customerId, email: "dana@example.com" });
    await s.t.run(async (ctx) => ctx.db.patch(s.place.customerId, { communication: { preferredChannel: "email" } }));
    process.env.EMAIL_PROVIDER = "mock";
    await mailingAddress(s.t, s.companyId);
    await s.t.run(async (ctx) => {
      const profile = (await ctx.db.query("complianceProfiles").collect()).find((row) => row.companyId === s.companyId)!;
      await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, emailFromAddress: "hello@alpha.example" } });
    });
    const offer = await s.as.mutation(api.retentionAgent.prepareReturnOffer, { companyId: s.companyId, customerId: s.place.customerId, body: "Hi Dana, we now serve smaller homes with a shorter visit. Would that suit your new place?", reason: "They left because they moved." });
    expect(offer).toMatchObject({ ok: true });
    await s.approveAll();
    const sent = mockEmails.filter((row) => row.to === "dana@example.com" && row.result === "accepted");
    expect(sent).toHaveLength(1);
    // Commercial email must carry a working opt-out: a link in the message or a List-Unsubscribe header.
    const everything = [sent[0].text, sent[0].html ?? "", JSON.stringify(sent[0].headers ?? {})].join("\n");
    expect(everything).toMatch(/unsubscribe|opt[ -]?out/i);
  });
});
