/**
 * Turnstile checks on Selestial's public forms, counted per day (convex/formVerification.ts). Vercel keeps runtime
 * logs for a day on the current plan, so a week of observing needs its own counts. A row is a count of identical
 * outcomes: nobody is identified, and nothing from a form, a token or an address is kept.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { BUSINESS_RESULTS, SAMPLES, VERIFICATION_MODES, VERIFICATION_OUTCOMES, VERIFICATION_REASONS, VERIFIED_FORMS } from "./words";

export const verificationFields = {
  form: literals(VERIFIED_FORMS),
  mode: literals(VERIFICATION_MODES),
  outcome: literals(VERIFICATION_OUTCOMES),
  reason: literals(VERIFICATION_REASONS),
  business: literals(BUSINESS_RESULTS),
  sample: literals(SAMPLES),
  /** One of the form's own host names, or "other". Never a host name a request merely claimed. */
  host: v.string(),
};

export const formVerificationTables = {
  formVerificationDays: defineTable({
    /** YYYY-MM-DD in UTC. */
    day: v.string(),
    ...verificationFields,
    count: v.number(),
    /** Total time the checks took, for an average. */
    msTotal: v.number(),
    lastAt: v.number(),
    /** The short commit of the site that sent the last one. */
    deployment: v.string(),
  })
    .index("by_day_outcome", ["day", "form", "mode", "host", "outcome", "reason", "business", "sample"])
    .index("by_form_day", ["form", "day"]),
};
