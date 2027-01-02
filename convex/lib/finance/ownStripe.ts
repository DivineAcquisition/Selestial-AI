/**
 * Paying contractors from the cleaning company's own Stripe account (docs/finance/own-stripe-pay.md). The company turns on
 * Connect there and gives Selestial a restricted key. Its contractors' payout accounts live in that account, and each is paid
 * from its balance: Selestial never holds the money, and charges nobody.
 *
 * Which account a run is paid from is decided here, once, for everything in Team Pay: the company's own where that is open to
 * it, and otherwise the older way over Selestial's account (stripeConnectPay.ts), which is off.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { environment } from "../environment";
import { unseal } from "../recruiter/secrets";
import type { Words } from "./achWords";
import { OWN_WORDS, PLATFORM_WORDS } from "./connectWords";
import { accountInStripeKey } from "./stripe";
import { connectOpenTo, connectPlatform, connectSending, type Mode, type Platform } from "./stripeConnectPay";

type Ctx = QueryCtx | MutationCtx;
/** Where a run is paid from. `own`: the company's Stripe account, never Selestial's. */
export type PayPlatform = Platform & { own: boolean };
export type PayPlace = { ok: true; platform: PayPlatform } | { ok: false; problem: string };

export const placeWords = (problem: string): Words => OWN_WORDS[problem] ?? PLATFORM_WORDS[problem as keyof typeof PLATFORM_WORDS] ?? PLATFORM_WORDS.not_configured;

const DEFAULT_MAX_RUN_CENTS = 1_000_000;
const named = (list: string | undefined, company: string) => (list ?? "").split(",").map((id) => id.trim()).some((id) => id === company || id === "all");
/** Whether this company may use its own account. COMPANY_STRIPE_PAY names companies, or "all". Unset means nobody. */
export const ownOpenTo = (company: string): boolean => named(process.env.COMPANY_STRIPE_PAY, company);
/** Whether new payments may be asked for. Unset (the default) stops every company at once; reading never depends on it. */
const ownSending = (mode: Mode): boolean => process.env.COMPANY_STRIPE_PAY_SEND === mode;
/** Real keys only on the production backend, and test keys only off it, so practice pay never touches real pay records. */
export const modeHere = (): Mode => (environment() === "production" ? "live" : "test");

export const ownRow = (ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"companyStripes"> | null> => ctx.db.query("companyStripes").withIndex("by_company", (q) => q.eq("companyId", companyId)).unique();
/** What a sealed key is bound to, so a copy of it opens nothing for another company or another account. */
export const sealedTo = (companyId: string, account: string) => `company_stripe:${companyId}:${account}`;
/** The key itself, for a server action only. Never returned, logged or put in an argument. */
export const openKey = (row: Pick<Doc<"companyStripes">, "companyId" | "account" | "sealedKey">): Promise<string | null> => unseal(row.sealedKey, sealedTo(row.companyId, row.account));

export function ownPlatform(row: Doc<"companyStripes"> | null): PayPlace {
  const deployment = process.env.CONVEX_CLOUD_URL;
  if (!row || !deployment) return { ok: false, problem: "own_none" };
  if (row.mode !== modeHere()) return { ok: false, problem: "own_mode" };
  if (row.status !== "ready") return { ok: false, problem: row.problem ?? "own_checking" };
  const limit = Number(process.env.COMPANY_STRIPE_PAY_MAX_RUN_CENTS ?? DEFAULT_MAX_RUN_CENTS);
  return { ok: true, platform: { own: true, mode: row.mode, account: row.account, shared: false, deployment, maxRunCents: Number.isSafeInteger(limit) && limit > 0 ? limit : DEFAULT_MAX_RUN_CENTS } };
}

/** Whether paying by bank transfer is open to this company at all, whichever account it is from. */
export const payOpenTo = (company: string): boolean => ownOpenTo(company) || connectOpenTo(company);

/** The account this company's contractors are paid from now, or the first thing in the way. */
export async function payPlace(ctx: Ctx, companyId: Id<"companies">): Promise<PayPlace> {
  if (ownOpenTo(companyId)) return ownPlatform(await ownRow(ctx, companyId));
  if (!connectOpenTo(companyId)) return { ok: false, problem: "not_open" };
  const found = connectPlatform();
  return found.ok ? { ok: true, platform: { ...found.platform, own: false } } : found;
}
export const paySending = (p: Pick<PayPlatform, "own" | "mode">): boolean => (p.own ? ownSending(p.mode) : connectSending(p.mode));
/** Everything set up and sending turned on, or the first thing in the way. */
export async function payReady(ctx: Ctx, companyId: Id<"companies">): Promise<PayPlace> {
  const found = await payPlace(ctx, companyId);
  return found.ok && !paySending(found.platform) ? { ok: false, problem: "sending_off" } : found;
}

/** What is wrong with a pasted key, before anything is stored. Null when it can be tried. */
export function keyProblem(key: string): string | null {
  if (/^sk_/.test(key)) return "That is a secret key, which can do anything in your Stripe account. Selestial doesn't take those. Make a restricted key, which starts with rk_.";
  if (/^pk_/.test(key)) return "That is the publishable key. The one needed here is a restricted key, which starts with rk_.";
  const mode = /^rk_(test|live)_/.exec(key)?.[1];
  if (!mode || !accountInStripeKey(key)) return "That doesn't look like a whole restricted key. Copy it again from Stripe. It starts with rk_.";
  if (mode !== modeHere()) return mode === "test" ? "That is a test key. Real pay needs a live one: switch Stripe out of test mode, then make the key there." : "This is a practice copy of Selestial, so it takes only a test key.";
  return null;
}
