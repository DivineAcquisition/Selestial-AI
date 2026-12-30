/**
 * A cleaning company that pays its contractors from its own Stripe account, on the real backend with only Stripe replaced
 * (tests/fakeStripeConnect.ts). Fictional people: Ana is owed $350 and Ben $230. The stand-in is the company's account: its
 * balance is the company's money, and a transfer can't take more than is there.
 */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { runDue } from "./achHarness";
import { connectCompany } from "./connectPayHarness";
import { fakeStripeConnect, type FakeStripeConnect } from "./fakeStripeConnect";

export const OWN_ACCOUNT = "AlphaCleaning001";
export const OWN_KEY = `rk_test_5${OWN_ACCOUNT}${"k".repeat(40)}Zz9Q`;

export async function ownCompany(options: { balance?: number; key?: string | null; payees?: boolean; stripe?: FakeStripeConnect } = {}) {
  const stripe = options.stripe ?? fakeStripeConnect();
  const s = await connectCompany({ stripe, bank: false, payees: false });
  // Only the company's own account is set up. Anything asked with another key would show in the calls.
  for (const name of ["CONNECT_PAY_KEY", "CONNECT_PAY_SEND", "CONNECT_PAY_COMPANIES", "CONNECT_PAY_LIVE_URL"]) vi.stubEnv(name, "");
  vi.stubEnv("MAILBOX_TOKEN_KEY", btoa("0123456789abcdef0123456789abcdef"));
  vi.stubEnv("COMPANY_STRIPE_PAY", s.companyId);
  vi.stubEnv("COMPANY_STRIPE_PAY_SEND", "test");
  stripe.world.balance = options.balance ?? 100_000;

  const connect = async (key = OWN_KEY) => { await s.as.mutation(api.ownStripe.saveKey, { companyId: s.companyId, key }); await runDue(s.t); };
  const payee = (cleanerId: Id<"cleaners">) => s.t.run((ctx) => ctx.db.query("connectPayees").withIndex("by_company_cleaner", (q) => q.eq("companyId", s.companyId).eq("cleanerId", cleanerId)).unique());
  /** The contractor's own part: their page is opened, they finish on Stripe, and Stripe is asked. */
  const enroll = async (cleanerId: Id<"cleaners">, over: Parameters<FakeStripeConnect["finishPayee"]>[1] = {}) => {
    const account = (await row())!.account;
    if (!(await payee(cleanerId))) await s.t.run((ctx) => ctx.db.insert("connectPayees", { companyId: s.companyId, cleanerId, mode: "test", home: account, status: "started", askedAt: Date.now() }));
    await s.t.action(internal.connectPay.payeePage, { companyId: s.companyId, cleanerId });
    const id = (await payee(cleanerId))!.account!;
    stripe.finishPayee(id, over);
    await s.t.action(internal.connectPay.readPayees, { companyId: s.companyId, cleanerId });
    return id;
  };
  const row = () => s.t.run((ctx) => ctx.db.query("companyStripes").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).unique());
  const setup = async () => { const data = await s.setup(); if (!data.open) throw new Error("not open"); return data; };
  const check = async () => { await s.as.mutation(api.connectPay.checkBank, { companyId: s.companyId }); await runDue(s.t); };
  if (options.key !== null) {
    await connect(options.key);
    if (options.payees !== false) { await enroll(s.ana, { last4: "1111" }); await enroll(s.ben, { last4: "2222" }); }
  }
  return { ...s, connect, enroll, payee, row, setup, check };
}
export type OwnCompany = Awaited<ReturnType<typeof ownCompany>>;
