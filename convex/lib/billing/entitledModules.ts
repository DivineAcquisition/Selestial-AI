/**
 * Which modules are an agent's or a plan feature's own workspace (docs/billing/plan-access-matrix.md).
 *
 * Each module listed here registers its company functions through `entitledBuilders` (convex/lib/builders.ts) with the
 * requirement named here, so every write it offers is refused to a company whose plan leaves the agent or feature out:
 * a Launch (Essentials) company can't open a Retention case, run a Quality review, change Care's setup or prepare a
 * Marketing campaign, from a screen, a script or a support session. Reads stay open, so records stay readable and
 * exportable; a write that only winds work down is marked `windDown: true` where it is registered.
 *
 * convex/entitledModules.test.ts checks every module here uses entitledBuilders with this requirement, and that no
 * module named for one of these agents registers company writes without being listed.
 *
 * What is NOT here, on purpose: the shared building blocks every full plan has (clients, properties, services, booking,
 * scheduling, the core inbox, agreements, payments), Sales and Dispatch (in every full plan; held to the plan by
 * `fullPlan`), and Recruiter (in every plan). An agent's background work is held to the plan by its own runner
 * (agentMayAct, authorityFor, the agent's agentState).
 */
import type { AgentId, PlanFeature } from "./catalog";

export type Requirement = { agent: AgentId } | { feature: PlanFeature };

export const ENTITLED_MODULES: Readonly<Record<string, Requirement>> = {
  retentionAgent: { agent: "retention" },
  clientCare: { agent: "customer-care" },
  quality: { agent: "quality" },
  qualityComms: { agent: "quality" },
  qualityHighLevel: { agent: "quality" },
  marketing: { agent: "marketing" },
  marketingAdCampaigns: { agent: "marketing" },
  marketingConversions: { agent: "marketing" },
  marketingContent: { agent: "marketing" },
  marketingCreativeSets: { agent: "marketing" },
  marketingExecution: { agent: "marketing" },
  marketingLaunches: { agent: "marketing" },
  marketingLeadDelivery: { agent: "marketing" },
  marketingLeads: { agent: "marketing" },
  marketingMeta: { agent: "marketing" },
  marketingMetaAccess: { agent: "marketing" },
  marketingMetaAds: { agent: "marketing" },
  marketingPublishing: { agent: "marketing" },
  marketingResearch: { agent: "marketing" },
  marketingResults: { agent: "marketing" },
  marketingReviews: { agent: "marketing" },
  marketingSpend: { agent: "marketing" },
  marketingWork: { agent: "marketing" },
  googleAds: { agent: "marketing" },
  prospector: { agent: "prospector" },
  prospectorAccounts: { agent: "prospector" },
  prospectorTouches: { agent: "prospector" },
  prospectorWatches: { agent: "prospector" },
  prospectorCampaigns: { agent: "prospector" },
  prospectorDiscover: { agent: "prospector" },
  // Walkthrough hours are set for Prospector's links (docs/prospector/05-campaigns.md).
  salesWalkthroughs: { agent: "prospector" },
  prospectorImports: { agent: "prospector" },
  creative: { feature: "creative_studio" },
  launchCreative: { feature: "creative_studio" },
  creativeSets: { feature: "creative_studio" },
  commercialBids: { feature: "commercial_estimating" },
  commercialReading: { feature: "commercial_estimating" },
  commercialHandoff: { feature: "commercial_estimating" },
  commercialContracts: { feature: "commercial_contracts" },
  commercialFacilities: { feature: "commercial_facilities" },
  commercialInspections: { feature: "commercial_quality" },
  commercialReports: { feature: "commercial_quality" },
  commercialBilling: { feature: "commercial_billing" },
  branches: { feature: "team_governance" },
  commercialSupplies: { feature: "commercial_supplies" },
  commercialWorkOrders: { feature: "commercial_supplies" },
  commercialPortal: { feature: "commercial_portal" },
  commercialCommitments: { feature: "commercial_commitments" },
  commercialPortfolio: { feature: "commercial_portfolio" },
};

/** Module name prefixes that belong to a gated agent: a new module with one of these names must be listed above. */
export const ENTITLED_PREFIXES = ["retention", "clientCare", "quality", "marketing", "googleAds", "prospector", "creative", "commercial"] as const;

/** Modules with one of those prefixes that register no company write of the agent's own (links, background work, checks). */
export const ENTITLED_PREFIX_EXCEPTIONS: Readonly<Record<string, string>> = {
  retention: "Internal helpers only.",
  creativeProduction: "Background steps of a set a person approved; the plan is checked when each ad's credits are held.",
  creativeEconomics: "Selestial staff only.",
  retentionCare: "The customer's own return-offer link: its purpose, expiry and revocation checks (salesLink builders).",
  retentionInbox: "Inbound routing; the agent's steps are held by agentMayAct.",
  retentionWork: "Background work, held by agentMayAct.",
  clientCareWork: "Background work, held by agentMayAct.",
  qualityLinks: "The cleaner's or customer's own evidence link: its purpose, expiry and revocation checks (salesLink builders).",
  qualityWork: "Background work, held by Quality's agentState.",
  marketingSetupCheck: "Internal checks only.",
  commercialPortalPublic: "A client contact's own portal link: its grant, sites, expiry, end and the company's plan are checked on every call (lib/commercial/portal.ts, salesLink builders).",
  prospectorActivity: "Reads only.",
  prospectorInbox: "Inbound routing; the agent's steps are held by its own state.",
  prospectorOptOut: "A recipient's opt-out: always honored, whatever the plan.",
  prospectorPublic: "A prospect's answer from the link in an email already sent: its purpose, expiry and revocation checks (salesLink builders). It files into Sales; it starts no Prospector work.",
  prospectorSend: "Background sending, held by Prospector's own state.",
  prospectorWork: "Background work, held by Prospector's own state.",
  prospectorWallet: "Internal only: credits coming in, ending and being added up. Nothing a company can call; the work that uses them is held by openExecution.",
};
