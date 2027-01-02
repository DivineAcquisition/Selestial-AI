/**
 * @vitest-environment edge-runtime
 *
 * R16: yesterday's backup, today's bank (docs/recurring/09-runbook.md, "After a restore"). The records go back to before a visit
 * was finished and paid for; the bank keeps the payment. The steps in the runbook are followed, and the client's card must not
 * be charged for that visit again.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { refusal, type T } from "../tests/harness";
import { DAY, enrolled, finish, money, moneyEnv, soon, stripe, taken, visits } from "../tests/recurringMoneyHarness";
import { without } from "../tests/recurringReference";
import { api, internal } from "./_generated/api";
import schema from "./schema";

vi.setConfig({ testTimeout: 60_000 });
let restore: () => void;
beforeEach(() => void (restore = moneyEnv()));
afterEach(() => restore());

type Row = { _id: string; _creationTime: number };
const TABLES = Object.keys(schema.tables);
/** Every record there is, and putting every one back as it was: newer ones go, changed ones return to what they said. */
const backup = (t: T) => t.run(async (ctx) => Object.fromEntries(await Promise.all(TABLES.map(async (table) => [table, (await ctx.db.query(table as "jobs").collect()) as unknown as Row[]] as const))));
const putBack = (t: T, kept: Record<string, Row[]>) =>
  t.run(async (ctx) => {
    for (const table of TABLES) {
      const was = new Map(kept[table]!.map((row) => [row._id, row]));
      for (const now of (await ctx.db.query(table as "jobs").collect()) as unknown as Row[]) {
        const old = was.get(now._id);
        if (!old) await ctx.db.delete(now._id as never);
        else {
          await ctx.db.replace(now._id as never, without(old, "_id", "_creationTime") as never);
        }
      }
    }
  });

