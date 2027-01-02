/**
 * Versioned prices of everything Selestial pays for besides model tokens (model token rates live in lib/ai/registry.ts,
 * read from Anthropic's pricing page on December 16, 2026). Each price says where it came from. A price that could not
 * be read is UNKNOWN and stays out of totals, which are then marked incomplete; it is never zero.
 *
 * A new reading is a new version: rows are never edited in place, so an old report can always be reproduced.
 */
import { ANTHROPIC_PRICES_ON, REGISTRY } from "../ai/registry";
import type { Label, PaymentFees } from "./margin";

export const PRICES_VERSION = "platform-prices-2026-12-16";

export type PriceRow = {
  id: string;
  vendor: string;
  item: string;
  /** Whole cents, or tenths of a cent where noted in `unit`. Null when UNKNOWN. */
  cents: number | null;
  unit: string;
  label: Label;
  source: string;
};

/** Infrastructure bills and list prices, as read on December 16, 2026 (docs/economics/02-provider-cost-registry.md). */
export const INFRA_PRICES: readonly PriceRow[] = [
  { id: "vercel_month", vendor: "Vercel", item: "Hosting, Pro plan and usage", cents: 2_100, unit: "per month", label: "MEASURED", source: "Vercel billing charges: two 7-day windows billed $4.79 (Oct 31–Nov 7) and $4.88 (Nov 23–30); Pro base $20 a month. Read through the Vercel connector." },
  { id: "convex_base", vendor: "Convex", item: "Professional plan", cents: 2_500, unit: "per developer per month", label: "ASSUMED", source: "List price verified at convex.dev/pricing (US East). The deployment's actual plan and seat count could not be read: the Convex access token was rejected (401)." },
  { id: "convex_calls", vendor: "Convex", item: "Function calls above 25M included", cents: 200, unit: "per million", label: "ESTIMATED", source: "convex.dev/pricing, Professional overage, verified December 16, 2026." },
  { id: "convex_db", vendor: "Convex", item: "Database storage above 50 GB", cents: 20, unit: "per GB-month", label: "ESTIMATED", source: "convex.dev/pricing, verified." },
  { id: "convex_egress", vendor: "Convex", item: "Database egress above 50 GB", cents: 12, unit: "per GB", label: "ESTIMATED", source: "convex.dev/pricing, verified." },
  { id: "convex_actions", vendor: "Convex", item: "Action compute above 250 GB-hours", cents: 30, unit: "per GB-hour", label: "ESTIMATED", source: "convex.dev/pricing, verified." },
  { id: "convex_files", vendor: "Convex", item: "File storage above 100 GB", cents: 3, unit: "per GB-month", label: "ESTIMATED", source: "convex.dev/pricing, verified." },
  { id: "resend_month", vendor: "Resend", item: "Email plan (50,000 a month)", cents: 2_000, unit: "per month", label: "ASSUMED", source: "Usage read through the Resend connector: 1,362 of a 50,000-email monthly quota. A 50,000 quota matches the $20 Pro plan; the price itself could not be read (resend.com not reachable from the build environment)." },
  { id: "resend_next", vendor: "Resend", item: "Next email tier (100,000 a month)", cents: 9_000, unit: "per month", label: "ASSUMED", source: "Not verified; replace with the price on resend.com/pricing." },
  { id: "clerk", vendor: "Clerk", item: "Authentication", cents: null, unit: "per month", label: "UNKNOWN", source: "clerk.com was not reachable and the Clerk connector does not report billing. Excluded from totals; every infrastructure total is marked incomplete." },
  { id: "autumn", vendor: "Autumn", item: "Billing platform fee", cents: null, unit: "share of revenue", label: "UNKNOWN", source: "No Autumn invoice was available. Excluded; totals are marked incomplete." },
];

/**
 * Card processing. ASSUMED at Stripe's standard US card price: stripe.com was not reachable, and the live Stripe account
 * has no balance transactions since June 2026 to measure fees from (queried read-only through the Stripe connector).
 */
export const PAYMENT_FEES: PaymentFees & { label: Label; source: string } = { percentBps: 290, fixedCents: 30, label: "ASSUMED", source: "Stripe standard US card pricing, 2.9% + 30¢; not verified (stripe.com unreachable) and not measured (no live charges)." };

/** A billing platform's share of revenue, shown as a sensitivity: Stripe Billing's usual 0.7%, not verified. */
export const BILLING_PLATFORM_FEE: { percentBps: number; label: Label; source: string } = { percentBps: 70, label: "ASSUMED", source: "Stripe Billing's usual 0.7% of billing volume; not verified, and not known to apply while Autumn bills through Stripe." };

/** Paid tools a task can call, per unit. */
export const TOOL_PRICES: readonly PriceRow[] = [
  { id: "web_search", vendor: "Anthropic", item: "Web search", cents: 1, unit: "per search", label: "ESTIMATED", source: `$10 per 1,000 searches, Anthropic pricing page read ${ANTHROPIC_PRICES_ON}.` },
  { id: "web_fetch", vendor: "Anthropic", item: "Web fetch", cents: 0, unit: "per fetch (tokens only)", label: "ESTIMATED", source: `No charge beyond tokens, Anthropic pricing page read ${ANTHROPIC_PRICES_ON}.` },
  { id: "transcription", vendor: "ElevenLabs", item: "Transcription", cents: 20, unit: "per hour", label: "ESTIMATED", source: "ElevenLabs Scribe, lib/ai/registry.ts (verified 2026-12-06)." },
  { id: "image", vendor: "Media provider", item: "Image generation or edit", cents: 5.28, unit: "per 1024 × 1024 image", label: "ESTIMATED", source: "OpenAI pricing and image guide read 2026-12-31: 1,756 output tokens at $30 a million. An edit also reads its source, about 0.8 cents." },
  { id: "video", vendor: "Media provider", item: "Video generation", cents: 6.95, unit: "per second, 720p", label: "ESTIMATED", source: "Google pricing page read 2026-12-31: 5,792 tokens a second at $12 a million." },
];

/** The model tiers the router uses and their published token rates, in dollars per million tokens. */
export function modelPriceRows(): { tier: string; model: string; input: number | null; output: number | null; cacheRead: number | null; cacheWrite: number | null; label: Label; source: string }[] {
  const rows = [
    { tier: "Economical", entry: REGISTRY.classify.primary },
    { tier: "Balanced", entry: REGISTRY.chat.primary },
    { tier: "Advanced", entry: REGISTRY.reasoning.primary },
  ];
  return rows.map(({ tier, entry }) => ({
    tier,
    model: entry.model,
    input: entry.rates.inputPerMTok,
    output: entry.rates.outputPerMTok,
    cacheRead: entry.rates.cacheReadPerMTok ?? null,
    cacheWrite: entry.rates.cacheWritePerMTok ?? null,
    label: "ESTIMATED" as Label,
    source: `${entry.verification.how} (${entry.verification.on ?? "unverified"})`,
  }));
}

export const priceRow = (id: string): PriceRow => {
  const row = [...INFRA_PRICES, ...TOOL_PRICES].find((candidate) => candidate.id === id);
  if (!row) throw new Error(`No price row ${id}`);
  return row;
};
