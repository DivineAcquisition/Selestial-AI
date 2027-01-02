/**
 * What a company switched on beyond one booked visit. Each is its own switch in the booking rules, off until an Owner
 * turns it on, and each works without the others. Turning one off stops new sales at once: what is already paid for, and
 * every visit and plan already made, carries on (docs/booking/00-architecture.md, sections 12 to 14).
 *
 *  pairs          two visits sold as one purchase (pairs.ts)
 *  plans          recurring visits and monthly memberships that start from the booking page (enroll.ts)
 *  holds          the rest of a booking reserved on the customer's card before the visit, with their consent (lib/finance/holds.ts)
 *  auto_balance   the rest of a booking collected from the customer's saved card, with their consent (lib/finance/savedCard.ts)
 *  credits        customers use credit the company gave them, after proving the email on file is theirs (credit.ts)
 *  referrals      customers share a code that names them, and earn credit when somebody new books with it (referral.ts)
 *
 * `BOOKING_CAPABILITIES_OFF` (comma separated) is Selestial's own stop for every company at once.
 */
import { v } from "convex/values";

export const CAPABILITIES = ["pairs", "plans", "auto_balance", "credits", "referrals", "holds"] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const capabilitiesValidator = v.object({ pairs: v.optional(v.boolean()), plans: v.optional(v.boolean()), auto_balance: v.optional(v.boolean()), credits: v.optional(v.boolean()), referrals: v.optional(v.boolean()), holds: v.optional(v.boolean()) });
export type Capabilities = typeof capabilitiesValidator.type;

function stopped(name: Capability): boolean {
  return (process.env.BOOKING_CAPABILITIES_OFF ?? "").split(",").some((part) => part.trim() === name);
}

export function capabilityOn(settings: { capabilities?: Capabilities } | null, name: Capability): boolean {
  return settings?.capabilities?.[name] === true && !stopped(name);
}

/** Only what is on is kept, so a company that never used any of it has nothing stored. */
export function normalizeCapabilities(input: Capabilities | undefined): Capabilities | undefined {
  const on = CAPABILITIES.filter((name) => input?.[name] === true);
  return on.length ? (Object.fromEntries(on.map((name) => [name, true])) as Capabilities) : undefined;
}
