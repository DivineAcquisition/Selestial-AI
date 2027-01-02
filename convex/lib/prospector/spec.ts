/**
 * Prospector's vocabulary (docs/prospector/02-architecture.md): the commercial segments it can target, the
 * roles that buy cleaning, the states its records move through and the defaults the Owner chose
 * (docs/prospector/01-decisions.md, decision 4). Everything here is plain data shared by the backend and
 * the screens, so one word means one thing everywhere.
 *
 * A segment is a kind of business to approach. It never implies a cleaning capability: targeting
 * restaurants does not mean the company cleans kitchen exhaust. What Prospector may offer comes only from
 * the company's own published services and confirmed claims.
 */
import { v } from "convex/values";

import { literals } from "../statuses";

// ── Segments ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * Prospector's general release (the Owner's decision of December 18, 2026). Work from before it (a research batch
 * queued, an email prepared or approved, the first-email review approved) never resumes on its own: a batch is
 * cancelled and an email waits for a fresh approval, so nothing dormant goes out because the release flag changed.
 * Before this time production refused every Prospector write, so only test backends can hold such work.
 */
export const GENERAL_RELEASE_AT = Date.UTC(2026, 11, 18);
export const DORMANT_WORDS = "Prepared before Prospector's general release, so it waits for you to approve it again before it goes.";

export const SEGMENTS = [
  "property_management",
  "multifamily",
  "office",
  "fitness",
  "restaurant",
  "retail",
  "warehouse",
  "industrial",
  "hospitality",
  "medical",
  "education",
  "vacation_rental",
  // Added at the general release (December 18, 2026), each its own preset.
  "dental",
  "childcare",
  "dealership",
  "worship",
  "coworking",
] as const;
export type Segment = (typeof SEGMENTS)[number];

export const ROLES = [
  "facilities_manager",
  "property_manager",
  "community_manager",
  "regional_manager",
  "office_manager",
  "general_manager",
  "operations_manager",
  "owner_operator",
  "purchasing",
  "other",
] as const;
export type Role = (typeof ROLES)[number];
export const roleValidator = literals(ROLES);

export const ROLE_WORDS: Record<Role, string> = {
  facilities_manager: "Facilities manager",
  property_manager: "Property manager",
  community_manager: "Community manager",
  regional_manager: "Regional or area manager",
  office_manager: "Office manager",
  general_manager: "General manager",
  operations_manager: "Operations manager",
  owner_operator: "Owner or operator",
  purchasing: "Purchasing or procurement",
  other: "Another role",
};

/**
 * One way in, in plain words. Each angle needs a published service that fits it; an angle whose service the
 * company does not publish is never used (lib/prospector/compose.ts). The pitches promise nothing: no
 * reliability, availability, schedule or price, which only the company's confirmed claims may state.
 */
export const ANGLES = ["walkthrough_proposal", "backup_coverage", "common_areas", "turnover_support", "more_locations", "scope_review"] as const;
export type Angle = (typeof ANGLES)[number];

export const ANGLE_WORDS: Record<Angle, { label: string; pitch: string }> = {
  walkthrough_proposal: { label: "Walkthrough and tailored proposal", pitch: "a short walkthrough so we can put together a cleaning proposal that fits the space" },
  backup_coverage: { label: "Backup coverage", pitch: "being a backup option for times your current cleaning falls through" },
  common_areas: { label: "Common-area cleaning", pitch: "regular cleaning of lobbies, hallways, stairwells and other shared spaces" },
  turnover_support: { label: "Turnover support", pitch: "cleaning between residents or guests" },
  more_locations: { label: "Additional locations", pitch: "cleaning for your locations in our area" },
  scope_review: { label: "Cleaning scope review", pitch: "a quick review of what your current cleaning covers and what it misses" },
};

