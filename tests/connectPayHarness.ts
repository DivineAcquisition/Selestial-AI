/**
 * A cleaning company ready to pay two contractors over Stripe Connect, on the real backend with only Stripe replaced
 * (tests/fakeStripeConnect.ts). Fictional people: Ana is owed $350 and Ben $230, so a run for both charges the company's
 * bank exactly $580.00. Selestial puts in nothing and keeps nothing.
 */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { approveAll, DEPLOYMENT, directDeposit, PERIOD, runDue, worked } from "./achHarness";
import { fakeStripeConnect, type FakeStripeConnect } from "./fakeStripeConnect";
import { company, dispatchCleaner, start, type T } from "./harness";

export const PAY_KEY = "sk_test_51ContractorPay0000000000000000000000000000";

export async function connectCompany(options: { t?: T; stripe?: FakeStripeConnect; subject?: string; name?: string; bank?: boolean; payees?: boolean } = {}) {
  const t = options.t ?? start(true);
  const stripe = options.stripe ?? fakeStripeConnect();
  const { as, companyId } = await company(t, options.subject ?? "owner-a", options.name ?? "Alpha Cleaning");
  const ownerId = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === companyId)!._id);
  const ana = await dispatchCleaner(as, companyId, "Ana Lopez");
  const ben = await dispatchCleaner(as, companyId, "Ben Ortiz");
  await worked(t, as, companyId, ana, 35000);
  await worked(t, as, companyId, ben, 23000);
  await approveAll(as, companyId);
  for (const id of [ana, ben]) await directDeposit(t, companyId, id, ownerId);

  vi.stubEnv("CONVEX_CLOUD_URL", DEPLOYMENT);
  vi.stubEnv("APP_ORIGIN", "https://app.example.test");
  vi.stubEnv("CONNECT_PAY_KEY", PAY_KEY);
  vi.stubEnv("CONNECT_PAY_SEND", "test");
  vi.stubEnv("CONNECT_PAY_COMPANIES", [process.env.CONNECT_PAY_COMPANIES, companyId].filter(Boolean).join(","));
  vi.stubGlobal("fetch", stripe.request);

  const connectBank = async (over: Parameters<FakeStripeConnect["finishBank"]>[0] = {}) => {
    await as.mutation(api.connectPay.openBank, { companyId });
    await runDue(t);
    stripe.finishBank(over);
    await as.mutation(api.connectPay.checkBank, { companyId });
    await runDue(t);
  };
  /** The contractor's own part, as their portal does it: their account is made, they finish on Stripe, and Stripe is asked. */
  const enroll = async (cleanerId: Id<"cleaners">, over: Parameters<FakeStripeConnect["finishPayee"]>[1] = {}) => {
    await t.run(async (ctx) => { if (!(await ctx.db.query("connectPayees").withIndex("by_company_cleaner", (q) => q.eq("companyId", companyId).eq("cleanerId", cleanerId)).unique())) await ctx.db.insert("connectPayees", { companyId, cleanerId, mode: "test", status: "started", askedAt: Date.now() }); });
    await t.action(internal.connectPay.payeePage, { companyId, cleanerId });
    const account = await accountOf(cleanerId);
    stripe.finishPayee(account, over);
    await t.action(internal.connectPay.readPayees, { companyId, cleanerId });
    return account;
  };
  const accountOf = (cleanerId: Id<"cleaners">) => t.run(async (ctx) => (await ctx.db.query("connectPayees").withIndex("by_company_cleaner", (q) => q.eq("companyId", companyId).eq("cleanerId", cleanerId)).unique())!.account!);
  if (options.bank !== false) await connectBank();
  if (options.payees !== false) { await enroll(ana, { last4: "1111" }); await enroll(ben, { last4: "2222" }); }

  type Ask = { who?: Id<"cleaners">[]; at?: number; asOf?: number };
  const ask = ({ who = [ana, ben], at, asOf = Date.now() }: Ask = {}) => ({ companyId, cleanerIds: who, ...PERIOD, route: "connect" as const, asOf, ...(at !== undefined ? { scheduledFor: at } : {}) });
  const preview = (input: Ask = {}) => as.query(api.payRelease.preview, ask(input));
  let keys = 0;
  const approve = async (input: Ask & { clientKey?: string } = {}) => {
    const args = ask(input);
    const p = await as.query(api.payRelease.preview, args);
    return as.mutation(api.payRelease.release, { ...args, bindsTo: p.bindsTo, clientKey: input.clientKey ?? `connect-run-key-${(keys += 1)}`, confirmed: true });
  };
  const payments = () => t.run(async (ctx) => (await ctx.db.query("teamPayments").collect()).filter((p) => p.companyId === companyId));
  const paymentOf = async (cleanerId: Id<"cleaners">) => (await payments()).filter((p) => p.cleanerId === cleanerId).at(-1)!;
  const run = (batchId: Id<"payReleaseBatches">) => t.run(async (ctx) => (await ctx.db.get(batchId))!);
  const runs = () => as.query(api.payRelease.batches, { companyId });
  const view = () => as.query(api.payRelease.view, { companyId, ...PERIOD, asOf: Date.now() });
  const ready = async (cleanerId: Id<"cleaners">) => (await view()).contractors.find((w) => w.cleanerId === cleanerId)!.readyCents;
  const setup = () => as.query(api.connectPay.setup, { companyId, asOf: Date.now() });
  const bank = () => t.run(async (ctx) => (await ctx.db.query("connectBanks").withIndex("by_company", (q) => q.eq("companyId", companyId)).unique()));
  const notices = () => t.run(async (ctx) => (await ctx.db.query("memberNotices").collect()).filter((n) => n.companyId === companyId && n.dedupeKey.startsWith("ach:")));
  const cancel = (batchId: Id<"payReleaseBatches">) => as.mutation(api.payRelease.cancelScheduled, { companyId, batchId, reason: "Changed my mind" });
  /** Moves straight to a moment and runs what is due there. */
  const at = async (when: number) => { await vi.advanceTimersByTimeAsync(Math.max(0, when - Date.now())); await runDue(t); };
  /** Clears the charge, lets Selestial see it, and moves to when contractors may be paid. */
  const clearAndWait = async (batchId: Id<"payReleaseBatches">) => {
    stripe.clear((await run(batchId)).collection!.intent);
    for (let i = 0; i < 40 && (await run(batchId)).collection!.state !== "held"; i += 1) await at((await run(batchId)).collection!.nextAt + 1);
    return (await run(batchId)).collection!.payFrom!;
  };
  /** Runs the whole of it on until nothing more is due for a day. */
  const finish = async (batchId: Id<"payReleaseBatches">) => {
    for (let i = 0; i < 200; i += 1) {
      const c = (await run(batchId)).collection!;
      if (c.state === "failed" || (c.state === "done" && c.nextAt > Date.now() + 60 * 60_000) || c.returned?.state === "pending") return;
      await at(Math.max(c.nextAt, c.leaseUntil) + 2000);
    }
    throw new Error("The run never finished.");
  };
  const sweep = async () => { await t.mutation(internal.connectPay.sweep, {}); await runDue(t); };
  /** Loses every step waiting to run, as Convex may lose an action: it runs one at most once. */
  const loseSteps = () => t.run(async (ctx) => {
    for (const f of await ctx.db.system.query("_scheduled_functions").collect()) if (f.state.kind === "pending" && f.name.includes("connectPay")) await ctx.scheduler.cancel(f._id);
  });
  /** What Selestial's own staff would be told now. */
  const incidents = async () => {
    const { detectorFor } = await import("../convex/lib/operations/detectors");
    const check = detectorFor("contractor_pay");
    return t.run(async (ctx) => (await Promise.all((await check.scan(ctx, Date.now())).map((r) => check.evaluate(ctx, r, Date.now())))).flatMap((f) => (f ? [f.kind] : [])));
  };
  return { sweep, loseSteps, incidents, t, as, companyId, ownerId, ana, ben, stripe, connectBank, enroll, accountOf, preview, approve, ask, payments, paymentOf, run, runs, view, ready, setup, bank, notices, cancel, at, clearAndWait, finish };
}
export type ConnectCompany = Awaited<ReturnType<typeof connectCompany>>;

/** Who was paid what, in the order Stripe was asked, and from which charge. */
export const paidOut = (s: ConnectCompany) => [...s.stripe.world.transfers.values()].map((r) => ({ to: r.destination as string, cents: r.cents, from: r.source_transaction as string | null }));
