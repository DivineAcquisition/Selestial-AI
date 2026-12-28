/**
 * Official pages on rules that often touch cleaning agreements, with when each was read, shown beside the terms for an
 * Owner who wants to look. Pure. It is not a survey of the law and says nothing about whether a text complies.
 *
 * Nothing here holds an agreement back: the Owner reads the text and approves it when they approve their launch.
 */
import { contentHash } from "../agreements/compose";
import { docType, type DocType } from "../agreements/catalog";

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
  /** The clauses it is about (lib/agreements/clauses.ts). */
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
/** Names the exact words the Owner had on screen. One changed word, and it is a different text. */
export const textHash = (clauses: Clauses): string => contentHash(clauses.map((row) => `${row.key}\n${row.title}\n${row.body}`).join("\n\n"));