export type SegmentDef = {
  label: string;
  /** One line under the card. */
  blurb: string;
  /** The roles Prospector looks for first, in order. */
  roles: readonly Role[];
  /** The angles that suit this kind of business, in order of preference. */
  angles: readonly Angle[];
  /** Words a data source understands for this segment (Hunter's industry filter, uploaded-list matching). */
  keywords: readonly string[];
  /** Usually reached through a management company rather than the building's owner. */
  managed: boolean;
};

export const SEGMENT_DEFS: Record<Segment, SegmentDef> = {
  property_management: {
    label: "Property managers",
    blurb: "Companies that run buildings for owners and choose their vendors.",
    roles: ["property_manager", "regional_manager", "facilities_manager", "operations_manager"],
    angles: ["common_areas", "turnover_support", "more_locations", "walkthrough_proposal"],
    keywords: ["property management", "real estate management", "property manager"],
    managed: false,
  },
  multifamily: {
    label: "Apartment communities",
    blurb: "Multifamily communities and their common areas.",
    roles: ["community_manager", "property_manager", "regional_manager"],
    angles: ["common_areas", "turnover_support", "walkthrough_proposal"],
    keywords: ["apartments", "apartment community", "multifamily", "residential community"],
    managed: true,
  },
  office: {
    label: "Offices",
    blurb: "Offices and professional buildings.",
    roles: ["office_manager", "facilities_manager", "operations_manager", "owner_operator"],
    angles: ["walkthrough_proposal", "scope_review", "backup_coverage"],
    keywords: ["office", "professional services", "law firm", "accounting", "insurance agency", "financial services"],
    managed: true,
  },
  fitness: {
    label: "Gyms and studios",
    blurb: "Gyms, fitness studios and climbing walls.",
    roles: ["general_manager", "owner_operator", "operations_manager"],
    angles: ["walkthrough_proposal", "backup_coverage", "more_locations"],
    keywords: ["gym", "fitness", "fitness studio", "yoga studio", "health club"],
    managed: false,
  },
  restaurant: {
    label: "Restaurants and cafés",
    blurb: "Dining rooms, front of house and restrooms. Kitchen work only if you publish it.",
    roles: ["general_manager", "owner_operator", "operations_manager"],
    angles: ["walkthrough_proposal", "backup_coverage", "more_locations"],
    keywords: ["restaurant", "cafe", "coffee shop", "bakery", "bar"],
    managed: false,
  },
  retail: {
    label: "Retail and shopping centers",
    blurb: "Stores, showrooms and shopping centers.",
    roles: ["general_manager", "regional_manager", "facilities_manager", "owner_operator"],
    angles: ["walkthrough_proposal", "more_locations", "backup_coverage"],
    keywords: ["retail", "store", "shopping center", "showroom", "boutique"],
    managed: true,
  },
  warehouse: {
    label: "Warehouses and distribution",
    blurb: "Warehouses, distribution centers and their offices and break rooms.",
    roles: ["facilities_manager", "operations_manager", "general_manager"],
    angles: ["walkthrough_proposal", "scope_review"],
    keywords: ["warehouse", "distribution", "logistics", "fulfillment"],
    managed: true,
  },
  industrial: {
    label: "Industrial and other facilities",
    blurb: "Light industrial sites, workshops and other commercial facilities.",
    roles: ["facilities_manager", "operations_manager", "general_manager"],
    angles: ["walkthrough_proposal", "scope_review"],
    keywords: ["manufacturing", "industrial", "facility", "workshop"],
    managed: true,
  },
  hospitality: {
    label: "Hotels and hospitality",
    blurb: "Hotels, inns and event spaces.",
    roles: ["general_manager", "operations_manager", "owner_operator"],
    angles: ["backup_coverage", "walkthrough_proposal", "turnover_support"],
    keywords: ["hotel", "inn", "hospitality", "event venue", "bed and breakfast"],
    managed: false,
  },
  medical: {
    label: "Medical offices",
    blurb: "Clinics and practices. Medical-grade cleaning only if you publish it.",
    roles: ["office_manager", "operations_manager", "owner_operator"],
    angles: ["walkthrough_proposal", "scope_review", "backup_coverage"],
    keywords: ["medical office", "clinic", "chiropractor", "physical therapy", "veterinary"],
    managed: true,
  },
  education: {
    label: "Schools and community buildings",
    blurb: "Private schools, learning centers and community buildings.",
    roles: ["facilities_manager", "operations_manager", "office_manager"],
    angles: ["walkthrough_proposal", "backup_coverage"],
    keywords: ["school", "private school", "learning center", "tutoring center", "community center"],
    managed: false,
  },
  vacation_rental: {
    label: "Short-term rental operators",
    blurb: "Vacation-rental managers and operators with several homes.",
    roles: ["operations_manager", "owner_operator", "property_manager"],
    angles: ["turnover_support", "backup_coverage", "more_locations"],
    keywords: ["vacation rental", "short-term rental", "vacation rental management", "property management"],
    managed: false,
  },
  dental: {
    label: "Dental practices",
    blurb: "Dentists, orthodontists and oral surgeons. Clinical-area cleaning only if you publish it.",
    roles: ["office_manager", "owner_operator", "operations_manager"],
    angles: ["walkthrough_proposal", "scope_review", "backup_coverage"],
    keywords: ["dental office", "dentist", "dental practice", "orthodontist", "oral surgery"],
    managed: true,
  },
  childcare: {
    label: "Daycare and childcare",
    blurb: "Daycare centers, preschools and early-learning centers.",
    roles: ["owner_operator", "general_manager", "operations_manager"],
    angles: ["walkthrough_proposal", "backup_coverage", "more_locations"],
    keywords: ["daycare", "childcare", "child care center", "preschool", "early learning"],
    managed: false,
  },
  dealership: {
    label: "Dealerships",
    blurb: "Car, truck and equipment dealerships: showrooms, offices and service lounges.",
    roles: ["general_manager", "operations_manager", "facilities_manager"],
    angles: ["walkthrough_proposal", "more_locations", "scope_review"],
    keywords: ["car dealership", "auto dealer", "dealership", "motorcycle dealer", "rv dealer"],
    managed: false,
  },
  worship: {
    label: "Places of worship",
    blurb: "Churches, synagogues, mosques and temples, and their halls and offices.",
    roles: ["facilities_manager", "office_manager", "operations_manager"],
    angles: ["walkthrough_proposal", "backup_coverage"],
    keywords: ["church", "synagogue", "mosque", "temple", "religious organization"],
    managed: false,
  },
  coworking: {
    label: "Coworking spaces",
    blurb: "Shared offices and flexible workspaces with members in and out all day.",
    roles: ["general_manager", "operations_manager", "facilities_manager"],
    angles: ["walkthrough_proposal", "backup_coverage", "more_locations"],
    keywords: ["coworking", "coworking space", "shared office", "flexible workspace", "executive suites"],
    managed: false,
  },
};

