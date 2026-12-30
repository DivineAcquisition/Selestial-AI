/**
 * @vitest-environment edge-runtime
 *
 * What the pay pages are given when a company pays its contractors from its own Stripe account, from the real queries over
 * fictional records with Stripe replaced. With TEAM_PAY_OWN_SCREENS_OUT set, the answers are written there;
 * tests/team-pay/run.mjs shows the real screens over them.
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AFTER, approveAll, directDeposit, runDue, worked } from "../tests/achHarness";
import { dispatchCleaner } from "../tests/harness";
import { OWN_KEY, ownCompany, type OwnCompany } from "../tests/ownStripeHarness";
import { payAnswers, withoutLinks } from "../tests/payPagesHarness";

beforeEach(() => { vi.useFakeTimers({ now: AFTER }); vi.stubEnv("CONNECT_PAY_COMPANIES", ""); vi.stubEnv("ACTION_LINK_SECRET", "test-link-secret-that-is-long-enough-to-use"); vi.stubEnv("LINK_ORIGIN", "https://link.selestial.test"); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

/** Ana and Ben, and three more: two ready, one who hasn't added a bank. */
async function crew(s: OwnCompany) {
  const hire = async (name: string, pay: number[], last4: string | null) => {
    const id = await dispatchCleaner(s.as, s.companyId, name);
    for (const cents of pay) await worked(s.t, s.as, s.companyId, id, cents);
    await directDeposit(s.t, s.companyId, id, s.ownerId);
    if (last4) await s.enroll(id, { last4 });
    return id;
  };
  const four = [s.ana, s.ben, await hire("Rosa Mendez", [12000, 12000, 17000], "3333"), await hire("Mia Kerr", [19000], "4444")];
  await hire("Jo Park", [16500], null);
  await approveAll(s.as, s.companyId);
  return four;
}

it("gives every state of paying from the company's own Stripe account from real records", { timeout: 120_000 }, async () => {
  const out: Record<string, unknown> = {};
  out.ownNew = await payAnswers(await ownCompany({ key: null }));

  const off = await ownCompany({ key: null });
  off.stripe.world.unready = { on: "POST accounts", status: 400, message: "You can only create new accounts if you've signed up for Connect, which you can do at https://dashboard.stripe.com/connect." };
  await off.connect();
  out.ownConnectOff = await payAnswers(off);

  const s = await ownCompany({ balance: 150_000 });
  const four = await crew(s);
  out.ownReady = await payAnswers(s, four);
  expect(out.ownReady).toMatchObject({ previews: { now: { gate: { ok: true }, totalCents: 118_000, charge: null, own: { availableCents: 150_000 } } } });
  await s.approve({ who: four });
  await runDue(s.t);
  out.ownSent = await payAnswers(s, four);

  const short = await ownCompany({ balance: 90_000 });
  const same = await crew(short);
  await short.check();
  out.ownShort = await payAnswers(short, same);
  expect(out.ownShort).toMatchObject({ previews: { now: { gate: { ok: false }, own: { shortCents: 28_000 } }, later: { gate: { ok: true } } } });

  // Someone else spent from the balance while the run was going out: two were paid, two are owed again.
  const ran = await ownCompany({ balance: 118_000 });
  const ranCrew = await crew(ran);
  ran.stripe.world.before = ({ method, path }) => { if (method === "POST" && path === "transfers" && ran.stripe.world.transfers.size === 2) ran.stripe.world.balance = 100; };
  await ran.approve({ who: ranCrew });
  await runDue(ran.t);
  out.ownRanOut = await payAnswers(ran, ranCrew);
  expect(out.ownRanOut).toMatchObject({ "payRelease:batches": [{ run: { stage: "partial" } }] });

  expect(JSON.stringify(out)).not.toMatch(new RegExp(`${OWN_KEY}|rk_test|kkkk|acct_|tr_x|sealedKey`));
  const file = process.env.TEAM_PAY_OWN_SCREENS_OUT;
  if (file) writeFileSync(file, withoutLinks(`${JSON.stringify(out, null, 1)}\n`));
});
