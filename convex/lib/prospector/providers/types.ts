/**
 * What every data source answers with (docs/prospector/02-architecture.md §Providers). Discovery, contact finding
 * and verification are separate capabilities; a source may offer any of them, and Prospector never needs all three
 * sources to work. A failure is always one of the honest states with words a person can act on, never the
 * provider's raw error, and says whether the call may have been charged.
 */
import type { ProviderState } from "../spec";

export type Failure = {
  kind: "failure";
  state: Exclude<ProviderState, "available" | "connected">;
  words: string;
  /** Worth trying again later (an outage, a rate limit), as opposed to needing a person. */
  retry: boolean;
};

export type Address = { line1?: string; city?: string; state?: string; postalCode?: string; country?: string; lat?: number; lng?: number };

/**
 * A business a discovery source returned. `domain` is empty when the source knows the place but not a website
 * (Data Axle lists many local businesses with none); such a row needs an address to be kept at all.
 */
export type FoundCompany = { name: string; domain: string; ref?: string; address?: Address; phone?: string; employees?: number };

export type CompanyDetails = {
  name: string;
  domain: string;
  address?: Address;
  employees?: number;
  industry?: string;
  phone?: string;
  description?: string;
};

export type FoundPerson = {
  firstName?: string;
  lastName?: string;
  email: string;
  position?: string;
  seniority?: string;
  department?: string;
  /** 0 to 100. */
  confidence?: number;
  /** "found": the address was seen published; "inferred": built from the domain's pattern. */
  provenance: "found" | "inferred";
  /** The provider's own recent verification, when it gives one. */
  verification?: { status: string; date?: string };
};

export type Usage = { providerUnits: number; costMicros?: number };

export type DiscoverAnswer = ({ kind: "ok"; companies: FoundCompany[] } & Partial<Usage>) | Failure;
export type EnrichAnswer = ({ kind: "ok"; company: CompanyDetails } & Usage) | ({ kind: "not_found" } & Usage) | Failure;
export type PeopleAnswer = ({ kind: "ok"; people: FoundPerson[] } & Usage) | ({ kind: "none" } & Usage) | Failure;
/** "pending": the provider is still checking; ask again later without paying again. "claimed": the person asked the provider to remove them. */
export type VerifyAnswer = ({ kind: "ok"; status: "valid" | "invalid" | "accept_all" | "webmail" | "disposable" | "unknown"; score?: number } & Usage) | { kind: "pending" } | { kind: "claimed" } | Failure;

export type DiscoverInput = {
  /** Places to look, as "City, ST" pairs and states. */
  places: { city?: string; state: string }[];
  keywords: readonly string[];
  limit: number;
};

/** What a source says about one person from their address: who they are and what they do there. */
export type PersonDetails = { firstName?: string; lastName?: string; title?: string; role?: string; seniority?: string; domain?: string; company?: string };

/** One named person's address. "claimed": the person asked the provider to remove their data. */
export type FinderAnswer = ({ kind: "ok"; person: FoundPerson } & Usage) | ({ kind: "none" } & Usage) | { kind: "claimed" } | Failure;
export type PersonAnswer = ({ kind: "ok"; person: PersonDetails } & Usage) | ({ kind: "not_found" } & Usage) | { kind: "claimed" } | Failure;
export type CombinedAnswer = ({ kind: "ok"; person: PersonDetails | null; company: CompanyDetails | null } & Usage) | ({ kind: "not_found" } & Usage) | { kind: "claimed" } | Failure;