/** An owner-defined category: its own label and the words to find it by. */
export const customSegmentValidator = v.object({ key: v.string(), label: v.string(), keywords: v.array(v.string()) });
export type CustomSegment = typeof customSegmentValidator.type;

/** A target is a built-in segment or `custom:<key>`. */
export const isSegment = (value: string): value is Segment => (SEGMENTS as readonly string[]).includes(value);

// ── Modes and defaults ────────────────────────────────────────────────────────────────────────────────

/** Decision 7: depth and review differ; verification, fit, frequency, suppression and opt-outs do not. */
export const MODES = ["focused", "broader"] as const;
export type Mode = (typeof MODES)[number];
export const modeValidator = literals(MODES);

export const MODE_WORDS: Record<Mode, { label: string; summary: string }> = {
  focused: { label: "Focused research", summary: "About 10 to 25 well-researched accounts a week, each email written from verified facts. You review Prospector's first email; once you approve it, the rest go within your limits and you're told what went." },
  broader: { label: "Broader outreach", summary: "More accounts with lighter research. You review Prospector's first email; once you approve it, the rest go within your limits and you're told what went." },
};

/** Decision 4 ("careful start"). All adjustable in Prospector's Playbook, within the ceilings below. */
export const DEFAULTS = {
  monthlyCreditCap: 1000,
  firstBatch: 50,
  /** New businesses contacted per weekday per mailbox, and what it rises to once the mailbox has a clean record. */
  dailyNew: 15,
  dailyNewAfterRamp: 30,
  rampAfterDays: 14,
  /** The bounce rate above which the ramp waits, and above which sending stops for a person to look. */
  rampMaxBounceRate: 0.03,
  stopBounceRate: 0.08,
  followUps: 2,
  /** Business days after the previous email. */
  followUpDays: [3, 7],
  coolDownDays: 90,
  sendStartHour: 8,
  sendEndHour: 17,
  /** Focused mode's weekly ceiling on new accounts. */
  focusedWeekly: 25,
  /** A prospect's qualifying questions before Prospector hands off with what it has (decision 5's guard). */
  maxQualifyingTurns: 2,
  /** Business days Prospector waits for an answer to its questions before handing off with what it has. */
  answerWaitDays: 3,
} as const;

