/**
 * Team Pay release: the dates a review is due, the payout gate, and the deterministic test payout provider.
 *
 * What no provider can do today, and why (docs/cleaners/02-onboarding-and-release.md, section 4): the company's
 * Stripe account is connected to Selestial as a standard account that takes its own customers' card payments
 * (direct charges). Stripe Connect moves money from a platform's balance to a connected account; one connected
 * account cannot transfer to another, and a connected account's payout goes only to its own bank. Paying a
 * cleaner through Stripe would therefore mean taking the company's money into Selestial's balance first, making
 * Selestial part of the flow of funds, which this product does not do without a separate business, legal and
 * provider decision. So the live route is disabled and named as such; the test route proves the workflow.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { startOfLocalDate } from "./settings";
import type { PayoutState } from "./schema";

const DAY = 86_400_000;

/** A date key moved by whole days, on the calendar (never by 24-hour steps across a clock change). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d + days, 12));
  return at.toISOString().slice(0, 10);
}

export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / DAY);
}

export type Cadence = Doc<"payReleaseSettings">["cadence"];

/** The next review day on or after `today`, or null when there is none (manual, or a one-time day that has passed). */
export function nextReviewOn(settings: Pick<Doc<"payReleaseSettings">, "cadence" | "startOn"> | null, today: string): string | null {
  if (!settings || settings.cadence === "manual" || !settings.startOn) return null;
  if (settings.cadence === "once") return settings.startOn >= today ? settings.startOn : null;
  const step = settings.cadence === "weekly" ? 7 : 14;
  const since = daysBetween(settings.startOn, today);
  if (since <= 0) return settings.startOn;
  return addDays(settings.startOn, Math.ceil(since / step) * step);
}

/** The pay period a review day closes: the days before it, back to the previous review. */
export function periodFor(reviewOn: string, cadence: Cadence): { from: string; to: string } {
  const length = cadence === "weekly" ? 7 : 14;
  return { from: addDays(reviewOn, -length), to: addDays(reviewOn, -1) };
}

/** The moment, on the company's clock, of a day and "HH:MM". */
export function localMoment(date: string, time: string, timezone: string): number {
  const [h, min] = time.split(":").map(Number);
  const start = startOfLocalDate(date, timezone);
  // Read the wall clock back so a clock change that day lands on the time asked, not an hour off.
  const guess = start + (h * 60 + min) * 60_000;
  const shown = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(guess));
  const [sh, sm] = shown.split(":").map(Number);
  return guess + ((h * 60 + min) - (sh * 60 + sm)) * 60_000;
}

export function momentWords(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(at));
}

// ── The gate ─────────────────────────────────────────────────────────────────────────────────────

export type Route = "outside" | "test_provider" | "live_provider";

/**
 * Whether a route may be used here. Outside payment (the Owner pays and records it) always may. The test
 * provider only where a deployment turns it on for development. The live provider never, until a provider,
 * a funding model and a separate release approval exist; setting PAY_RELEASE_LIVE alone does not open it.
 */
export function routeAllowed(route: Route): { ok: true } | { ok: false; words: string } {
  if (route === "outside") return { ok: true };
  if (route === "test_provider") return process.env.PAY_RELEASE_TEST_ADAPTER === "on" ? { ok: true } : { ok: false, words: "The test payout provider isn't turned on for this deployment. Record an outside payment instead." };
  return {
    ok: false,
    words: "Sending pay through a provider isn't available. Selestial doesn't hold or move a company's money, and no provider is approved to pay your cleaners from your own account. Record an outside payment instead.",
  };
}

// ── The deterministic test provider ──────────────────────────────────────────────────────────────

export type ProviderAnswer = { kind: "accepted"; ref: string } | { kind: "rejected"; reason: string } | { kind: "unknown" };

/**
 * Asks the test provider to send one recipient's amount. The operation key is its idempotency key: asked again
 * with the same key, it answers with the payout it already made and never makes a second. A recipient's scenario
 * decides the outcome: succeed (default), reject, timeout (it made the payout but the answer was lost), or lost
 * (the request never arrived).
 */
export async function testSubmit(ctx: MutationCtx, input: { companyId: Id<"companies">; cleanerId: Id<"cleaners">; operationKey: string; amountCents: number }): Promise<ProviderAnswer> {
  const existing = (await ctx.db.query("testPayouts").withIndex("by_key", (q) => q.eq("operationKey", input.operationKey)).take(1))[0];
  if (existing) return existing.state === "failed" ? { kind: "rejected", reason: "The test provider refused this recipient." } : { kind: "accepted", ref: existing.ref };
  const scenario = (await ctx.db.query("testPayoutScenarios").withIndex("by_company_cleaner", (q) => q.eq("companyId", input.companyId).eq("cleanerId", input.cleanerId)).take(1))[0]?.scenario ?? "succeed";
  if (scenario === "lost") return { kind: "unknown" };
  const ref = `test_po_${input.operationKey.replace(/[^a-z0-9]/gi, "").slice(-16)}`;
  const state: PayoutState = scenario === "reject" ? "failed" : "submitted";
  await ctx.db.insert("testPayouts", { companyId: input.companyId, operationKey: input.operationKey, cleanerId: input.cleanerId, amountCents: input.amountCents, ref, state, createdAt: Date.now() });
  if (scenario === "reject") return { kind: "rejected", reason: "The test provider refused this recipient." };
  if (scenario === "timeout") return { kind: "unknown" };
  return { kind: "accepted", ref };
}

/** Looks a payout up by its operation key, however long ago it was asked: what reconciling does before anything is sent again. */
export async function testLookup(ctx: MutationCtx, operationKey: string): Promise<{ found: false } | { found: true; ref: string; state: PayoutState; companyId: Id<"companies"> }> {
  const row = (await ctx.db.query("testPayouts").withIndex("by_key", (q) => q.eq("operationKey", operationKey)).take(1))[0];
  return row ? { found: true, ref: row.ref, state: row.state, companyId: row.companyId } : { found: false };
}

// ── Notifications ────────────────────────────────────────────────────────────────────────────────

/** HMAC-SHA256 of the body with the shared secret, as hex: the signature a provider notification must carry. */
export async function signBody(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signatureValid(secret: string | undefined, body: string, given: string | null): Promise<boolean> {
  if (!secret || !given) return false;
  const want = await signBody(secret, body);
  if (want.length !== given.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i += 1) diff |= want.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

/** How far along each state is. A notification never moves a payout backwards (a late "submitted" after "arrived"). */
export const STATE_RANK: Record<PayoutState, number> = { reserved: 0, uncertain: 1, not_found: 1, submitted: 2, arrived: 3, failed: 4, returned: 5, canceled: 4 };

export const PAYOUT_WORDS: Record<PayoutState, string> = {
  reserved: "Approved and set aside, not sent yet",
  submitted: "Sent to the test provider, not arrived",
  uncertain: "The provider's answer was lost: checking before anything is sent again",
  not_found: "The provider has no record of it: release it or send it again",
  arrived: "The test provider says it arrived: confirm they received it",
  failed: "Not sent: the provider refused it. The jobs are owed again",
  returned: "Returned by the bank. The jobs are owed again",
  canceled: "Canceled before it was sent. The jobs are owed again",
};
