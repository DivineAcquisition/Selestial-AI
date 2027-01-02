/**
 * The free fit checks: whether a business is worth any paid step at all (the brief, section 9). They read only
 * the company's own records and what the business's source stated, so they cost nothing, and they run before any
 * contact is looked up or any address verified.
 *
 * Each check answers yes, no or unknown, with its words. A business is suitable only when every check that can be
 * answered says yes and the service area says yes; unknown size or hours never exclude, but an unknown location
 * does, because Prospector never writes to a business it can't place inside the area.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { areaAnswer } from "./area";
import type { CoverageConfig } from "../coverage";
import { onDay } from "./spec";

type Ctx = QueryCtx | MutationCtx;

const SUFFIXES = /\b(the|inc|incorporated|llc|l\.l\.c|ltd|limited|co|corp|corporation|company|pllc|pc|lp|llp|group)\b/g;

/** How two sources' rows are recognized as one business: lower case, no punctuation, no legal suffix. */
export function nameKeyOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s.]/g, " ")
    .replace(SUFFIXES, " ")
    .replace(/[.\s]+/g, " ")
    .trim()
    .slice(0, 120);
}

/** Mail providers whose domain says nothing about which business an address belongs to. */
export const WEBMAIL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "msn.com", "aol.com", "icloud.com", "me.com", "mac.com", "proton.me", "protonmail.com", "gmx.com", "mail.com", "comcast.net", "att.net", "verizon.net", "ymail.com", "zoho.com"]);

/** A bare, lower-case domain from a website or an email address, or null. */
export function domainOf(value: string | undefined | null): string | null {
  if (!value) return null;
  let text = value.trim().toLowerCase();
  if (text.includes("@")) text = text.split("@").pop() ?? "";
  text = text.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#:]/)[0] ?? "";
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(text) || text.length > 120) return null;
  return text;
}

/** The company's own relationships, read once per batch. */
export type Known = {
  customerNames: Set<string>;
  customerDomains: Set<string>;
  openNames: Set<string>;
  openDomains: Set<string>;
  excludedDomains: Set<string>;
  excludedNames: Set<string>;
  excludedEmails: Set<string>;
  /** There were more than one read holds. The rest are asked about one business at a time (`alsoKnown`). */
  more: { customers: boolean; exclusions: boolean };
};

const CUSTOMERS_READ = 4000;
const EXCLUSIONS_READ = 5000;

const OPEN_STAGES = ["new", "qualifying", "quoting"] as const;

export async function knownRecords(ctx: Ctx, companyId: Id<"companies">): Promise<Known> {
  const customers = await ctx.db
    .query("customers")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "active"))
    .take(CUSTOMERS_READ);
  const customerNames = new Set<string>();
  const customerDomains = new Set<string>();
  for (const row of customers) {
    customerNames.add(nameKeyOf(row.name));
    const domain = domainOf(row.email);
    if (domain && !WEBMAIL.has(domain)) customerDomains.add(domain);
  }
  const openNames = new Set<string>();
  const openDomains = new Set<string>();
  for (const stage of OPEN_STAGES) {
    const rows = await ctx.db
      .query("salesOpportunities")
      .withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", stage))
      .order("desc")
      .take(1000);
    for (const row of rows) {
      openNames.add(nameKeyOf(row.title));
      if (row.customerId) {
        const customer = await ctx.db.get(row.customerId);
        if (customer) {
          openNames.add(nameKeyOf(customer.name));
          const domain = domainOf(customer.email);
          if (domain && !WEBMAIL.has(domain)) openDomains.add(domain);
        }
      }
    }
  }
  const exclusions = await ctx.db
    .query("prospectorExclusions")
    .withIndex("by_company_kind_value", (q) => q.eq("companyId", companyId))
    .take(EXCLUSIONS_READ);
  return {
    customerNames,
    customerDomains,
    openNames,
    openDomains,
    excludedDomains: new Set(exclusions.filter((row) => row.kind === "domain").map((row) => row.value)),
    excludedNames: new Set(exclusions.filter((row) => row.kind === "name").map((row) => row.value)),
    excludedEmails: new Set(exclusions.filter((row) => row.kind === "email").map((row) => row.value)),
    more: { customers: customers.length === CUSTOMERS_READ, exclusions: exclusions.length === EXCLUSIONS_READ },
  };
}

type Business = { name: string; nameKey: string; domain?: string | null };

/**
 * Whether one business is an active customer, by its name or its website, however many customers there are: asked of the clients' own search, and
 * decided on the customer's record. A mail provider's domain says nothing about whose customer it is.
 */
export async function isCustomer(ctx: Ctx, companyId: Id<"companies">, business: Business): Promise<boolean> {
  const domain = business.domain && !WEBMAIL.has(business.domain) ? business.domain : null;
  const seen = new Set<string>();
  for (const words of [business.name, domain]) {
    if (!words?.trim()) continue;
    const found = await ctx.db
      .query("clientViews")
      .withSearchIndex("search_text", (q) => q.search("searchText", words.slice(0, 120)).eq("companyId", companyId).eq("view", "all"))
      .take(30);
    for (const row of found) {
      if (seen.has(row.customerId)) continue;
      seen.add(row.customerId);
      const customer = await ctx.db.get(row.customerId);
      if (customer?.status === "active" && (nameKeyOf(customer.name) === business.nameKey || (domain !== null && domainOf(customer.email) === domain))) return true;
    }
  }
  return false;
}

