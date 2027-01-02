/**
 * Company setup (the owner's onboarding) and the shared company context it collects.
 *
 * Setup keeps only where the owner is and what they chose. What it learns about the company is not kept
 * here: a fact with an authoritative home goes there (the name and clock on the company, postal codes in
 * business settings, services in Services), and everything else is a `companyFacts` row that every
 * agent and Chat read. A fact says where it came from and whether a person confirmed it; a found fact is
 * never treated as confirmed.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * The outcomes setup can record. "pricing" and "booking" are older ids, kept so saved setups still read; new choices use
 * the outcome cards (lib/setup/outcomes.ts), which hold them under Sales. Added in December 2026: the four agents
 * that had no setup outcome before (Marketing, Prospector, Care, Quality).
 */
export const PRIORITIES = ["sales", "dispatch", "recruiter", "retention", "pricing", "booking", "marketing", "prospector", "care", "quality"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const priorityValidator = v.union(...PRIORITIES.map((value) => v.literal(value)));

export const METHODS = ["website", "connect", "manual"] as const;
export type Method = (typeof METHODS)[number];
export const methodValidator = v.union(...METHODS.map((value) => v.literal(value)));

export const FACT_SOURCES = ["owner", "website", "import", "sign_in"] as const;
export const factSourceValidator = v.union(...FACT_SOURCES.map((value) => v.literal(value)));
export const factValueValidator = v.union(v.string(), v.array(v.string()));

export const workResultValidator = v.object({
  /** What was prepared. */
  title: v.string(),
  summary: v.string(),
  /** Which company information it used. */
  used: v.array(v.string()),
  /** What remains uncertain or missing. */
  uncertain: v.array(v.string()),
  /** The records it points at, each with where to open it. Only real records. */
  items: v.array(v.object({ label: v.string(), detail: v.string(), href: v.optional(v.string()) })),
  /** The next decision, and where it is made. */
  next: v.object({ words: v.string(), href: v.string() }),
  /** Real counts behind the summary, for "Your first work". */
  counts: v.record(v.string(), v.number()),
});
export type WorkResult = typeof workResultValidator.type;

export const setupTables = {
  /** One per company. Absent for companies made before setup existed: they are never sent through it. */
  companySetups: defineTable({
    companyId: v.id("companies"),
    /** in_progress: the owner has not entered the workspace. entered: they have; setup continues inside the product. */
    status: v.union(v.literal("in_progress"), v.literal("entered")),
    /** The step the owner was last on, to resume there. */
    step: v.string(),
    methods: v.array(methodValidator),
    priority: v.optional(priorityValidator),
    secondary: v.array(priorityValidator),
    /**
     * Chosen outcomes the owner set aside for later (always a subset of `secondary`). They keep their place and their
     * answers, are left out of the plan recommendation and of every build, and can be taken up again at any time.
     */
    deferred: v.optional(v.array(priorityValidator)),
    /**
     * What the owner said they want the team to accomplish first, in their own words (optional, skippable). It is
     * offered back, editable, in Today's composer until the company has an objective; it never starts anything.
     */
    firstRequest: v.optional(v.string()),
    /** Answers to the priority's own questions, by question id. "unsure" is an answer. */
    answers: v.record(v.string(), factValueValidator),
    /** Optional steps the owner chose to skip, so they are not asked again. */
    skipped: v.array(v.string()),
    /** Counts saves, so an older tab or device cannot overwrite a newer one. */
    revision: v.number(),
    /** When each point of the journey was first reached. Measured, never estimated. */
    /**
     * The private preview the Owner saw before building (lib/setup/preview.ts): which revision of the answers it showed,
     * when it stops being offered as current, and its one conversion into real drafts (setup.build) once the plan was
     * verified. The preview itself is recomputed from the answers; nothing here is a business record.
     */
    preview: v.optional(
      v.object({
        revision: v.number(),
        createdAt: v.number(),
        expiresAt: v.number(),
        /** The plan the preview needed activated first, if any, and the purchase started from setup for it. */
        plan: v.optional(v.string()),
        intentId: v.optional(v.id("billingIntents")),
        convertedAt: v.optional(v.number()),
        activationId: v.optional(v.id("activations")),
      }),
    ),
    /**
     * The plan purchase started from setup, kept on the server so that what follows a payment never depends on a browser
     * (lib/setup/attempt.ts). The purchase itself is billing's (billingIntents); this says what the owner had accepted
     * when they started it, and what setup did once Autumn's record confirmed it.
     *   open        started; nothing is built from it until Autumn shows the plan active
     *   verified    Autumn shows the plan; one build is queued for it
     *   built       that build ran (activationId)
     *   resume      paid, but the answers changed since (or it was closed or expired first): the plan is active and the
     *               owner builds from their current answers themselves
     *   canceled    closed by the owner before anything was sent to billing
     *   failed      billing refused it; nothing was charged
     */
    attempt: v.optional(
      v.object({
        intentId: v.id("billingIntents"),
        memberId: v.id("members"),
        plan: v.string(),
        /** The answers the owner had when they accepted the plan: the revision, and a fingerprint of what a build reads. */
        revision: v.number(),
        inputsKey: v.string(),
        selection: v.array(priorityValidator),
        returnTo: v.string(),
        state: v.union(v.literal("open"), v.literal("verified"), v.literal("built"), v.literal("resume"), v.literal("canceled"), v.literal("failed")),
        createdAt: v.number(),
        expiresAt: v.number(),
        verifiedAt: v.optional(v.number()),
        closedAt: v.optional(v.number()),
        activationId: v.optional(v.id("activations")),
        /** Why the owner has to build it themselves, or why the build after payment did not run, in their words. */
        note: v.optional(v.string()),
        tries: v.optional(v.number()),
      }),
    ),
    milestones: v.object({
      startedAt: v.number(),
      contextConfirmedAt: v.optional(v.number()),
      firstArtifactAt: v.optional(v.number()),
      firstReviewedAt: v.optional(v.number()),
      firstActionAt: v.optional(v.number()),
      enteredAt: v.optional(v.number()),
      /** The owner chose the one outcome setup leads with. */
      outcomeSelectedAt: v.optional(v.number()),
      /** The owner pressed "Build my workspace". */
      buildStartedAt: v.optional(v.number()),
      /** The first output the owner can open and use was ready (a draft, a review, a role). */
      firstUsableAt: v.optional(v.number()),
      /** The owner first opened a prepared output from setup to review it. */
      firstOpenedAt: v.optional(v.number()),
      /** The first prepared output was published or switched on by the owner. */
      firstPublishedAt: v.optional(v.number()),
      /** The owner left setup with "Save and exit" before building, and when they came back. */
      exitedAt: v.optional(v.number()),
      resumedAt: v.optional(v.number()),
      /** The owner finished setup: every chosen outcome had verified work, or they set it aside. Visiting Home is not this. */
      completedAt: v.optional(v.number()),
    }),
    /** How the owner came in, for the funnel: with a website to read, or by hand. */
    entry: v.optional(v.union(v.literal("website"), v.literal("manual"), v.literal("founding"))),
    /**
     * The owner's one "Build my workspace" request: what it coordinates. Asking again finds this, so a
     * refresh, a second tab or a retry never starts the expensive work twice.
     */
    build: v.optional(
      v.object({
        requestedAt: v.number(),
        requestedBy: v.id("members"),
        outcome: priorityValidator,
        configure: v.array(v.string()),
        exclude: v.array(v.string()),
        activationId: v.optional(v.id("activations")),
        /** Why activation didn't start, in the owner's words, when it didn't. */
        activationNote: v.optional(v.string()),
        /** A fingerprint of the answers it was last built from (lib/setup/attempt.ts), so a later change is noticed. */
        inputsKey: v.optional(v.string()),
        updatedAt: v.number(),
      }),
    ),
    /** The last time setup sent the owner to another page to connect, import or approve something. */
    handoff: v.optional(v.object({ kind: v.string(), href: v.string(), step: v.string(), at: v.number(), outcome: v.optional(v.union(v.literal("completed"), v.literal("failed"), v.literal("returned"))) })),
    /** Set for a company that was already working in Selestial and chose setup later (`setup.begin`). */
    optedIn: v.optional(v.boolean()),
    /** The Owner closed the setup checklist on Home. It stays closed; setup itself is still there. */
    checklistDismissedAt: v.optional(v.number()),
    /** What setup prepared, so going through it again opens the same drafts instead of making new ones. */
    prepared: v.optional(v.object({ serviceId: v.optional(v.id("services")), agreementId: v.optional(v.id("agreements")), experienceId: v.optional(v.id("bookingExperiences")), hiringNeedId: v.optional(v.id("hiringNeeds")) })),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId"])
    // The hourly milestone catch-up reads only setups started in the window it follows (section 34).
    .index("by_started", ["milestones.startedAt"])
    // The sweep that asks billing again about plans bought from setup reads only the attempts still open (convex/setup.ts).
    .index("by_attempt_state", ["attempt.state", "attempt.createdAt"]),

  /**
   * One reading of the owner's own website. Each page read is recorded as it is read, so the screen shows
   * real progress. The first completed read is free; a failed or stopped read does not count.
   */
  /**
   * One agent's first work, prepared during setup (lib/setup/work.ts). Each row is a real, persisted run:
   * "preparing" while it is scheduled, then what it found. It reads the company's own records and contacts
   * no one. A new run for the same agent replaces nothing: the newest row is the one shown.
   */
  setupWork: defineTable({
    companyId: v.id("companies"),
    agent: v.union(v.literal("sales"), v.literal("recruiter"), v.literal("dispatch"), v.literal("retention")),
    /** preparing: scheduled. ready_for_review: there is something to look at. waiting: nothing to review until something is added. */
    status: v.union(v.literal("preparing"), v.literal("ready_for_review"), v.literal("waiting"), v.literal("failed")),
    /** What the run is doing, in words that match what the code does. */
    activity: v.string(),
    result: v.optional(workResultValidator),
    problem: v.optional(v.string()),
    requestedBy: v.id("members"),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
  }).index("by_company_agent", ["companyId", "agent", "startedAt"]),

  websiteReads: defineTable({
    companyId: v.id("companies"),
    host: v.string(),
    /** Where the read begins and the part of a shared host that is theirs, when it isn't the site's front page (lib/setup/website.ts startOf). */
    start: v.optional(v.string()),
    within: v.optional(v.string()),
    status: v.union(v.literal("queued"), v.literal("reading"), v.literal("ready"), v.literal("failed"), v.literal("stopped")),
    /** Pages of the site known so far, read or not, so the screen can say "31 of 48". */
    known: v.optional(v.number()),
    /** Why pages were left unread, when some were: the limit, the time, or the site's own robots.txt. */
    left: v.optional(v.object({ limit: v.number(), robots: v.number() })),
    /** When its useful pages were handed to Company Knowledge as drafts, and how many. */
    taught: v.optional(v.object({ at: v.number(), pages: v.number() })),
    pages: v.array(v.object({ url: v.string(), title: v.string(), ok: v.boolean(), note: v.optional(v.string()), at: v.number() })),
    /** What the pages name as services. An advertised price is kept as the page's own words, never as a price. */
    services: v.array(v.object({ name: v.string(), category: v.union(v.string(), v.null()), advertised: v.union(v.string(), v.null()), sourceRef: v.string() })),
    found: v.number(),
    /** Whether the model also read the pages, or only the rules did. */
    reader: v.union(v.literal("rules"), v.literal("rules_and_model")),
    free: v.boolean(),
    problem: v.optional(v.string()),
    requestedBy: v.id("members"),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_company_started", ["companyId", "startedAt"])
    .index("by_status_started", ["status", "startedAt"]),

  /** The words of a website's most useful pages, kept from the read until they become drafts in Company Knowledge. */
  websitePages: defineTable({
    companyId: v.id("companies"),
    readId: v.id("websiteReads"),
    url: v.string(),
    title: v.string(),
    kind: v.string(),
    text: v.string(),
    at: v.number(),
  }).index("by_company_read", ["companyId", "readId"]),

  /** One import of clients, kept under the key the screen sent, so sending it twice imports once. */
  clientImportRuns: defineTable({
    companyId: v.id("companies"),
    importKey: v.string(),
    source: v.union(v.literal("csv"), v.literal("jobber"), v.literal("housecall_pro")),
    label: v.string(),
    results: v.array(v.object({ index: v.number(), name: v.string(), outcome: v.union(v.literal("created"), v.literal("skipped"), v.literal("failed")), reason: v.optional(v.string()), customerId: v.optional(v.id("customers")) })),
    created: v.number(),
    skipped: v.number(),
    failed: v.number(),
    by: v.id("members"),
    createdAt: v.number(),
  }).index("by_company", ["companyId"]).index("by_company_key", ["companyId", "importKey"]),

  /** Which client a record in another system became, so importing it again finds it instead of adding it twice. */
  importedRecords: defineTable({
    companyId: v.id("companies"),
    source: v.string(),
    externalId: v.string(),
    customerId: v.id("customers"),
    createdAt: v.number(),
  }).index("by_company_source_external", ["companyId", "source", "externalId"]),

  /** One thing known about the company, with its source and whether a person confirmed it. */
  companyFacts: defineTable({
    companyId: v.id("companies"),
    /** For example "workforce.arrangement". The keys are listed in lib/setup/facts.ts. */
    key: v.string(),
    value: factValueValidator,
    source: factSourceValidator,
    /** Where it was found, for a fact read from a page or a file. */
    sourceRef: v.optional(v.string()),
    retrievedAt: v.optional(v.number()),
    state: v.union(v.literal("found"), v.literal("confirmed")),
    confirmedBy: v.optional(v.id("members")),
    confirmedAt: v.optional(v.number()),
    /** A different value found elsewhere, kept for the owner to choose between. */
    conflict: v.optional(v.object({ value: factValueValidator, source: factSourceValidator, sourceRef: v.optional(v.string()) })),
    updatedAt: v.number(),
  }).index("by_company_key", ["companyId", "key"]),
};
