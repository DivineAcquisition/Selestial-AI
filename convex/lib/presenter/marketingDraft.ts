/**
 * Marketing's prepared draft on the presenter demo (docs/presenter/scenarios-recruiter-marketing.md). On the demo
 * every model is a prepared response (identity.ts modelChoice), and Marketing's mock writer answers only what it is
 * given: lib/marketing/drafter.ts hands it this answer on the presenter demo. Kept apart from the scenario so the
 * writer does not import the scenario kit.
 */
import type { DraftInput, DraftOutput } from "../marketing/drafter";
import { COMPANY } from "./dataset";

export const GUARANTEE = "Not happy with a room? Tell us within 24 hours and we re-clean it free.";

/** Said at the start of every prepared draft's note, so nobody takes it for live generation. */
export const PREPARED_DRAFT_NOTE = "Prepared demonstration draft (no AI model was called).";

/**
 * Marketing's draft on the presenter demo: the same answer every time, inside every stage rule (Google's lengths,
 * only the claim Juniper confirmed, prices from its published services) so the Owner can approve it as written.
 */
export function preparedCampaignDraft(input: DraftInput): DraftOutput {
  const company = input.company || COMPANY.name;
  // The writer is told the channel in words (CHANNEL_WORDS). Keywords and callouts are kept only for Google Search.
  const meta = /meta/i.test(input.channel);
  const google = !meta;
  return {
    goalWhy: `${company} has open weekday mornings in Central Austin this month. A deep clean fills a whole morning, so a few bookings fill the gaps before the holidays.`,
    audienceWho: "Households in Central Austin who want a thorough deep clean before guests arrive and can let a cleaner in on a weekday.",
    exclusions: ["People looking for cleaning jobs"],
    offer: {
      kind: "fast_quote",
      headline: "Your deep-clean price in minutes",
      terms: "",
      problem: "The holidays are close and the deep clean keeps slipping to next weekend.",
      promise: "A thorough deep clean on a weekday that suits you, booked online with the price shown first.",
      proof: [GUARANTEE],
      callToAction: "See your price and book",
    },
    creative: {
      primaryTexts: meta ? ["Weekday deep cleans in Central Austin. See your price and book online in minutes.", "Baseboards, cabinet fronts and detailed bathrooms, on a weekday that suits you."] : [],
      headlines: [
        "Deep Cleans in Central Austin",
        "Weekday Deep Clean Openings",
        "Book a Deep Clean Online",
        "See Your Price in Minutes",
        "Baseboards, Cabinets & More",
        "Tuesday to Thursday Openings",
        "Deep Clean From $220",
        "Re-Clean Guarantee",
      ].slice(0, meta ? 5 : 15),
      descriptions: [
        "Everything in a standard clean, plus baseboards, cabinet fronts and detailed bathrooms.",
        "Choose a weekday time that suits you and book online. Your price is shown first.",
        "Not happy with a room? Tell us within 24 hours and we re-clean it free.",
      ],
      cta: meta ? "BOOK_NOW" : undefined,
      keywords: google ? ["deep cleaning austin", "deep house cleaning austin", "house deep clean near me", "home cleaning service austin"] : [],
      negativeKeywords: google ? ["jobs", "hiring", "diy", "supplies"] : [],
      callouts: google ? ["Book online", "Price before you book", "Re-clean guarantee", "Weekday openings"] : [],
    },
    salesNote: "They saw a weekday deep clean in Central Austin, priced online before booking, and the re-clean guarantee. Answer within 10 minutes and offer the next Tuesday to Thursday morning.",
    notes: `${PREPARED_DRAFT_NOTE} Check the weekday openings are still free before launch, and add a real photo from a job if you want one.`,
  };
}
