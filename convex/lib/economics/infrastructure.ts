/**
 * How shared infrastructure cost grows with the number of companies (docs/economics/02-provider-cost-registry.md). Fixed bills
 * come from lib/economics/providerPrices.ts; what one company uses of each is ASSUMED until Convex usage can be read
 * (its access token was rejected), and says so. Clerk is UNKNOWN, so every total here is incomplete and marked.
 */
import type { Label } from "./margin";
import { priceRow } from "./providerPrices";

/** What one active company is assumed to use a month. Replace each with a measured figure when the Convex dashboard can be read. */
export const PER_COMPANY_USAGE = {
  functionCallsM: { value: 0.3, label: "ASSUMED" as Label, source: "300,000 function calls: crons and sweeps, live queries from 3–5 people, webhooks." },
  databaseGb: { value: 0.25, label: "ASSUMED" as Label, source: "A year of jobs, messages, agent runs and audit rows." },
  egressGb: { value: 1, label: "ASSUMED" as Label, source: "Live query traffic to the app." },
  actionGbHours: { value: 2, label: "ASSUMED" as Label, source: "Model calls, imports and webhooks held open in actions." },
  fileGb: { value: 0.5, label: "ASSUMED" as Label, source: "Photos, documents and generated media." },
  emails: { value: 300, label: "ASSUMED" as Label, source: "Notifications and recruiter mail; measured total today is 1,362 a month across all companies." },
  hostingCents: { value: 5, label: "ASSUMED" as Label, source: "Vercel usage above the Pro base: under $1 a month measured at today's scale." },
} as const;

const INCLUDED = { functionCallsM: 25, databaseGb: 50, egressGb: 50, actionGbHours: 250, fileGb: 100, emails: 50_000 } as const;

export type InfraMonth = {
  companies: number;
  totalCents: number;
  perCompanyCents: number;
  /** Cost with no companies at all: the bills that do not move with usage. */
  fixedCents: number;
  lines: { item: string; cents: number; label: Label }[];
  /** Clerk and Autumn are unknown: the true total is higher by an unknown amount. */
  complete: false;
  unknown: string[];
};

const over = (used: number, included: number) => Math.max(0, used - included);

export function infrastructureMonth(companies: number): InfraMonth {
  const n = Math.max(0, Math.floor(companies));
  const u = PER_COMPANY_USAGE;
  const convexSeats = 1;
  const emailTiers = Math.ceil(over(n * u.emails.value, INCLUDED.emails) / 100_000);
  const lines = [
    { item: "Vercel Pro", cents: priceRow("vercel_month").cents!, label: "MEASURED" as Label },
    { item: "Vercel usage", cents: Math.round(n * u.hostingCents.value), label: "ASSUMED" as Label },
    { item: `Convex Professional (${convexSeats} developer)`, cents: priceRow("convex_base").cents! * convexSeats, label: "ASSUMED" as Label },
    { item: "Convex function calls", cents: Math.round(over(n * u.functionCallsM.value, INCLUDED.functionCallsM) * priceRow("convex_calls").cents!), label: "ESTIMATED" as Label },
    { item: "Convex database", cents: Math.round(over(n * u.databaseGb.value, INCLUDED.databaseGb) * priceRow("convex_db").cents!), label: "ESTIMATED" as Label },
    { item: "Convex egress", cents: Math.round(over(n * u.egressGb.value, INCLUDED.egressGb) * priceRow("convex_egress").cents!), label: "ESTIMATED" as Label },
    { item: "Convex actions", cents: Math.round(over(n * u.actionGbHours.value, INCLUDED.actionGbHours) * priceRow("convex_actions").cents!), label: "ESTIMATED" as Label },
    { item: "Convex files", cents: Math.round(over(n * u.fileGb.value, INCLUDED.fileGb) * priceRow("convex_files").cents!), label: "ESTIMATED" as Label },
    { item: "Resend", cents: priceRow("resend_month").cents! + emailTiers * priceRow("resend_next").cents!, label: "ASSUMED" as Label },
  ];
  const totalCents = lines.reduce((sum, line) => sum + line.cents, 0);
  const fixedCents = priceRow("vercel_month").cents! + priceRow("convex_base").cents! * convexSeats + priceRow("resend_month").cents!;
  return { companies: n, totalCents, perCompanyCents: n > 0 ? Math.round(totalCents / n) : totalCents, fixedCents, lines, complete: false, unknown: ["Clerk", "Autumn"] };
}

/** The variable part per company at a scale: what one more company adds (the cash cost the gross margin counts). */
export function marginalInfraCents(companies: number): number {
  return Math.max(0, infrastructureMonth(companies + 1).totalCents - infrastructureMonth(companies).totalCents);
}

export const SCALE_POINTS = [1, 5, 10, 25, 50, 100, 250, 500, 1_000, 2_500, 5_000] as const;