/** Adds to what is known what one read couldn't hold about this business. Nothing to do, and nothing read, for a company that fits in one. */
export async function alsoKnown(ctx: Ctx, companyId: Id<"companies">, known: Known, business: Business): Promise<Known> {
  if (known.more.customers && !known.customerNames.has(business.nameKey) && (await isCustomer(ctx, companyId, business))) known.customerNames.add(business.nameKey);
  if (known.more.exclusions) {
    for (const [kind, value, into] of [["domain", business.domain ?? null, known.excludedDomains], ["name", business.nameKey, known.excludedNames]] as const) {
      if (!value || into.has(value)) continue;
      if (await ctx.db.query("prospectorExclusions").withIndex("by_company_kind_value", (q) => q.eq("companyId", companyId).eq("kind", kind).eq("value", value)).first()) into.add(value);
    }
  }
  return known;
}

export type Check = { key: string; ok: boolean | null; words: string };
export type Verdict = { verdict: "suitable" | "not_suitable" | "unknown"; checks: Check[]; reason: string | null };

/**
 * The checks for one business. Pure, given what was read: `locations` are its places (the headquarters counts
 * when it has none), `targets` the strategy's industries. A business with no industry came from a list the company
 * uploaded without naming one, and counts as within the strategy.
 */
export function checkFit(
  org: Pick<Doc<"prospectorOrganizations">, "name" | "nameKey" | "domain" | "target" | "address" | "employees" | "coolDownUntil" | "stage">,
  locations: readonly Pick<Doc<"prospectorLocations">, "address">[],
  input: { area: CoverageConfig; targets: readonly string[]; known: Known; minEmployees?: number; maxEmployees?: number; now: number },
): Verdict {
  const checks: Check[] = [];
  const { known } = input;

  // US only at launch (docs/prospector/00-audit.md: CASL, UK and EU rules).
  const country = (org.address?.country ?? locations.find((l) => l.address.country)?.address.country ?? "US").toUpperCase();
  checks.push(country === "US" || country === "USA" || country === "UNITED STATES" ? { key: "country", ok: true, words: "In the US." } : { key: "country", ok: false, words: "Outside the US. Prospector doesn't approach businesses abroad." });

  // Inside the area: any of its places, or its only address.
  const places = locations.length ? locations.map((l) => l.address) : org.address ? [org.address] : [];
  const answers = places.map((address) => areaAnswer(input.area, address));
  const inside = answers.find((a) => a.inside === true);
  const unknown = answers.every((a) => a.inside === null);
  checks.push(inside ? { key: "area", ok: true, words: inside.words } : !places.length || unknown ? { key: "area", ok: null, words: answers[0]?.words ?? "No address yet, so it can't be placed in your service area." } : { key: "area", ok: false, words: answers[0]!.words });

  // Only a list the company uploaded without naming an industry has none: the company chose those businesses itself,
  // so they are within the strategy (as the send gate, gate.ts outsideStrategy, already treats them).
  checks.push(
    org.target === undefined
      ? { key: "target", ok: true, words: "From your own list, so not limited to the industries you chose." }
      : input.targets.includes(org.target)
        ? { key: "target", ok: true, words: "One of the industries you chose." }
        : { key: "target", ok: false, words: "Not one of the industries you chose." },
  );

  const domain = org.domain ?? null;
  const customer = known.customerNames.has(org.nameKey) || (domain !== null && known.customerDomains.has(domain));
  checks.push(customer ? { key: "customer", ok: false, words: "Already one of your customers. Prospector never prospects your customers." } : { key: "customer", ok: true, words: "Not one of your customers." });
  const open = known.openNames.has(org.nameKey) || (domain !== null && known.openDomains.has(domain));
  checks.push(open ? { key: "opportunity", ok: false, words: "Already an open opportunity in Sales." } : { key: "opportunity", ok: true, words: "No open opportunity in Sales." });

  const excluded = (domain !== null && known.excludedDomains.has(domain)) || known.excludedNames.has(org.nameKey);
  checks.push(excluded ? { key: "excluded", ok: false, words: "On your do-not-contact list." } : { key: "excluded", ok: true, words: "Not on your do-not-contact list." });

  if (org.coolDownUntil !== undefined && org.coolDownUntil > input.now) checks.push({ key: "recent", ok: false, words: `Contacted recently. Not again before ${onDay(org.coolDownUntil)}.` });
  else checks.push({ key: "recent", ok: true, words: "Not contacted recently." });

  if (org.employees === undefined) checks.push({ key: "size", ok: null, words: "Size unknown; that never excludes a business." });
  else if ((input.minEmployees !== undefined && org.employees < input.minEmployees) || (input.maxEmployees !== undefined && org.employees > input.maxEmployees)) checks.push({ key: "size", ok: false, words: `About ${org.employees} employees, outside the sizes you chose.` });
  else checks.push({ key: "size", ok: true, words: `About ${org.employees} employees.` });

  const failed = checks.find((c) => c.ok === false);
  if (failed) return { verdict: "not_suitable", checks, reason: failed.words };
  const area = checks.find((c) => c.key === "area")!;
  if (area.ok === null) return { verdict: "unknown", checks, reason: area.words };
  return { verdict: "suitable", checks, reason: null };
}
