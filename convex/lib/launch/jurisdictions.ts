/**
 * Which agreement text may be used where. Pure.
 *
 * Two different things are kept apart here on purpose:
 *  - SOURCES is reading: official pages on rules that often touch cleaning agreements, with when each was looked at. It is
 *    never a survey of the law, says nothing about whether a text complies, and approves nothing.
 *  - A review (agreementJurisdictions) is a named, qualified person's, recorded against the exact text and state. Only
 *    that lets a launch approve a text for use. Reading more sources never turns into one.
 */
import { contentHash } from "../agreements/compose";
import { docType, type DocType } from "../agreements/catalog";
import { stateName } from "../usStates";

export type Source = {
  /** "US" for federal, otherwise the state. */
  where: string;
  title: string;
  authority: string;
  url: string;
  topic: "cancellation" | "renewal";
  /** The day the rule took effect, only where the official page says so. */
  effectiveOn?: string;
  retrievedOn: string;
  /** When it might matter to a cleaning agreement, and for whom. */
  applies: string;
  consumersOnly: boolean;
  /** Clauses a reviewer should read against it (lib/agreements/clauses.ts). */
  clauses: string[];
};

const READ = "2026-12-27";
export const SOURCES: readonly Source[] = [
  { where: "US", title: "16 CFR Part 429: cooling-off period for sales made at homes", authority: "Federal Trade Commission, eCFR", url: "https://www.ecfr.gov/current/title-16/chapter-I/subchapter-D/part-429", topic: "cancellation", retrievedOn: READ, applies: "May apply when a consumer agrees to a service in their own home, not when they book online. A reviewer decides.", consumersOnly: true, clauses: ["rescheduling_cancellation", "termination"] },
  { where: "MD", title: "Commercial Law § 14-1329: automatic renewals", authority: "Maryland General Assembly", url: "https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gcl&section=14-1329&enactments=true", topic: "renewal", effectiveOn: "2026-06-01", retrievedOn: READ, applies: "Consumer agreements that renew by themselves: disclosure, consent, notice and how to cancel.", consumersOnly: true, clauses: ["auto_renewal", "term_renewal", "termination"] },
  { where: "TX", title: "Door-to-door sales and the three-day right to cancel", authority: "Attorney General of Texas", url: "https://www.texasattorneygeneral.gov/consumer-protection/home-real-estate-and-travel/door-door-sales-3-day-right-rescission", topic: "cancellation", retrievedOn: READ, applies: "Consumer sales made away from the seller's place of business. The guide cites Business & Commerce Code chapter 601.", consumersOnly: true, clauses: ["rescheduling_cancellation", "termination"] },
  { where: "CA", title: "Business and Professions Code § 17600 and following: automatic renewals", authority: "California Legislative Information", url: "https://leginfo.legislature.ca.gov/faces/codes_displayText.xhtml?lawCode=BPC&division=7.&title=&part=3.&chapter=1.&article=9.", topic: "renewal", retrievedOn: READ, applies: "Consumer agreements that renew by themselves. Changes apply to agreements made, amended or extended from July 1, 2025.", consumersOnly: true, clauses: ["auto_renewal", "term_renewal", "termination"] },
  { where: "FL", title: "Florida Statutes § 501.165: automatic renewal of service contracts", authority: "The Florida Senate", url: "https://m.flsenate.gov/Statutes/501.165", topic: "renewal", retrievedOn: READ, applies: "Consumer service contracts that renew by themselves for more than a month.", consumersOnly: true, clauses: ["auto_renewal", "term_renewal", "termination"] },
  { where: "NY", title: "General Obligations Law § 5-903: automatic renewal of service contracts", authority: "New York State Senate", url: "https://www.nysenate.gov/legislation/laws/GOB/5-903", topic: "renewal", retrievedOn: READ, applies: "Service and maintenance contracts that renew by themselves. Business customers may be covered too.", consumersOnly: false, clauses: ["auto_renewal", "term_renewal"] },
  { where: "NY", title: "General Business Law § 527-a: automatic renewal practices", authority: "New York State Senate", url: "https://legislation.nysenate.gov/pdf/laws/GBS527-A", topic: "renewal", retrievedOn: READ, applies: "Consumer offers that renew by themselves: consent, notice and how to cancel.", consumersOnly: true, clauses: ["auto_renewal", "termination"] },
];
/** A source older than this is looked at again before anyone relies on it. */
export const SOURCE_MONTHS = 6;

export const isConsumer = (type: DocType) => type.family === "Customer service";

export function sourcesFor(state: string, key: string): Source[] {
  const type = docType(key);
  return SOURCES.filter((row) => (row.where === "US" || row.where === state) && (!row.consumersOnly || isConsumer(type)));
}

type Clauses = readonly { key: string; title: string; body: string }[];
/** The exact words a review covers. One changed word, and it is a different text. */
export const textHash = (clauses: Clauses): string => contentHash(clauses.map((row) => `${row.key}\n${row.title}\n${row.body}`).join("\n\n"));

export type Review = { state: string; docType: string; textHash: string; status: "reviewed" | "unresolved"; reviewer: string; reviewedOn: string; reviewAgainOn: string; note?: string };
export type Coverage = { ok: true; review: Review } | { ok: false; why: "unknown_state" | "none" | "unresolved" | "text_changed" | "out_of_date"; words: string };

/** Whether this exact text is covered for this state today. Anything less than a current review of these words is a no, with the gap named. */
export function coverageOf(reviews: readonly Review[], want: { state: string; docType: string; textHash: string; today: string }): Coverage {
  const name = stateName(want.state);
  if (!name) return { ok: false, why: "unknown_state", words: `"${want.state}" isn't a US state or territory Selestial knows.` };
  const mine = reviews.filter((row) => row.state === want.state && row.docType === want.docType).sort((a, b) => b.reviewedOn.localeCompare(a.reviewedOn));
  const label = docType(want.docType).label;
  if (!mine.length) return { ok: false, why: "none", words: `No qualified person has reviewed the ${label} text for ${name} yet.` };
  const same = mine.find((row) => row.textHash === want.textHash);
  if (!same) return { ok: false, why: "text_changed", words: `The ${label} text changed since it was reviewed for ${name}, so the new words need a review.` };
  if (same.status === "unresolved") return { ok: false, why: "unresolved", words: `The ${name} review of the ${label} text left something open${same.note ? `: ${same.note}` : "."}` };
  if (same.reviewAgainOn <= want.today) return { ok: false, why: "out_of_date", words: `The ${name} review of the ${label} text was due again on ${same.reviewAgainOn}.` };
  return { ok: true, review: same };
}
