/**
 * @vitest-environment edge-runtime
 *
 * The two notes about being paid (convex/payTexts.ts), a job's split, a person's year, and what a contractor sees of their own
 * pay (convex/lib/finance/ownPay.ts). Stripe is replaced; every message goes through the real sending policy.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AFTER, approveAll, DAY, HOUR, runDue, worked } from "../tests/achHarness";
import { connectCompany, type ConnectCompany } from "../tests/connectPayHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { NOT_ALLOWED } from "./lib/errors";
import { addMember, refusal } from "../tests/harness";

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => {
  vi.useFakeTimers({ now: AFTER, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.stubEnv("CONNECT_PAY_COMPANIES", "");
  vi.stubEnv("ACTION_LINK_SECRET", "test-link-secret-that-is-long-enough-to-use");
  vi.stubEnv("LINK_ORIGIN", "https://link.selestial.test");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

/** What went to a contractor. The Owner's own notices are something else. */
const messages = async (s: ConnectCompany) => (await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((m) => m.cleanerId !== undefined);
const today = () => new Date(Date.now()).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const links = (s: ConnectCompany) => s.t.run((ctx) => ctx.db.query("portalLinks").collect());
const portalToken = (s: ConnectCompany, cleanerId: Id<"cleaners">, unlocked = true) => s.t.run(async (ctx) => {
  const { issuePortalLink, portalTokenFor } = await import("./lib/cleaners/portal");
  const link = (await issuePortalLink(ctx, { companyId: s.companyId, holder: { cleanerId }, purpose: "portal", expiresAt: Date.now() + 30 * DAY, issuedBy: { kind: "system" }, actor: { kind: "system" } }))!;
  if (unlocked) await ctx.db.patch(link._id, { verifiedUntil: Date.now() + HOUR / 2 });
  return (await portalTokenFor((await ctx.db.get(link._id))!))!;
});

describe("the link to set up a bank", () => {
  it("is previewed, sent once however often it is pressed, and keeps the link they already have", async () => {
    const s = await connectCompany({ payees: false });
    const about = { kind: "bank" as const, cleanerId: s.ana };
    const seen = await s.as.query(api.payTexts.preview, { companyId: s.companyId, about, channel: "sms" });
    expect(seen.preview).toContain("[private link]");
    expect(seen.preview).toMatch(/under Pay/);
    const args = { companyId: s.companyId, about, channel: "sms" as const, bindsTo: seen.bindsTo, clientKey: "press-1" };
    await s.as.mutation(api.payTexts.send, args);
    await s.as.mutation(api.payTexts.send, args);
    const sent = await messages(s);
    expect(sent).toHaveLength(1);
    // The link itself is never kept with the message.
    expect(sent[0]).toMatchObject({ purpose: "portal_invitation", cleanerId: s.ana, body: expect.stringContaining("{link}") });
    expect(await links(s)).toHaveLength(1);
    await s.as.mutation(api.payTexts.send, { ...args, clientKey: "press-2" });
    expect((await links(s)).filter((l) => l.revokedAt === undefined)).toHaveLength(1);
    expect(await links(s)).toHaveLength(1);
  });

  it("isn't sent to someone who is set up, to an employee, where transfers aren't open, or when the words changed", async () => {
    const s = await connectCompany();
    const problem = async (cleanerId: Id<"cleaners">) => (await s.as.query(api.payTexts.preview, { companyId: s.companyId, about: { kind: "bank", cleanerId }, channel: "sms" })).problem;
    expect(await problem(s.ana)).toMatch(/already set up/);
    await s.t.run((ctx) => ctx.db.patch(s.ben, { engagement: "employee" }));
    expect(await problem(s.ben)).toMatch(/Only a contractor/);
    const fresh = await connectCompany({ payees: false });
    const about = { kind: "bank" as const, cleanerId: fresh.ana };
    expect(await refusal(fresh.as.mutation(api.payTexts.send, { companyId: fresh.companyId, about, channel: "sms", bindsTo: "something-else", clientKey: "k" }))).toMatch(/changed since you reviewed/);
    vi.stubEnv("CONNECT_PAY_COMPANIES", "nobody");
    expect((await fresh.as.query(api.payTexts.preview, { companyId: fresh.companyId, about, channel: "sms" })).problem).toMatch(/aren't open/);
    expect(await messages(fresh)).toHaveLength(0);
  });
});

describe("asking whether a payment arrived", () => {
  it("only once it was sent, changes no pay, and is the Owner's to send", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    const [first] = await s.t.run((ctx) => ctx.db.query("teamPayments").collect());
    const ask = () => s.as.query(api.payTexts.preview, { companyId: s.companyId, about: { kind: "receipt", paymentId: first._id }, channel: "sms" });
    expect((await ask()).problem).toMatch(/hasn't been sent yet/);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    const seen = await ask();
    expect(seen.preview).toMatch(/we sent you \$350\.00 on /);
    await s.as.mutation(api.payTexts.send, { companyId: s.companyId, about: { kind: "receipt", paymentId: first._id }, channel: "sms", bindsTo: seen.bindsTo, clientKey: "ask-1" });
    expect((await messages(s)).map((m) => m.purpose)).toEqual(["earnings_statement"]);
    expect((await s.t.run((ctx) => ctx.db.get(first._id)))!.status).toBe("started");
    await s.as.mutation(api.teamPay.confirmPaid, { companyId: s.companyId, paymentId: first._id, paidOn: today(), confirmedPaid: true });
    expect((await ask()).problem).toMatch(/already confirmed/);
    const manager = await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    expect(await refusal(manager.query(api.payTexts.preview, { companyId: s.companyId, about: { kind: "bank", cleanerId: s.ana }, channel: "sms" }))).toBe(NOT_ALLOWED);
  });
});

describe("a job's split and a person's year", () => {
  it("adds the price and tip up to the crew's pay and what the company keeps, and says nothing without a price", async () => {
    const s = await connectCompany();
    const [row] = (await s.as.query(api.teamPay.overview, { companyId: s.companyId, filter: "all" })).rows.filter((r) => r.cleanerId === s.ana);
    const priced = 60_000;
    await s.t.run((ctx) => ctx.db.patch(row.jobId, { priceCents: priced }));
    const before = (await s.as.query(api.teamPay.earning, { companyId: s.companyId, earningId: row.id })).split!;
    expect(before.crew).toEqual([{ earningId: row.id, name: expect.any(String), cents: row.totalCents }]);
    expect(before.keepCents).toBe(priced + before.tipCents - row.totalCents!);
    await s.t.run((ctx) => ctx.db.patch(row.jobId, { priceCents: undefined }));
    expect((await s.as.query(api.teamPay.earning, { companyId: s.companyId, earningId: row.id })).split).toBeNull();
    const person = await s.as.query(api.teamPay.cleaner, { companyId: s.companyId, cleanerId: s.ana });
    expect(person.yearCents).toBe(person.rows.filter((r) => ["approved", "payment_started", "paid"].includes(r.status)).reduce((sum, r) => sum + r.totalCents!, 0));
  });
});

describe("a contractor's own pay", () => {
  it("shows what is on its way with an estimate, what is agreed, and what the office confirmed, and never someone else's", async () => {
    const s = await connectCompany();
    const token = await portalToken(s, s.ana);
    const see = async () => {
      const seen = await s.t.query(api.portal.earnings, { token, asOf: Date.now() });
      return seen && !seen.locked ? seen.pay! : null;
    };
    expect(await see()).toMatchObject({ onTheWayCents: 0, arrivesOn: null, approvedCents: 35_000, totalCents: 35_000, lines: [{ kind: "job", state: "approved", cents: 35_000 }] });
    const { batchId } = await s.approve();
    await runDue(s.t);
    expect(await see()).toMatchObject({ onTheWayCents: 35_000, arrivesOn: "2027-03-17", approvedCents: 0, lines: [{ state: "on_the_way", cents: 35_000 }] });
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    const [mine] = (await s.t.run((ctx) => ctx.db.query("teamPayments").collect())).filter((p) => p.cleanerId === s.ana);
    await s.as.mutation(api.teamPay.confirmPaid, { companyId: s.companyId, paymentId: mine._id, paidOn: today(), confirmedPaid: true });
    // A new job waits for the office's review: it is listed, and not counted as money until it is agreed.
    await worked(s.t, s.as, s.companyId, s.ana, 21_000);
    await s.as.mutation(api.teamPay.refresh, { companyId: s.companyId });
    await s.t.run(async (ctx) => { const link = (await ctx.db.query("portalLinks").collect()).at(-1)!; await ctx.db.patch(link._id, { verifiedUntil: Date.now() + HOUR / 2 }); });
    const after = (await see())!;
    expect(after.lines.map((l) => [l.kind, l.state, l.cents])).toEqual([["payment", "paid", 35_000], ["job", "reviewing", 21_000]]);
    expect(after.totalCents).toBe(35_000);
    await approveAll(s.as, s.companyId);
    expect(await see()).toMatchObject({ approvedCents: 21_000, totalCents: 56_000 });
    expect(JSON.stringify(await see())).not.toMatch(/23,?000|Ben/);
  });

  it("stays shut without the code", async () => {
    const s = await connectCompany();
    expect(await s.t.query(api.portal.earnings, { token: await portalToken(s, s.ana, false), asOf: Date.now() })).toEqual({ locked: true });
  });
});
