/**
 * What Selestial advertises, one row per agent action and integration, with what would prove it (docs/reliability/
 * 40-coverage.md). The rows come from the lists the product itself reads (the permission catalog, the integration
 * catalog), so nothing can be advertised without a row here, and the tests behind each come from
 * scripts/capability-evidence.mjs.
 */
import { EVENT_TRIGGERS } from "../../agents/triggers/events";
import { DAILY_SWEEPS } from "../../agents/triggers/schedule";
import { capabilityOf, type Need } from "../controls/capabilities";
import { BUILT, INTEGRATION_IDS, type IntegrationId } from "../integrations";
import { ACTIONS } from "../permissionCatalog";
import type { Agent } from "../statuses";
import { ACTION_TESTS } from "./evidence";

export const RESULTS = ["verified_live", "verified_sandbox", "automated_tests_only", "configured_only", "no_activity", "blocked", "failed", "planned"] as const;
export type Result = (typeof RESULTS)[number];
export const RESULT_WORDS: Record<Result, string> = {
  verified_live: "Verified live",
  verified_sandbox: "Verified sandbox",
  automated_tests_only: "Automated tests only",
  configured_only: "Configured only",
  no_activity: "No activity",
  blocked: "Blocked",
  failed: "Failed",
  planned: "Planned",
};

const PROVIDER: Record<Need, string> = {
  sms: "Telnyx or Quo",
  email: "Resend or a connected inbox",
  outreach: "Telnyx, Quo, Resend or a connected inbox",
  links: "Selestial's signed links",
  pricing: "The company's published prices",
  google_ads: "Google Ads",
  google_business: "Google Business Profile",
  outreach_inbox: "The company's outreach inbox (Gmail)",
  prospecting_identity: "Prospector's sender identity",
  marketing_publishing: "Meta Pages or Google Business Profile",
};

export type CapabilityRow = {
  key: string;
  area: "agent" | "integration";
  /** The agent, or "company" for an integration. */
  owner: Agent | "company";
  label: string;
  trigger: string;
  eligibility: string;
  provider: string;
  success: string;
  failure: string;
  tests: readonly string[];
  planned: string | null;
};

function triggerOf(agent: Agent): string {
  const events = Object.entries(EVENT_TRIGGERS).filter(([, trigger]) => trigger.agent === agent).map(([type]) => type);
  return [events.length ? `Events: ${events.join(", ")}` : null, DAILY_SWEEPS[agent] ? "a daily check" : null, "agent chat and Company Chat", "its built-in workflows"].filter(Boolean).join("; ");
}

const INTEGRATION_TESTS: Partial<Record<IntegrationId, string[]>> = {
  stripe: ["convex/finance.test.ts", "convex/financeStripeDispute.test.ts"],
  square: ["convex/financeSquare.test.ts"],
  gmail: ["convex/inboxes.test.ts"],
  "texting-number": ["convex/texting.test.ts"],
  quo: ["convex/quo.test.ts"],
  highlevel: ["convex/highlevel.test.ts"],
  "google-drive": ["convex/googleDrive.test.ts"],
  "google-calendar": ["convex/googleCalendar.test.ts"],
  "google-business-profile": ["convex/googleBusiness.test.ts"],
  "google-ads": ["convex/googleAdsWork.test.ts"],
  "google-local-services-ads": ["convex/googleAdsWork.test.ts"],
  "google-sheets": ["convex/googleSheets.test.ts"],
  "quickbooks-online": ["convex/quickbooks.test.ts"],
};

export function capabilityRows(): CapabilityRow[] {
  const actions = ACTIONS.map((def): CapabilityRow => {
    const capability = capabilityOf(def.key);
    return {
      key: def.key,
      area: "agent",
      owner: def.agent,
      label: def.label,
      trigger: triggerOf(def.agent),
      eligibility: ["Plan, credits, not paused, the Owner's level", ...capability.needs.map((need) => PROVIDER[need])].join("; "),
      provider: capability.needs.length ? [...new Set(capability.needs.map((need) => PROVIDER[need]))].join("; ") : "None: a record in Selestial",
      success: def.outsider ? "A logged step, then the message's own delivery report" : "A logged step and the record it changed",
      failure: "Refused with a reason, or held for approval; a failed step keeps nothing it started",
      tests: ACTION_TESTS[def.key] ?? [],
      planned: capability.implemented ? null : (capability.unavailable ?? "Not built yet."),
    };
  });
  const integrations = INTEGRATION_IDS.map((id): CapabilityRow => {
    const built = BUILT.includes(id);
    return {
      key: `integration.${id}`,
      area: "integration",
      owner: "company",
      label: id.replace(/-/g, " "),
      trigger: built ? "The Owner connects it; then its own schedule, webhook or use" : "None yet",
      eligibility: built ? "Owner; the provider's permission; what Selestial may use is chosen" : "Not offered",
      provider: id.replace(/-/g, " "),
      success: "A read or write the provider answered, and its deliveries accepted",
      failure: "The card says what stopped, what still works and who fixes it",
      tests: INTEGRATION_TESTS[id] ?? [],
      planned: built ? null : "On the list, not built. An Owner can ask for it.",
    };
  });
  return [...actions, ...integrations];
}

/** The one result a row may show, never above its evidence. Pure. */
export function resultOf(row: Pick<CapabilityRow, "planned" | "tests">, seen: { environment: "production" | "non_production"; executedAt: number | null; failedAt: number | null; blocked: boolean; configured: boolean }): Result {
  if (row.planned) return "planned";
  if (seen.failedAt !== null && (seen.executedAt === null || seen.failedAt > seen.executedAt)) return "failed";
  if (seen.executedAt !== null) return seen.environment === "production" ? "verified_live" : "verified_sandbox";
  if (seen.blocked) return "blocked";
  if (row.tests.length) return "automated_tests_only";
  return seen.configured ? "configured_only" : "no_activity";
}
