/**
 * The return-offer rule a case was opened under (lib/retention/returnOfferRule.ts): the revision of "Invite former
 * customers back", how long since the last service, how many offers a week, and the follow-up wait. On its own so the
 * companies and retentionCases tables and the screen can share it without loading Retention's schema.
 */
import { v } from "convex/values";

import { testTagValidator } from "../workflows/testTag";

export const returnOfferPinValidator = v.object({
  revision: v.number(),
  afterDays: v.number(),
  perWeek: v.number(),
  followUpDays: v.optional(v.number()),
  /** The workflow was stopped then: no follow-up is sent (lib/workflows/running.ts). */
  endedAt: v.optional(v.number()),
  /** On a case only: the one-setting test it was assigned to, and which side. */
  test: v.optional(testTagValidator),
});
