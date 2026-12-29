/**
 * The ways into a booking that name something in advance: a link to one service, size or schedule. The link only points at
 * choices the published page already offers; a price, a discount, a promise or who somebody is can't be put in one. A referral
 * code may ride along: it says somebody sent them, never what anything costs. What it
 * names is checked against this company's own published version when the visitor's ZIP code is, and anything that isn't
 * there is left out without a word, so an old link still opens the page.
 */
import { v } from "convex/values";

import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { Loaded } from "./session";

export const wantedValidator = v.object({ service: v.optional(v.string()), size: v.optional(v.string()), every: v.optional(v.string()), /** A referral code, matched apart from everything else (referral.ts). */ ref: v.optional(v.string()) });
export type Wanted = typeof wantedValidator.type;

/** The parts of a link that are really offered here. */
export function checkedWant(L: Pick<Loaded, "offered" | "plan" | "def" | "policyFor">, want: Wanted): { serviceKey?: string; schedule?: string; home?: { sizeKey: string; area: number } } {
  const row = want.service && want.service.length <= 80 ? L.offered.find((r) => r.service.key === want.service && !L.policyFor(r.service.key).missing) : undefined;
  const recurring = row?.spec.modifiers.recurring;
  const repeats = row && L.def.services.showFrequencies && recurring?.enabled && row.spec.pricing.method !== "recurring_package" && recurring.options.some((o) => o.schedule === want.every);
  const area = L.plan.area;
  const card = area?.kind === "cards" ? area.cards.find((c) => c.key === want.size) : undefined;
  return {
    ...(row ? { serviceKey: row.service.key } : {}),
    ...(repeats ? { schedule: want.every } : {}),
    ...(card ? { home: { sizeKey: card.key, area: card.facts.area! } } : {}),
  };
}

/** Starts a new booking with what its link named. The visitor still confirms each step, and can change all of it. */
export async function applyWanted(ctx: MutationCtx, session: Doc<"bookingSessions">, L: Loaded, want: Wanted | undefined): Promise<void> {
  if (!want || session.inArea === false) return;
  const { serviceKey, schedule, home } = checkedWant(L, want);
  if (!serviceKey && !home) return;
  await ctx.db.patch(session._id, {
    ...(home ? { home: { ...session.home, ...home } } : {}),
    ...(serviceKey ? { selection: { serviceKey, ...(schedule ? { schedule } : {}), addOns: [], answers: {} } } : {}),
  });
}