it("R16: doesn't charge again for a visit the bank was already paid for", async () => {
  const made = await enrolled();
  const { t, c, ref } = made;
  const first = (await visits(t, c))[0]!;
  vi.setSystemTime(first.startsAt - DAY);
  const backedUpAt = Date.now();
  const kept = await backup(t);
  // After the backup: the visit is done, the rest of its price is charged, and the client is told.
  vi.setSystemTime(first.startsAt + 3 * 3_600_000);
  await finish(t, c, first._id);
  expect(taken()).toEqual([5_000, 19_900]);
  const before = (await money(t)).payments.filter((row) => row.status === "succeeded").length;
  expect(before).toBe(2);

  await putBack(t, kept as never);
  expect((await visits(t, c))[0]!.status).toBe("scheduled");
  expect((await money(t)).payments.filter((row) => row.status === "succeeded")).toHaveLength(1);

  // 1. Nobody is charged while the records are behind the bank.
  const stop = await t.mutation(internal.recurringRecovery.stopCharging, { reason: "Restored from yesterday's backup" });
  expect(stop).toMatchObject({ stopped: 1, done: true });
  expect((await t.mutation(internal.recurringRecovery.stopCharging, { reason: "Again" })).stopped).toBe(0);

  // Nor can the Owner start it before anybody has looked at the bank.
  expect(await refusal(c.as.mutation(api.recurringControls.set, { companyId: c.companyId, control: "collect", on: true, reason: "In a hurry" }))).toMatch(/still holding them against your bank/);

  // 2. The bank's list against this one: one payment nobody here has heard of.
  const look = await t.action(internal.recurringRecovery.compare, { companyId: c.companyId, since: backedUpAt });
  expect(look).toMatchObject({ unread: 0, unmatched: [{ cents: 19_900 }] });
  expect(await refusal(c.as.mutation(api.recurringControls.set, { companyId: c.companyId, control: "collect", on: true, reason: "Back to normal" }))).toMatch(/aren't recorded here yet/);

  // 3. The office closes the visit again, as the restored schedule shows it. The bill is made, and the card is left alone.
  await finish(t, c, first._id);
  for (let i = 0; i < 4; i += 1) {
    vi.advanceTimersByTime(3_700_000);
    await t.mutation(internal.financeAutopay.sweep, { before: Date.now() + DAY });
    await soon(t);
  }
  expect(taken()).toEqual([5_000, 19_900]);
  const bill = (await money(t)).invoices.find((row) => row.status === "open")!;
  expect(bill.totals.balanceCents).toBe(19_900);

  // 4. The Owner writes the payment down under the bank's own id for it, and the two lists agree.
  await c.as.mutation(api.finance.recordPayment, { companyId: c.companyId, invoiceId: bill._id, amountCents: 19_900, method: "other", receivedOn: new Date(Date.now()).toISOString().slice(0, 10), reference: look.unmatched[0]!.intentId, note: "Paid by card before the restore", clientKey: "restored-key-0001", confirmedReceived: true });
  await soon(t);
  expect((await t.action(internal.recurringRecovery.compare, { companyId: c.companyId, since: backedUpAt })).unmatched).toEqual([]);
  await c.as.mutation(api.recurringControls.set, { companyId: c.companyId, control: "collect", on: true, reason: "The lists agree" });
  for (let i = 0; i < 6; i += 1) {
    vi.advanceTimersByTime(3_700_000);
    await t.mutation(internal.financeAutopay.sweep, { before: Date.now() + DAY });
    await t.mutation(internal.financeStripe.reconcile, {});
    await soon(t);
  }
  expect(taken()).toEqual([5_000, 19_900]);

  // 5. The next visit is charged as agreed, once, and everything adds up.
  await t.mutation(internal.servicePlans.bookAll, {});
  const next = (await visits(t, c)).find((job) => job.status === "scheduled")!;
  vi.setSystemTime(next.startsAt + 3 * 3_600_000);
  await finish(t, c, next._id);
  expect(taken()).toEqual([5_000, 19_900, 18_500]);
  const { payments } = await money(t);
  expect(payments.filter((row) => row.status === "succeeded" || (row.status as string) === "recorded").reduce((sum, row) => sum + row.amountCents, 0)).toBe(43_400);
  await c.as.mutation(api.recurringMoney.runCheck, { companyId: c.companyId });
  await soon(t, 30);
  expect((await c.as.query(api.recurringMoney.checks, { companyId: c.companyId })).open).toEqual([]);
  expect((await c.as.query(api.recurringMoney.forPlan, { companyId: c.companyId, ref })).life.collectedCents).toBe(43_400);
});

it("without those steps the same restore would charge twice, which is why they come first", async () => {
  const made = await enrolled();
  const { t, c } = made;
  const first = (await visits(t, c))[0]!;
  vi.setSystemTime(first.startsAt - DAY);
  const kept = await backup(t);
  vi.setSystemTime(first.startsAt + 3 * 3_600_000);
  await finish(t, c, first._id);
  await putBack(t, kept as never);
  await finish(t, c, first._id);
  await soon(t, 20);
  // The hazard itself, kept here so nobody thinks the steps are optional.
  expect(taken()).toEqual([5_000, 19_900, 19_900]);
});

it("says a bank it couldn't read was not read, and leaves the switch's own answer alone", async () => {
  const made = await enrolled();
  const { t, c } = made;
  stripe.state.losses.push({ path: /payment_intents/, when: "before", times: 20 });
  const look = await t.action(internal.recurringRecovery.compare, { companyId: c.companyId, since: Date.now() - DAY });
  expect(look).toMatchObject({ unread: 1, unmatched: [] });
  const op = (await t.run((ctx) => ctx.db.query("recurringOperations").collect())).find((row) => row.kind === "bank_compare")!;
  expect(op.state).toBe("failed");
});

it("holds for a company that has never had Recurring, and is lifted for it only once the two lists agree", async () => {
  const made = await enrolled();
  const { t, c } = made;
  vi.stubEnv("RECURRING_WORKSPACE", "off");
  const first = (await visits(t, c))[0]!;
  await t.mutation(internal.recurringRecovery.stopCharging, { reason: "Restored" });
  vi.setSystemTime(first.startsAt + 3 * 3_600_000);
  await finish(t, c, first._id);
  await soon(t, 20);
  expect(taken()).toEqual([5_000]);
  expect(await t.mutation(internal.recurringRecovery.allowCharging, { companyId: c.companyId, reason: "In a hurry" })).toMatchObject({ on: false });
  await t.action(internal.recurringRecovery.compare, { companyId: c.companyId, since: Date.now() - 30 * DAY });
  expect(await t.mutation(internal.recurringRecovery.allowCharging, { companyId: c.companyId, reason: "The lists agree" })).toMatchObject({ on: true });
  for (let i = 0; i < 4; i += 1) {
    vi.advanceTimersByTime(3_700_000);
    await t.mutation(internal.financeAutopay.sweep, { before: Date.now() + DAY });
    await soon(t);
  }
  expect(taken()).toEqual([5_000, 19_900]);
});
