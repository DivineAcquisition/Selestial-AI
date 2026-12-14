/**
 * The Founding Partner grant's rules, shared by its own module (convex/foundingPartners.ts) and by billing, which calls in
 * at the moments only billing sees: Autumn showing the complimentary plan active (the months start), a plan change away
 * from it (converted or ended), an activation billing refused, and the email service's delivery reports.
 *
 * The link: `<public id>.<signature>`, the same shape as a team invitation (convex/lib/invitations.ts) and signed with the
 * same deployment secret (ACTION_LINK_SECRET), but over different words, so a team invitation can never open a grant and
 * a grant link can never open a team invitation. The token is never stored.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { AUTUMN, FOUNDING_PARTNER } from "../billing/catalog";
import type { Projection } from "../billing/projection";
import { recordEvent } from "../events";
import type { DeliveryState, GrantState } from "./schema";

const encoder = new TextEncoder();
const SIGNED_WORDS = "selestial.founding-partner.v1:";
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/;

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function secret(): string | null {
  const value = process.env.ACTION_LINK_SECRET?.trim();
  return value && value.length >= 32 ? value : null;
}

/** Whether this deployment can make and open Founding Partner links. */
export function grantLinksConfigured(): boolean {
  return secret() !== null;
}

async function sign(publicId: string, key: string): Promise<string> {
  const hmac = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", hmac, encoder.encode(`${SIGNED_WORDS}${publicId}`))));
}

function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function newGrantPublicId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

export async function grantTokenFor(publicId: string): Promise<string | null> {
  const key = secret();
  return key ? `${publicId}.${await sign(publicId, key)}` : null;
}

/** The grant a token names, or null. A wrong signature, an unknown id, a malformed token and a missing secret look the same. */
export async function grantForToken(ctx: QueryCtx | MutationCtx, token: string): Promise<Doc<"foundingPartnerGrants"> | null> {
  const key = secret();
  const clean = token.trim();
  if (!key || !TOKEN_SHAPE.test(clean)) return null;
  const dot = clean.indexOf(".");
  const publicId = clean.slice(0, dot);
  if (!same(clean.slice(dot + 1), await sign(publicId, key))) return null;
  return ctx.db
    .query("foundingPartnerGrants")
    .withIndex("by_publicId", (q) => q.eq("publicId", publicId))
    .unique();
}

/** Where the invitation link opens: a page that works signed in or not (src/app/(product)/invite/partner/[token]), on the workspace host. */
export function grantPath(token: string): string {
  return `/invite/partner/${token}`;
}

/**
 * The same calendar day `months` later, in UTC; the last day of the month when that day doesn't exist (August 31 plus six
 * months is February 28 or 29). The time of day is kept.
 */
export function addMonths(at: number, months: number): number {
  const date = new Date(at);
  const day = date.getUTCDate();
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1, date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds()));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.getTime();
}

/** Grants that still hold the person's one invitation: everything but a revoked one. */
export const LIVE_STATES: readonly GrantState[] = ["invited", "activating", "active", "ended", "converted"];

/** Whether a delivery state means the email service took the message (it went), as opposed to never going. */
export function deliveryWent(state: DeliveryState): boolean {
  return state === "sent" || state === "delivered" || state === "delayed" || state === "bounced" || state === "complained";
}