export const CEILINGS = {
  monthlyCreditCap: 5000,
  firstBatch: 100,
  dailyNew: 50,
  followUps: 3,
  followUpDay: 21,
  coolDownDaysMin: 30,
  coolDownDaysMax: 365,
} as const;

// ── Records ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * Where an organization stands. Ownership is separate (`owner`): once Sales owns it Prospector writes to no
 * one there, whatever the stage says.
 */
export const STAGES = ["new", "set_aside", "suitable", "researched", "ready", "contacted", "replied", "handed_off", "finished", "do_not_contact"] as const;
export type Stage = (typeof STAGES)[number];
export const stageValidator = literals(STAGES);

export const STAGE_WORDS: Record<Stage, string> = {
  new: "Found",
  set_aside: "Set aside",
  suitable: "Suitable",
  researched: "Researched",
  ready: "Ready to contact",
  contacted: "Contacted",
  replied: "Replied",
  handed_off: "With Sales",
  finished: "No reply",
  do_not_contact: "Do not contact",
};

export const ORG_KINDS = ["business", "management_company", "owner"] as const;
export type OrgKind = (typeof ORG_KINDS)[number];

export const SOURCES = ["upload", "hunter", "apollo", "data_axle", "website", "manual", "referral", "directory"] as const;
export type SourceKind = (typeof SOURCES)[number];
export const sourceKindValidator = literals(SOURCES);

export const SOURCE_WORDS: Record<SourceKind, string> = {
  upload: "Your uploaded list",
  hunter: "Hunter",
  apollo: "Apollo",
  data_axle: "Data Axle",
  website: "The business's own website",
  manual: "Added by your team",
  referral: "Referred in a reply",
  directory: "the business directory (Overture Maps)",
};

/** A verification answer, mapped from each provider's own words. "stale" is computed from age, not returned. */
export const VERIFICATIONS = ["valid", "invalid", "accept_all", "unknown", "stale"] as const;
export type Verification = (typeof VERIFICATIONS)[number];

export const VERIFICATION_WORDS: Record<Verification, string> = {
  valid: "Verified",
  invalid: "Invalid",
  accept_all: "Accept-all domain",
  unknown: "Couldn't be checked",
  stale: "Needs re-checking",
};

/** A verification older than this is stale and is checked again before an email goes. */
export const VERIFICATION_TTL_DAYS = 90;
/** An unknown answer is asked again once, after this long. */
export const UNKNOWN_RECHECK_DAYS = 7;

/** How an email address came to be known. Only "published" and "provided" addresses were stated by someone. */
export const EMAIL_ORIGINS = ["published", "provided", "provider_found", "pattern"] as const;
export type EmailOrigin = (typeof EMAIL_ORIGINS)[number];

export const CONTACT_STATES = ["candidate", "active", "replied", "opted_out", "bounced", "do_not_contact", "done"] as const;
export type ContactState = (typeof CONTACT_STATES)[number];

