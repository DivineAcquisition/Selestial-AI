/**
 * @vitest-environment edge-runtime
 *
 * A repeating client's money when nothing goes smoothly: cards refused, answers lost after the bank took the money, the same
 * notice again, refunds of any size, charging switched off and on, and the steps run late or several times. At the end the app's
 * records are held against the bank's own list, payment by payment: nothing unexplained, no visit paid for twice.
 *
 * A failure names its seed. FUZZ_SEEDS=7 has it again.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { DAY, enrolled, finish, money, moneyEnv, soon, stripe, taken, visits } from "../tests/recurringMoneyHarness";
import { seeded } from "../tests/recurringReference";
import { api, internal } from "./_generated/api";

const SEEDS = (process.env.FUZZ_SEEDS ?? "1,2,3").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 26);
let restore: () => void;
beforeEach(() => void (restore = moneyEnv()));
afterEach(() => restore());

it.each(SEEDS)("agrees with the bank to the cent (seed %i)", async (seed) => {
  const next = seeded(seed);
  const { t, c } = await enrolled();
  const done: string[] = [];
  let charging = true;
  let keys = 0;
  const quiet = async (work: () => Promise<unknown>, what: string) => {
    try {
      await work();
      done.push(what);
    } catch (error) {
      if ((error as { data?: unknown }).data === undefined) throw new Error(`FAULT, seed ${seed}, ${what}, after ${done.slice(-8).join(" > ")}: ${String(error).slice(0, 400)}`);
    }
    await soon(t, 12);
  };
  const sweep = async () => {
    await t.mutation(internal.financeAutopay.sweep, { before: Date.now() + DAY });
    await t.mutation(internal.financeStripe.reconcile, {});
    await t.mutation(internal.servicePlans.bookAll, {});
    await soon(t, 15);
  };
  const turn = (on: boolean) => c.as.mutation(api.recurringControls.set, { companyId: c.companyId, control: "collect", on, reason: "Trying it" });

  for (let step = 0; step < STEPS; step += 1) {
    const roll = next();
    // The daily booking, so there is always a next visit.
    await t.mutation(internal.servicePlans.bookAll, {});
    await soon(t, 4);
    if (roll < 0.5) {
      const job = (await visits(t, c)).find((row) => row.status === "scheduled")!;
      stripe.state.connected.answer = next() < 0.25 ? "declined" : "succeeded";
      // Sometimes the bank takes it and the answer is lost; sometimes it never hears the question.
      if (next() < 0.35) stripe.state.losses.push({ path: /payment_intents/, when: next() < 0.6 ? "after" : "before", times: 1 + Math.floor(next() * 2) });
      // Time passes, with what was put off until later coming due on the way.
      vi.advanceTimersByTime(Math.max(0, job.startsAt + 3 * 3_600_000 - Date.now()));
      await quiet(() => finish(t, c, job._id), `visit done, ${stripe.state.connected.answer}${stripe.state.losses.length ? ", an answer lost" : ""}`);
    } else if (roll < 0.68) {
      const paid = (await money(t)).payments.filter((row) => row.status === "succeeded" && row.refundedCents < row.amountCents);
      const payment = paid[Math.floor(next() * paid.length)];
      if (payment) {
        const amountCents = Math.max(1, Math.floor(next() * payment.amountCents * 1.3));
        const clientKey = `refund-key-${seed}-${(keys += 1)}-000`;
        await quiet(async () => {
          const look = await c.as.query(api.finance.refundPreview, { companyId: c.companyId, paymentId: payment._id, amountCents, alsoCredit: false });
          const ask = () => c.as.mutation(api.finance.requestRefund, { companyId: c.companyId, paymentId: payment._id, amountCents, reason: "Missed a room", clientKey, alsoCredit: false, bindsTo: look.bindsTo });
          await ask();
          if (next() < 0.5) await ask().catch((error: { data?: unknown }) => { if (error.data === undefined) throw error; });
        }, `refund ${amountCents}`);
      }
    } else if (roll < 0.76) {
      charging = !charging;
      await quiet(() => turn(charging), charging ? "charging on" : "charging off");
    } else if (roll < 0.86) {
      // Everything the bank has said is said again.
      for (const payment of (await money(t)).payments.filter((row) => row.stripe?.paymentIntentId)) await t.action(internal.financeStripe.syncPayment, { paymentId: payment._id });
      await soon(t, 10);
      done.push("every notice again");
    } else {
      vi.advanceTimersByTime(Math.floor(next() * 30) * 3_600_000);
      for (let i = 0; i < 1 + Math.floor(next() * 3); i += 1) await sweep();
      done.push("steps run");
    }
  }
  // The bank answers again and charging is on. A day and a half later everything must have found its place by itself.
  stripe.state.losses.length = 0;
  stripe.state.connected.answer = "succeeded";
  if (!charging) await turn(true);
  for (let i = 0; i < 18; i += 1) {
    vi.advanceTimersByTime(2 * 3_600_000);
    await sweep();
  }

  const where = `seed ${seed}: ${done.join(" > ")}`;
  const { invoices, payments } = await money(t);
  // Payment by payment: what the app calls paid is what the bank took, each once, and nothing the bank took is missing.
  const bank = [...stripe.state.intents.values()].filter((row) => row.status === "succeeded").map((row) => [row.id, row.amount]).sort();
  const ours = payments.filter((row) => row.status === "succeeded").map((row) => [row.stripe!.paymentIntentId, row.amountCents]).sort();
  expect(ours, where).toEqual(bank);
  const back = [...stripe.state.refunds.values()].filter((row) => row.status === "succeeded").reduce((sum, row) => sum + row.amount, 0);
  expect(payments.reduce((sum, row) => sum + row.refundedCents, 0), `${where}: refunds`).toBe(back);
  for (const invoice of invoices.filter((row) => row.status !== "void")) {
    const on = payments.filter((row) => row.invoiceId === invoice._id && row.status === "succeeded");
    const paid = on.reduce((sum, row) => sum + row.amountCents, 0);
    expect(paid, `${where}: an invoice took more than it is for`).toBeLessThanOrEqual(invoice.totals.totalCents);
    expect(on.reduce((sum, row) => sum + row.refundedCents, 0), `${where}: more went back than came`).toBeLessThanOrEqual(paid);
    expect(invoice.totals.balanceCents, `${where}: a balance`).toBe(invoice.totals.totalCents - invoice.totals.creditedCents - paid + invoice.totals.refundedCents);
    expect(payments.filter((row) => row.invoiceId === invoice._id && row.automatic && row.status === "succeeded").length, `${where}: a saved card charged twice for one invoice`).toBeLessThanOrEqual(1);
  }
  // Each finished visit is billed once, at its own price.
  for (const job of (await visits(t, c)).filter((row) => row.status === "completed")) {
    const own = invoices.filter((row) => row.status !== "void" && (row.jobId === job._id || row.coveredJobIds?.includes(job._id)));
    expect(own.length, `${where}: a visit billed ${own.length} times`).toBe(1);
    // None is forgotten: the card was asked once, or the client was asked another way.
    const tried = payments.some((row) => row.invoiceId === own[0]!._id && row.automatic);
    expect(tried || own[0]!.status === "paid" || own[0]!.balanceRequestedAt !== undefined, `${where}: nobody was asked for a finished visit`).toBe(true);
    expect(payments.filter((row) => row.invoiceId === own[0]!._id && ["processing", "checking"].includes(row.status)), `${where}: still waiting on the bank`).toEqual([]);
  }
  await c.as.mutation(api.recurringMoney.runCheck, { companyId: c.companyId });
  await soon(t, 40);
  const check = await c.as.query(api.recurringMoney.checks, { companyId: c.companyId });
  expect(check.last?.state, where).toBe("done");
  expect(check.open, where).toEqual([]);
  expect(taken().length).toBeGreaterThan(0);
}, 120_000);
