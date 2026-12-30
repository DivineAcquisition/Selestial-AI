/**
 * @vitest-environment edge-runtime
 *
 * What the Pay run screens are given when a company pays by bank transfer over Stripe Connect, from the real queries over
 * fictional records with Stripe replaced. With TEAM_PAY_CONNECT_SCREENS_OUT set, the answers are written there;
 * tests/team-pay/run.mjs shows the real screens over them.
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AFTER, approveAll, DAY, directDeposit, HOUR, later, MIN, PERIOD, runDue, worked } from "../tests/achHarness";
import { connectCompany, type ConnectCompany } from "../tests/connectPayHarness";
import { dispatchCleaner, readyMessaging } from "../tests/harness";
import { payPages, withoutLinks } from "../tests/payPagesHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

beforeEach(() => { vi.useFakeTimers({ now: AFTER }); vi.stubEnv("CONNECT_PAY_COMPANIES", ""); vi.stubEnv("ACTION_LINK_SECRET", "test-link-secret-that-is-long-enough-to-use"); vi.stubEnv("LINK_ORIGIN", "https://link.selestial.test"); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function answers(s: ConnectCompany, who?: Id<"cleaners">[], period = PERIOD) {
  const args = { ...s.ask({ who }), ...period };
  return {
    now: Date.now(), period,
    "payRelease:view": await s.as.query(api.payRelease.view, { companyId: s.companyId, ...period, asOf: Date.now() }),
    "payAch:setup": await s.as.query(api.payAch.setup, { companyId: s.companyId, asOf: Date.now() }),
    "connectPay:setup": await s.setup(),
    "payRelease:batches": await s.runs(),
    "payAutopay:panel": await s.as.query(api.payAutopay.panel, { companyId: s.companyId, asOf: Date.now() }),
    ...(await payPages(s.t, s.as, s.companyId)),
    previews: {
      now: await s.as.query(api.payRelease.preview, args),
      later: await s.as.query(api.payRelease.preview, { ...args, scheduledLocal: { on: "2027-03-12", time: "09:00" } }),
      outside: await s.as.query(api.payRelease.preview, { ...args, route: "outside" }),
    },
  };
}

it("gives every state of paying over Stripe Connect from real records", { timeout: 120_000 }, async () => {
  const out: Record<string, unknown> = {};
  const hire = async (s: ConnectCompany, name: string, pay: number[], last4: string | null) => {
    const id = await dispatchCleaner(s.as, s.companyId, name);
    for (const cents of pay) await worked(s.t, s.as, s.companyId, id, cents);
    await directDeposit(s.t, s.companyId, id, s.ownerId);
    if (last4) await s.enroll(id, { last4 });
    return id;
  };

  // Open to this company, nothing set up yet.
  out.connectNew = await answers(await connectCompany({ bank: false, payees: false }));

  // A small crew: four ready, one who hasn't set up a payout account.
  const crew = await connectCompany();
  const rosa = await hire(crew, "Rosa Mendez", [12000, 12000, 17000], "3333");
  const mia = await hire(crew, "Mia Kerr", [19000], "4444");
  await hire(crew, "Jo Park", [16500], null);
  await approveAll(crew.as, crew.companyId);
  const four = [crew.ana, crew.ben, rosa, mia];
  out.connectReady = await answers(crew, four);
  expect((out.connectReady as { previews: { now: { gate: { ok: boolean }; totalCents: number } } }).previews.now).toMatchObject({ gate: { ok: true }, totalCents: 118_000 });

  // The same run, at each point of its way.
  const { batchId } = await crew.approve({ who: four });
  await runDue(crew.t);
  out.connectCollecting = await answers(crew, four);
  const payFrom = await crew.clearAndWait(batchId);
  out.connectClearing = await answers(crew, four);
  // Mia is paused after the money cleared, so her share goes back.
  await crew.as.mutation(api.payRelease.pause, { companyId: crew.companyId, cleanerId: mia, earningIds: [], category: "verification", reason: "Checking hours with the client", reviewerId: crew.ownerId, reviewOn: "2027-03-15" });
  await crew.at(payFrom + MIN);
  await crew.finish(batchId);
  out.connectPaid = await answers(crew, four);

  // The bank didn't have enough, and it comes right the next time.
  const bounced = await connectCompany();
  await bounced.approve();
  await runDue(bounced.t);
  bounced.stripe.refuse("insufficient_funds");
  await later(bounced.t, 10 * MIN);
  out.connectBounced = await answers(bounced);

  // The bank took the money back after everyone was paid.
  const owed = await connectCompany();
  const taken = await owed.approve();
  await runDue(owed.t);
  await owed.clearAndWait(taken.batchId);
  await owed.finish(taken.batchId);
  owed.stripe.dispute();
  await later(owed.t, 2 * DAY, 6 * HOUR);
  await worked(owed.t, owed.as, owed.companyId, owed.ana, 21000);
  await approveAll(owed.as, owed.companyId);
  out.connectOwed = await answers(owed);

  // Canceled after the bank was charged: nobody is paid, and the money comes back once it clears. Stripe has also refused Ben.
  const undone = await connectCompany();
  const pulled = await undone.approve();
  await runDue(undone.t);
  await undone.cancel(pulled.batchId);
  await undone.enroll(undone.ben, { payouts_enabled: false, reason: "rejected.fraud" });
  out.connectCanceled = await answers(undone);

  // A whole month: a run everyone was paid from, one of them not confirmed yet; a second on its way; two people ready; one
  // with no bank; and a job to look at first. And what Ana sees of it on her own page.
  const month = await connectCompany({ name: "Harbor Clean Co." });
  const crewed = { rosa: await hire(month, "Rosa Mendez", [12000, 12000, 17000], "3333"), mia: await hire(month, "Mia Kerr", [19000], "4444"), jo: await dispatchCleaner(month.as, month.companyId, "Jo Park") };
  await directDeposit(month.t, month.companyId, crewed.jo, month.ownerId);
  await month.t.run(async (ctx) => { for (const [i, job] of (await ctx.db.query("jobs").collect()).filter((j) => j.companyId === month.companyId).entries()) await ctx.db.patch(job._id, { serviceType: ["Standard clean", "Deep clean", "Move-out clean"][i % 3] }); });
  await approveAll(month.as, month.companyId);
  const firstRun = await month.approve({ who: [month.ana, month.ben, crewed.rosa, crewed.mia] });
  await runDue(month.t);
  await month.clearAndWait(firstRun.batchId);
  await month.finish(firstRun.batchId);
  const dayOf = (at: number) => new Date(at).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  for (const who of [month.ana, month.ben, crewed.rosa]) await month.as.mutation(api.teamPay.confirmPaid, { companyId: month.companyId, paymentId: (await month.paymentOf(who))._id, paidOn: dayOf(Date.now()), confirmedPaid: true });
  const ago = (days: number) => Date.now() - days * DAY - 6 * HOUR;
  const kinds = ["Standard clean", "Move-out clean", "Deep clean"];
  const work = async (who: Id<"cleaners">, cents: number, days: number) => {
    const jobId = await worked(month.t, month.as, month.companyId, who, cents, ago(days));
    await month.t.run((ctx) => ctx.db.patch(jobId, { serviceType: kinds[(cents / 100) % 3 | 0] }));
    return jobId;
  };
  await work(month.ana, 12000, 4); await work(month.ana, 23000, 2); await work(month.ben, 14000, 3);
  await approveAll(month.as, month.companyId);
  const now = { from: dayOf(Date.now() - 14 * DAY), to: dayOf(Date.now()) };
  const second = { ...month.ask({ who: [month.ana, month.ben] }), ...now };
  await month.as.mutation(api.payRelease.release, { ...second, bindsTo: (await month.as.query(api.payRelease.preview, second)).bindsTo, clientKey: "month-second-run", confirmed: true });
  await runDue(month.t);
  await work(crewed.rosa, 16000, 3); await work(crewed.rosa, 9500, 2); await work(crewed.mia, 21000, 2); await work(crewed.jo, 16500, 4);
  await approveAll(month.as, month.companyId);
  const odd = await work(crewed.rosa, 14000, 1);
  await month.t.run(async (ctx) => { for (const a of await ctx.db.query("assignments").collect()) if (a.jobId === odd && a.status === "accepted") await ctx.db.patch(a._id, { payCents: 11000 }); });
  await work(crewed.mia, 9000, 1);
  await month.as.mutation(api.teamPay.refresh, { companyId: month.companyId });
  const token = await month.t.run(async (ctx) => {
    const { issuePortalLink, portalTokenFor } = await import("./lib/cleaners/portal");
    const link = (await issuePortalLink(ctx, { companyId: month.companyId, holder: { cleanerId: month.ana }, purpose: "portal", expiresAt: Date.now() + 30 * DAY, issuedBy: { kind: "system" }, actor: { kind: "system" } }))!;
    await ctx.db.patch(link._id, { verifiedUntil: Date.now() + HOUR / 2 });
    return (await portalTokenFor((await ctx.db.get(link._id))!))!;
  });
  await month.as.mutation(api.teamPay.issueStatement, { companyId: month.companyId, cleanerId: month.ana });
  // Texts and email can go, so a note can be read and sent.
  vi.stubEnv("MESSAGING_PROVIDER", "mock"); vi.stubEnv("EMAIL_PROVIDER", "mock");
  await readyMessaging(month.t, month.companyId, "Harbor Clean Co.");
  await month.t.run(async (ctx) => { for (const [i, c] of (await ctx.db.query("cleaners").collect()).filter((x) => x.companyId === month.companyId).entries()) await ctx.db.patch(c._id, { phone: `+1512555010${i}`, email: `${c.name.split(" ")[0].toLowerCase()}@example.test` }); });
  const mine = { token, asOf: Date.now() };
  out.connectMonth = {
    ...(await answers(month, [crewed.rosa, crewed.mia], now)),
    "portal:view": await month.t.query(api.portal.view, mine),
    "portal:earnings": await month.t.query(api.portal.earnings, mine),
    "cleanerOnboarding:view": await month.t.query(api.cleanerOnboarding.view, mine),
    "connectPay:payoutSetup": await month.t.query(api.connectPay.payoutSetup, mine),
  };
  expect(out.connectMonth).toMatchObject({ overviews: { review: { counts: { review: 2, approved: 4, started: 4 } } }, "portal:earnings": { locked: false, pay: { onTheWayCents: 35000 } } });

  const seen = Object.values(out).flatMap((o) => (o as Awaited<ReturnType<typeof answers>>)["payRelease:batches"].map((b) => b.run!.stage));
  expect([...new Set(seen)].sort()).toEqual(["clearing", "collecting", "failed", "needs_attention", "partial", "sent"]);
  expect(JSON.stringify(out)).not.toMatch(/sk_test|110000000|acct_|pm_T|pi_T|py_T|tr_x|mandate_|cus_T/);
  const file = process.env.TEAM_PAY_CONNECT_SCREENS_OUT;
  if (file) writeFileSync(file, withoutLinks(`${JSON.stringify(out, null, 1)}\n`));
});
