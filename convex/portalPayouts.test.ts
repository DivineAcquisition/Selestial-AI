import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AFTER, DAY, HOUR, runDue } from "../tests/achHarness";
import { connectCompany, type ConnectCompany } from "../tests/connectPayHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => { vi.useFakeTimers({ now: AFTER, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] }); vi.stubEnv("CONNECT_PAY_COMPANIES", ""); vi.stubEnv("ACTION_LINK_SECRET", "test-link-secret-that-is-long-enough-to-use"); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

/** A contractor's own link, with or without the code that unlocks pay. */
const linkOf = (s: ConnectCompany, cleanerId: Id<"cleaners">, unlocked: boolean) => s.t.run(async (ctx) => {
  const { issuePortalLink, portalTokenFor } = await import("./lib/cleaners/portal");
  const link = (await issuePortalLink(ctx, { companyId: s.companyId, holder: { cleanerId }, purpose: "portal", expiresAt: Date.now() + 30 * DAY, issuedBy: { kind: "system" }, actor: { kind: "system" } }))!;
  if (unlocked) await ctx.db.patch(link._id, { verifiedUntil: Date.now() + HOUR / 2 });
  return (await portalTokenFor((await ctx.db.get(link._id))!))!;
});
const refused = (work: Promise<unknown>) => work.then(() => null, (e: { data?: { message?: string }; message?: string }) => e.data?.message ?? e.message ?? "refused");

describe("a contractor sets up their own payout account", () => {
  it("from their link, on Stripe's page, and the company can then pay them", async () => {
    const s = await connectCompany({ payees: false });
    const token = await linkOf(s, s.ana, true);
    const see = () => s.t.query(api.connectPay.payoutSetup, { token, asOf: Date.now() });
    expect(await see()).toMatchObject({ ready: false, started: false, url: null });
    await s.t.mutation(api.connectPay.startPayoutSetup, { token });
    await runDue(s.t);
    expect(await see()).toMatchObject({ ready: false, started: true, url: expect.stringMatching(/^https:\/\/connect\.stripe\.com\//) });
    // Stripe is told where to send them back to, and never their private link.
    expect(JSON.stringify(s.stripe.posts("account_links"))).not.toContain(token);
    s.stripe.finishPayee(await s.accountOf(s.ana), { last4: "4321" });
    await s.t.mutation(api.connectPay.checkPayoutSetup, { token });
    await runDue(s.t);
    expect(await see()).toMatchObject({ ready: true, last4: "4321", url: null });
    expect((await s.preview({ who: [s.ana] })).gate).toEqual({ ok: true });
    // Changing their bank opens the account they have. It never makes a second one.
    await s.t.mutation(api.connectPay.startPayoutSetup, { token });
    await runDue(s.t);
    expect((await see())!.url).toContain("/express/");
    expect(s.stripe.world.accounts.size).toBe(1);
  });

  it("needs the code that unlocks their pay, so a forwarded link can't send it elsewhere", async () => {
    const s = await connectCompany({ payees: false });
    const token = await linkOf(s, s.ana, false);
    expect(await s.t.query(api.connectPay.payoutSetup, { token, asOf: Date.now() })).toBeNull();
    expect(await refused(s.t.mutation(api.connectPay.startPayoutSetup, { token }))).toContain("code");
    expect(s.stripe.world.accounts.size).toBe(0);
    // Unlocked an hour ago is locked again, whatever time the page says it is.
    const old = await linkOf(s, s.ana, true);
    const then = Date.now();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(await s.t.query(api.connectPay.payoutSetup, { token: old, asOf: then })).toBeNull();
    expect(await refused(s.t.mutation(api.connectPay.startPayoutSetup, { token: old }))).toContain("code");
  });

  it("is for contractors only, where the company can use it, and never with a link that names nobody", async () => {
    const s = await connectCompany({ payees: false });
    await s.t.run((ctx) => ctx.db.patch(s.ben, { engagement: "employee" }));
    const employee = await linkOf(s, s.ben, true);
    expect(await s.t.query(api.connectPay.payoutSetup, { token: employee, asOf: Date.now() })).toBeNull();
    expect(await refused(s.t.mutation(api.connectPay.startPayoutSetup, { token: employee }))).toBeTruthy();
    const ana = await linkOf(s, s.ana, true);
    vi.stubEnv("CONNECT_PAY_COMPANIES", "");
    expect(await s.t.query(api.connectPay.payoutSetup, { token: ana, asOf: Date.now() })).toBeNull();
    expect(await refused(s.t.mutation(api.connectPay.startPayoutSetup, { token: ana }))).toBeTruthy();
    expect(await refused(s.t.mutation(api.connectPay.startPayoutSetup, { token: `${ana}x` }))).toBeTruthy();
    expect(s.stripe.world.accounts.size).toBe(0);
  });

  it("asks for one account however often the button is pressed, even when Stripe's answer is lost", async () => {
    const s = await connectCompany({ payees: false });
    const token = await linkOf(s, s.ana, true);
    s.stripe.world.next.set("accounts", ["lost"]);
    for (let i = 0; i < 3; i += 1) { await s.t.mutation(api.connectPay.startPayoutSetup, { token }); await runDue(s.t); }
    expect(s.stripe.world.accounts.size).toBe(1);
  });
});
