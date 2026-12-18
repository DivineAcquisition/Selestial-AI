/**
 * Marketing's numbers and what they say (docs/marketing/02-execution.md). Pure.
 *
 * Two kinds of figures are kept apart and never added together: what an ad platform reported (spend, clicks, the
 * leads it counted) and what Selestial's own records confirm (inquiries, bookings, completed visits, revenue). A
 * figure that can't be worked out is null and shown as "not available", never as zero: no bookings recorded yet is
 * not the same as zero bookings, and a cost per booking with no bookings is not a number.
 *
 * The worked example the brief gives, and that the tests check: $1,019 spent, 65 leads and 2 bookings is a cost per
 * lead of $15.68, a cost per booking of $509.50 and 3.08% of leads booking. That is a problem after the lead, not in
 * the ads, so Marketing does not spend more; it hands the finding to Sales.
 */

export type Basis = "reported" | "confirmed";

export type FunnelInput = {
  spendCents: number | null;
  leads: number | null;
  bookings: number | null;
  /** New customers, when known. */
  customers?: number | null;
  /** Revenue from the bookings, when known. */
  revenueCents?: number | null;
  /** Gross margin on that revenue, 0 to 1, when the company gave one. */
  marginRate?: number | null;
};

export type Metrics = {
  costPerLeadCents: number | null;
  costPerBookingCents: number | null;
  /** Leads that booked, 0 to 1. */
  leadToBooking: number | null;
  customerAcquisitionCents: number | null;
  /** Revenue for each dollar spent. */
  roas: number | null;
  /** Margin on the revenue, less the spend. */
  contributionCents: number | null;
};

const known = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);
const per = (spend: number | null, count: number | null | undefined) => (known(spend) && known(count) && count > 0 ? Math.round(spend / count) : null);

export function metricsOf(input: FunnelInput): Metrics {
  const { spendCents, leads, bookings } = input;
  const revenue = input.revenueCents ?? null;
  return {
    costPerLeadCents: per(spendCents, leads),
    costPerBookingCents: per(spendCents, bookings),
    leadToBooking: known(leads) && known(bookings) && leads > 0 ? bookings / leads : null,
    customerAcquisitionCents: per(spendCents, input.customers),
    roas: known(spendCents) && known(revenue) && spendCents > 0 ? revenue / spendCents : null,
    contributionCents: known(spendCents) && known(revenue) && known(input.marginRate) ? Math.round(revenue * input.marginRate - spendCents) : null,
  };
}

export const NOT_AVAILABLE = "Not available";

export function dollars(cents: number | null): string {
  if (!known(cents)) return NOT_AVAILABLE;
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function percent(rate: number | null, digits = 2): string {
  return known(rate) ? `${(rate * 100).toFixed(digits)}%` : NOT_AVAILABLE;
}

/**
 * Below this share of leads booking, with enough leads to judge, the trouble is after the lead: answering speed,
 * the quote, the price, the offer. More ad spend would buy more of the same.
 */
export const POOR_LEAD_TO_BOOKING = 0.1;
export const MIN_LEADS_TO_JUDGE = 20;

export type Finding = {
  key: "poor_conversion" | "expensive_leads" | "no_leads" | "capacity_full" | "not_enough_data";
  says: string;
  /** Who should act on it. Marketing never changes another agent's records; it hands the finding over. */
  handTo: "sales" | "dispatch" | "recruiter" | "retention" | null;
  /** Whether more spend could help. When false, Marketing will not raise a budget. */
  moreSpendHelps: boolean;
};

/** What the numbers say, and whether spending more could help. */
export function diagnose(input: { funnel: FunnelInput; capacityServices: number | null; targetCostPerLeadCents?: number | null }): Finding[] {
  const m = metricsOf(input.funnel);
  const out: Finding[] = [];
  const leads = input.funnel.leads;
  if (!known(leads) || !known(input.funnel.spendCents)) {
    out.push({ key: "not_enough_data", says: "Spend or leads aren't known yet, so nothing is judged.", handTo: null, moreSpendHelps: false });
  } else if (leads === 0) {
    out.push({ key: "no_leads", says: `${dollars(input.funnel.spendCents)} spent and no leads yet. The ads, the audience or the landing page need a look before anything else.`, handTo: null, moreSpendHelps: false });
  } else if (leads >= MIN_LEADS_TO_JUDGE && m.leadToBooking !== null && m.leadToBooking < POOR_LEAD_TO_BOOKING) {
    out.push({
      key: "poor_conversion",
      says: `${leads} leads became ${input.funnel.bookings} booking${input.funnel.bookings === 1 ? "" : "s"} (${percent(m.leadToBooking)}). Leads cost ${dollars(m.costPerLeadCents)}, but each booking cost ${dollars(m.costPerBookingCents)}. The leads arrive; they aren't booking. Look at how fast they're answered, the quote and the offer before spending more.`,
      handTo: "sales",
      moreSpendHelps: false,
    });
  }
  if (known(input.targetCostPerLeadCents) && m.costPerLeadCents !== null && m.costPerLeadCents > input.targetCostPerLeadCents * 1.5) {
    out.push({ key: "expensive_leads", says: `Leads cost ${dollars(m.costPerLeadCents)}, more than half again your target of ${dollars(input.targetCostPerLeadCents)}.`, handTo: null, moreSpendHelps: false });
  }
  if (input.capacityServices !== null && input.capacityServices <= 0) {
    out.push({ key: "capacity_full", says: "The crews have no room for more visits in the next two weeks. More leads now would wait or be turned away.", handTo: "recruiter", moreSpendHelps: false });
  }
  return out;
}

/** Whether a budget raise is ruled out by the numbers, with the reason. */
export function raiseBlocked(findings: readonly Finding[]): string | null {
  const blocking = findings.find((f) => !f.moreSpendHelps);
  return blocking ? blocking.says : null;
}
