/**
 * The Expand and Enterprise waitlists (the Owner's brief, section 09): the answers a visitor or a customer gives, checked
 * the same way on the server whichever way they arrive, and the words each answer is shown with.
 *
 * Joining is consent to one thing: being told about that plan's availability. Marketing email and texts are separate,
 * unticked choices, recorded apart (schema.ts waitlistEntries.consent), and never inferred from joining.
 */
import { LOCATION_COUNTS, PLATFORMS, REVENUE_BANDS, TEAM_SIZES, WAITLIST_REASONS, type WaitlistPlan, type WaitlistReason } from "./waitlistOptions";

export const WAITLIST_WORDS = {
  plans: { expand: "Expand", enterprise: "Enterprise" } satisfies Record<WaitlistPlan, string>,
  teamSize: { "1_4": "1–4 cleaners", "5_14": "5–14 cleaners", "15_29": "15–29 cleaners", "30_74": "30–74 cleaners", "75_plus": "75 or more cleaners" } satisfies Record<(typeof TEAM_SIZES)[number], string>,
  locations: { "1": "One location", "2_3": "2–3 locations", "4_10": "4–10 locations", "11_plus": "11 or more locations" } satisfies Record<(typeof LOCATION_COUNTS)[number], string>,
  revenue: { under_25k: "Under $25,000 a month", "25k_100k": "$25,000–$100,000 a month", "100k_250k": "$100,000–$250,000 a month", "250k_1m": "$250,000–$1 million a month", over_1m: "Over $1 million a month" } satisfies Record<(typeof REVENUE_BANDS)[number], string>,
  platform: { none: "Nothing yet", selestial: "Selestial", jobber: "Jobber", housecall_pro: "Housecall Pro", zenmaid: "ZenMaid", launch27: "Launch27", bookingkoala: "BookingKoala", gohighlevel: "GoHighLevel", spreadsheets: "Spreadsheets and calendars", other: "Something else" } satisfies Record<(typeof PLATFORMS)[number], string>,
  reasons: {
    new_locations: "Expand into new locations",
    commercial_accounts: "Acquire commercial accounts",
    service_quality: "Improve service quality",
    larger_workforce: "Manage a larger workforce",
    multiple_businesses: "Centralize multiple businesses",
    advanced_automation: "Implement advanced automation",
    other: "Other",
  } satisfies Record<WaitlistReason, string>,
} as const;

/** What joining agrees to, word for word, kept with the entry. */
export function consentWording(plan: WaitlistPlan): string {
  return `Selestial may email me about ${WAITLIST_WORDS.plans[plan]}'s availability. Nothing else unless I choose it below.`;
}
export const MARKETING_CONSENT_WORDS = "Also send me Selestial product news and offers. You can stop these at any time.";
export const SMS_CONSENT_WORDS = "It's OK to text me at this number about my waitlist place.";

/** The confirmation shown and emailed once an entry is saved (the Owner's brief, section 09). */
export const CONFIRMATION = {
  title: "You’re on the list.",
  body: "We’ll keep you updated as Selestial becomes available for businesses operating at your scale.",
} as const;

export type WaitlistAnswers = {
  plan: WaitlistPlan;
  name: string;
  email: string;
  companyName: string;
  phone?: string;
  teamSize: (typeof TEAM_SIZES)[number];
  locations: (typeof LOCATION_COUNTS)[number];
  revenue?: (typeof REVENUE_BANDS)[number];
  platform: (typeof PLATFORMS)[number];
  reasons: WaitlistReason[];
  otherReason?: string;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === "string" && (list as readonly string[]).includes(value);

/** Lower-cased and trimmed: one entry per plan and address however it is typed. */
export function normalEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** A phone number as typed, kept only if it has 7 to 15 digits. */
export function cleanPhone(phone: string | undefined): string | undefined {
  const value = phone?.trim() ?? "";
  if (!value) return undefined;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 && value.length <= 32 ? value : undefined;
}

/**
 * The answers, checked; or the problem, in words for the person. Unknown choices are refused, never guessed. A phone
 * number is optional; one that doesn't look like a number is refused rather than dropped, so nobody thinks they gave it.
 */
export function checkAnswers(input: Record<string, unknown>): { ok: true; answers: WaitlistAnswers } | { ok: false; problem: string } {
  const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
  const plan = input.plan;
  if (!isOneOf(["expand", "enterprise"] as const, plan)) return { ok: false, problem: "Choose Expand or Enterprise." };
  const name = text(input.name, 120);
  const email = normalEmail(text(input.email, 200));
  const companyName = text(input.companyName, 160);
  if (!name) return { ok: false, problem: "Add your full name." };
  if (!EMAIL.test(email)) return { ok: false, problem: "Add a business email address we can reach you at." };
  if (!companyName) return { ok: false, problem: "Add your cleaning company’s name." };
  const phoneRaw = text(input.phone, 40);
  const phone = cleanPhone(phoneRaw);
  if (phoneRaw && !phone) return { ok: false, problem: "That phone number doesn’t look right. Leave it out, or check the digits." };
  if (!isOneOf(TEAM_SIZES, input.teamSize)) return { ok: false, problem: "Choose your current team size." };
  if (!isOneOf(LOCATION_COUNTS, input.locations)) return { ok: false, problem: "Choose how many locations you operate." };
  const revenue = input.revenue === undefined || input.revenue === "" ? undefined : input.revenue;
  if (revenue !== undefined && !isOneOf(REVENUE_BANDS, revenue)) return { ok: false, problem: "Choose a revenue range, or leave it out." };
  if (!isOneOf(PLATFORMS, input.platform)) return { ok: false, problem: "Choose what you use to run operations today." };
  const reasons = Array.isArray(input.reasons) ? [...new Set(input.reasons)] : [];
  if (reasons.length === 0) return { ok: false, problem: "Choose at least one reason for joining." };
  if (reasons.length > WAITLIST_REASONS.length || !reasons.every((reason) => isOneOf(WAITLIST_REASONS, reason))) return { ok: false, problem: "Choose your reasons from the list." };
  const otherReason = reasons.includes("other") ? text(input.otherReason, 300) : "";
  if (reasons.includes("other") && !otherReason) return { ok: false, problem: "Tell us briefly what else you’d like Selestial to handle." };
  return {
    ok: true,
    answers: { plan, name, email, companyName, ...(phone ? { phone } : {}), teamSize: input.teamSize, locations: input.locations, ...(revenue ? { revenue: revenue as WaitlistAnswers["revenue"] } : {}), platform: input.platform, reasons: reasons as WaitlistReason[], ...(otherReason ? { otherReason } : {}) },
  };
}

/** A team-size band from a count of active cleaners, so a signed-in customer isn't asked what Selestial already knows. */
export function teamSizeFor(activeCleaners: number): WaitlistAnswers["teamSize"] {
  if (activeCleaners < 5) return "1_4";
  if (activeCleaners < 15) return "5_14";
  if (activeCleaners < 30) return "15_29";
  if (activeCleaners < 75) return "30_74";
  return "75_plus";
}