// ── Research facts ───────────────────────────────────────────────────────────────────────────────────

export const FACT_TOPICS = ["identity", "industry", "locations", "hours", "size", "management", "services", "contact_role", "other"] as const;
export type FactTopic = (typeof FACT_TOPICS)[number];
export const TOPIC_WORDS: Record<FactTopic, string> = {
  identity: "Who they are",
  industry: "What they do",
  locations: "Where they are",
  hours: "Opening hours",
  size: "Size",
  management: "Building and management",
  services: "Cleaning today",
  contact_role: "Who buys cleaning",
  other: "Other notes",
};
/** A fact was stated by a source; an estimate was derived; unknown says what is not known, so nothing fills the gap. */
export const FACT_KINDS = ["fact", "estimate", "unknown"] as const;
export const CONFIDENCES = ["high", "medium", "low"] as const;
export type Confidence = (typeof CONFIDENCES)[number];

// ── Runs ──────────────────────────────────────────────────────────────────────────────────────────────

export const RUN_KINDS = ["first_batch", "research_batch", "import", "find_contacts", "verify", "prepare", "send", "reply", "lookup"] as const;
export type RunKind = (typeof RUN_KINDS)[number];
export const RUN_STATES = ["queued", "running", "done", "skipped", "blocked", "failed", "cancelled"] as const;
export type RunState = (typeof RUN_STATES)[number];

/** The progress a person sees, in order (the brief, section 8). Never a percentage, and never ahead of the work. */
export const PROGRESS = ["find", "fit", "contacts", "verify", "prepare", "send", "watch"] as const;
export type ProgressKey = (typeof PROGRESS)[number];
export const PROGRESS_WORDS: Record<ProgressKey, string> = {
  find: "Finding businesses",
  fit: "Checking service fit",
  contacts: "Identifying contacts",
  verify: "Verifying email addresses",
  prepare: "Preparing outreach",
  send: "Sending eligible messages",
  watch: "Watching for replies",
};
export const STEP_STATES = ["waiting", "running", "done", "blocked", "skipped", "failed"] as const;
export const stepValidator = v.object({
  key: literals(PROGRESS),
  state: literals(STEP_STATES),
  /** What happened, in a few words: "12 found", "Waiting for your outreach mailbox". */
  detail: v.optional(v.string()),
  at: v.optional(v.number()),
});
export type Step = typeof stepValidator.type;

// ── Providers ─────────────────────────────────────────────────────────────────────────────────────────

export const PROVIDERS = ["hunter", "data_axle"] as const;
export type Provider = (typeof PROVIDERS)[number];
export const providerValidator = literals(PROVIDERS);
/** What a stored row may name: also Apollo, removed December 27, 2026, on any row written before. */
export const storedProviderValidator = literals([...PROVIDERS, "apollo"] as const);

export const CAPABILITIES = ["discovery", "contacts", "verification"] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** The honest states (the brief, section 7). */
export const PROVIDER_STATES = ["available", "connected", "awaiting_access", "missing_permission", "quota_exhausted", "temporarily_unavailable", "not_configured"] as const;
export type ProviderState = (typeof PROVIDER_STATES)[number];
export const providerStateValidator = literals(PROVIDER_STATES);

export const PROVIDER_STATE_WORDS: Record<ProviderState, string> = {
  available: "Available",
  connected: "Connected",
  awaiting_access: "Awaiting access",
  missing_permission: "Missing permission",
  quota_exhausted: "Quota exhausted",
  temporarily_unavailable: "Temporarily unavailable",
  not_configured: "Not configured",
};

/** Paid calls, each with its own receipt and its own rate-card task. */
export const OPERATIONS = ["company_search", "company_enrich", "domain_search", "email_finder", "email_verifier", "people_search", "people_enrich"] as const;
export type Operation = (typeof OPERATIONS)[number];

// ── Outreach and replies ─────────────────────────────────────────────────────────────────────────────

