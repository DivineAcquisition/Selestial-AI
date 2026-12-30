/**
 * The agreement's exact wording, built on the server from the product's own clause library (convex/lib/agreements/clauses.ts)
 * so one legal review covers the page and the product. Nothing here is reworded: a change to a clause there changes the text
 * here, changes its fingerprint, and takes the page off the site until someone has reviewed the new words.
 */
import { createHash } from "node:crypto";

import { clause } from "../../../convex/lib/agreements/clauses";
import { AGREEMENT_KINDS, type AgreementKind, type AgreementText } from "./agreement";

const START = ["parties", "services_scope", "exclusions_standards", "schedule_frequency", "pricing_payment"];
const MIDDLE = ["supplies_equipment", "access_property", "rescheduling_cancellation", "lockout_no_access", "concerns_corrective", "additional_work", "damage_reporting", "insurance_liability"];
const END = ["governing_law", "amendments_notices", "signatures"];

/** Automatic renewal, deposits and late fees are left out on purpose: their rules differ most from state to state. */
const CLAUSES: Record<AgreementKind, string[]> = {
  regular: [...START, "price_changes", ...MIDDLE, "term_renewal", "manual_renewal", "termination", ...END],
  once: [...START, ...MIDDLE, "one_time_term", ...END],
};

/** Beside a clause, in plain words: why it's there. Not part of the agreement, and not in the fingerprint. */
const NOTES: Record<string, string> = {
  services_scope: "Write what you’d point at in the room. “General cleaning” means something different to everyone.",
  exclusions_standards: "This is the line that ends the argument about the oven.",
  pricing_payment: "One price, one due date. Never write a card number in here.",
  price_changes: "Your costs go up. Say now how you’ll tell them.",
  access_property: "Say how you get in, not the code itself. This paper gets passed around.",
  rescheduling_cancellation: "Pick a number you’d really charge. A fee you never use isn’t a rule.",
  concerns_corrective: "Going back to fix it costs less than a bad review. Say you will.",
  damage_reporting: "Same day, with a photo, from either side.",
  insurance_liability: "Check this one with your insurer as well as your lawyer.",
  termination: "An easy way out makes it easier to say yes.",
};

export const agreementFor = (kind: AgreementKind): AgreementText => ({
  kind,
  clauses: CLAUSES[kind].map((key) => {
    const { title, body } = clause(key);
    return { key, title, body, note: NOTES[key] ?? null };
  }),
});

export const AGREEMENTS: AgreementText[] = AGREEMENT_KINDS.map(agreementFor);

/** Changes when any title or word of either agreement changes. */
export const agreementFingerprint = (): string =>
  createHash("sha256")
    .update(JSON.stringify(AGREEMENTS.map((agreement) => [agreement.kind, agreement.clauses.map((row) => [row.title, row.body])])))
    .digest("hex")
    .slice(0, 16);

/**
 * The recorded legal review. Null until a lawyer has read these exact words and the Owner has confirmed it; then the day, who
 * reviewed it (a role, never a name without their say-so) and the fingerprint of what they read. The page can't be published
 * without it: src/lib/resources/agreement.test.ts.
 */
export const LEGAL_REVIEW: { on: string; by: string; fingerprint: string } | null = null;
