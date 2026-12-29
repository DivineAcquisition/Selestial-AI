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
import { dispatchCleaner } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

beforeEach(() => { vi.useFakeTimers({ now: AFTER }); vi.stubEnv("CONNECT_PAY_COMPANIES", ""); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function answers(s: ConnectCompany, who?: Id<"cleaners">[]) {
  const args = s.ask({ who });
  return {
    now: Date.now(), period: PERIOD,
    "payRelease:view": await s.view(),
    "payAch:setup": await s.as.query(api.payAch.setup, { companyId: s.companyId, asOf: Date.now() }),
    "connectPay:setup": await s.setup(),
    "payRelease:batches": await s.runs(),
    "payAutopay:panel": await s.as.query(api.payAutopay.panel, { companyId: s.companyId, asOf: Date.now() }),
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

  const seen = Object.values(out).flatMap((o) => (o as Awaited<ReturnType<typeof answers>>)["payRelease:batches"].map((b) => b.run!.stage));
  expect([...new Set(seen)].sort()).toEqual(["clearing", "collecting", "failed", "needs_attention", "partial"]);
  expect(JSON.stringify(out)).not.toMatch(/sk_test|110000000|acct_|pm_T|pi_T|py_T|tr_x|mandate_|cus_T/);
  const file = process.env.TEAM_PAY_CONNECT_SCREENS_OUT;
  if (file) writeFileSync(file, `${JSON.stringify(out, null, 1)}\n`);
});