/**
 * answering: the prospect wrote back with interest and Prospector is answering and asking what Sales needs
 * (decision 5). No follow-ups go in this state; it ends at the handoff.
 */
/** A campaign (docs/prospector/05-campaigns.md). */
export const CAMPAIGN_STATES = ["draft", "active", "paused", "archived"] as const;
export type CampaignState = (typeof CAMPAIGN_STATES)[number];
/** The four setup screens: who to contact, which businesses, what the email asks for, when it sends. */
export const CAMPAIGN_STEPS = ["who", "which", "ask", "when"] as const;
export type CampaignStep = (typeof CAMPAIGN_STEPS)[number];
/** What the email asks the recipient to do. */
export const CAMPAIGN_ASKS = ["walkthrough", "quote", "both"] as const;
export type CampaignAsk = (typeof CAMPAIGN_ASKS)[number];

export const SEQUENCE_STATES = ["awaiting_approval", "scheduled", "active", "answering", "stopped", "completed"] as const;
export type SequenceState = (typeof SEQUENCE_STATES)[number];
/**
 * Why a thread ended early. "unconfirmed": a send whose outcome nobody knows (it may have gone), so Prospector never
 * writes again by itself; "failed": the mailbox refused it for good.
 */
export const STOP_REASONS = ["replied", "opted_out", "bounced", "paused", "handed_off", "owner", "declined", "superseded", "not_eligible", "unconfirmed", "failed"] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export const MESSAGE_STATES = ["draft", "awaiting_approval", "queued", "sending", "sent", "unconfirmed", "failed", "cancelled", "received"] as const;
export type MessageState = (typeof MESSAGE_STATES)[number];

/** The brief's reply categories, section 13. */
export const REPLY_CATEGORIES = [
  "interested",
  "more_info",
  "pricing",
  "walkthrough",
  "referral",
  "not_now",
  "not_interested",
  "unsubscribe",
  "out_of_office",
  "automated",
  "delivery_failure",
  "needs_review",
  // Added at the general release (December 18, 2026): finer readings of a no, a later and a wrong address.
  "has_provider",
  "renewal_later",
  "wrong_contact",
  "complaint",
] as const;
export type ReplyCategory = (typeof REPLY_CATEGORIES)[number];
export const replyCategoryValidator = literals(REPLY_CATEGORIES);

export const REPLY_WORDS: Record<ReplyCategory, string> = {
  interested: "Interested",
  more_info: "Wants more information",
  pricing: "Wants pricing",
  walkthrough: "Wants a walkthrough",
  referral: "Referred someone else",
  not_now: "Not now",
  not_interested: "Not interested",
  unsubscribe: "Asked not to be contacted",
  out_of_office: "Out of office",
  automated: "Automated reply",
  delivery_failure: "Didn't deliver",
  needs_review: "Needs a person",
  has_provider: "Already has a cleaning provider",
  renewal_later: "Contract renews later",
  wrong_contact: "Not the right contact",
  complaint: "Complained",
};

/** Positive replies: the ones that count toward "qualified positive replies" once qualified. */
export const POSITIVE: readonly ReplyCategory[] = ["interested", "more_info", "pricing", "walkthrough"];
/** A prospect asking for a person, a price or a walkthrough is handed to Sales at once (decision 5's guard). */
export const HAND_OFF_AT_ONCE: readonly ReplyCategory[] = ["pricing", "walkthrough"];

/** Decision 5: what Sales needs before it takes ownership. */
export const QUALIFIERS = ["interest", "in_area", "service_match", "role", "timing", "size"] as const;
export type Qualifier = (typeof QUALIFIERS)[number];
export const QUALIFIER_WORDS: Record<Qualifier, string> = {
  interest: "Interest",
  in_area: "Inside your service area",
  service_match: "Needs a service you offer",
  role: "Their part in the decision",
  timing: "Timing",
  size: "Rough size and frequency",
};

/** A date as the screens write one: "Jan 2, 2027". On the company's clock where it is known. */
export function onDay(at: number, timezone = "UTC"): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" }).format(new Date(at));
}