export async function grantForCompany(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"foundingPartnerGrants"> | null> {
  const rows = await ctx.db
    .query("foundingPartnerGrants")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(10);
  return rows.find((row) => row.state !== "revoked") ?? null;
}

export function logged(row: Pick<Doc<"foundingPartnerGrants">, "log">, at: number, what: string, by?: string): Doc<"foundingPartnerGrants">["log"] {
  return [...row.log, { at, what: what.slice(0, 300), ...(by ? { by } : {}) }].slice(-100);
}

/**
 * After billing sync (convex/billing.ts storeAccount), once Autumn's record is stored. Idempotent: a duplicate or
 * out-of-order webhook that runs it again changes nothing twice, because each move checks the state it starts from.
 *
 *   activating -> active      Autumn shows the complimentary plan: the months start now.
 *   active -> converted       Autumn shows another plan: the Owner chose to subscribe (their own confirmed purchase).
 *   active -> ended           Autumn shows no plan: Selestial ended it at the end of the months, or the Owner cancelled.
 */
export async function onGrantSynced(ctx: MutationCtx, input: { companyId: Id<"companies">; env: Doc<"billingAccounts">["env"]; projection: Projection; now: number }): Promise<"activated" | "converted" | "ended" | null> {
  const grant = await grantForCompany(ctx, input.companyId);
  if (!grant || (grant.env !== undefined && grant.env !== input.env)) return null;
  const onPlan = input.projection.autumnPlanId === AUTUMN.foundingPartnerPlan && input.projection.plan !== null;
  const subject = { table: "foundingPartnerGrants" as const, id: grant._id };
  if (grant.state === "activating" && onPlan) {
    const activatedAt = input.now;
    const endsAt = addMonths(activatedAt, grant.months);
    await ctx.db.patch(grant._id, { state: "active", activatedAt, endsAt, log: logged(grant, input.now, `Activated: Operate at no charge until ${new Date(endsAt).toISOString().slice(0, 10)}.`), updatedAt: input.now });
    await recordEvent(ctx, { companyId: input.companyId, type: "billing.founding_partner_activated", actor: { kind: "system" }, subject, data: { activatedAt, endsAt, version: grant.offerVersion } });
    return "activated";
  }
  if (grant.state === "active" && !onPlan) {
    const converted = input.projection.plan !== null;
    await ctx.db.patch(grant._id, {
      state: converted ? "converted" : "ended",
      endedAt: input.now,
      endReason: converted ? "converted" : grant.endRequestedAt !== undefined ? "expired" : "plan_ended",
      endNextAt: undefined,
      log: logged(grant, input.now, converted ? `The Owner subscribed (${input.projection.autumnPlanId ?? input.projection.plan}). The complimentary access is over.` : grant.endRequestedAt !== undefined ? "Ended at the end of the complimentary months. Nothing was charged." : "The plan ended before the complimentary months were over."),
      updatedAt: input.now,
    });
    await recordEvent(ctx, { companyId: input.companyId, type: converted ? "billing.founding_partner_converted" : "billing.founding_partner_ended", actor: { kind: "system" }, subject, data: { autumnPlanId: input.projection.autumnPlanId ?? null } });
    return converted ? "converted" : "ended";
  }
  return null;
}

/** A Founding Partner activation billing refused (convex/billing.ts intentAnswered): the grant goes back to waiting. */
export async function activationFailed(ctx: MutationCtx, intent: Doc<"billingIntents">, problem: string | null): Promise<void> {
  const grant = await grantForCompany(ctx, intent.companyId);
  if (!grant || grant.state !== "activating" || grant.intentId !== intent._id) return;
  const now = Date.now();
  await ctx.db.patch(grant._id, {
    state: "invited",
    companyId: undefined,
    env: undefined,
    userId: undefined,
    intentId: undefined,
    activationRequestedAt: undefined,
    log: logged(grant, now, `Activation did not go through: ${problem ?? "billing refused it"}. Nothing was charged; the link can be used again.`),
    updatedAt: now,
  });
}

/**
 * A delivery report from the email service (convex/messaging.ts applyReceipt) for a Founding Partner invitation. True when
 * the report was about one (whatever it said), so the caller stops looking.
 */
export async function applyGrantReceipt(ctx: MutationCtx, input: { providerMessageId: string; outcome: string }): Promise<boolean> {
  const grant = await ctx.db
    .query("foundingPartnerGrants")
    .withIndex("by_provider_message", (q) => q.eq("delivery.providerMessageId", input.providerMessageId))
    .first();
  if (!grant) return false;
  const next = receiptState(grant.delivery.state, input.outcome);
  if (next && next !== grant.delivery.state) {
    const now = Date.now();
    await ctx.db.patch(grant._id, { delivery: { ...grant.delivery, state: next, checkedAt: now }, log: logged(grant, now, `Email ${next} (reported by the email service).`), updatedAt: now });
  }
  return true;
}

/** What a delivery report changes. A final answer (delivered, bounced, complained) is never moved back by a late "delayed". */
export function receiptState(current: DeliveryState, outcome: string): DeliveryState | null {
  const reported: DeliveryState | null = outcome === "delivered" ? "delivered" : outcome === "bounced" ? "bounced" : outcome === "complained" ? "complained" : outcome === "delayed" ? "delayed" : outcome === "failed" || outcome === "suppressed" ? "failed" : null;
  if (!reported) return null;
  const final = current === "delivered" || current === "bounced" || current === "complained";
  if (final && (reported === "delayed" || reported === "delivered")) return null;
  return reported;
}

export const GRANT_TERMS = {
  months: FOUNDING_PARTNER.months,
  version: FOUNDING_PARTNER.version,
} as const;
