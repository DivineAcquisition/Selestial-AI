/**
 * Adding up commercial sites by client, site or region. Pure, so the screen and a test add the same way.
 *
 * A total says how many sites it is complete for. A figure nobody knows is never added as zero, and one price over several
 * sites is counted once for its client and never guessed for a site.
 */
export type SiteFigures = {
  visits: { scheduled: number; done: number };
  hours: { actual: number | null; bid: number | null };
  laborRateCents: number | null;
  inspected: number;
  openIssues: number;
  /** Scheduled for the month. Null when the fee isn't divided or a visit has no price. */
  valueCents: number | null;
  earnedCents: number | null;
  costCents: number | null;
  /** Why there is no margin yet. */
  waiting: string[];
};
export type SiteRow = { contractId: string; siteKey: string; label: string; client: string; customerId: string; region: string; figures: SiteFigures | null };
export type ContractRow = { contractId: string; customerId: string; client: string; undividedCents: number | null; renewal: { daysLeft: number; decided: boolean } | null };
export type By = "client" | "site" | "region";

/** A known total, and how many of its parts are in it. */
export type Partial_ = { value: number; known: number; of: number };
const add = (values: (number | null)[]): Partial_ => ({ value: values.reduce<number>((sum, value) => sum + (value ?? 0), 0), known: values.filter((value) => value !== null).length, of: values.length });

export type Group = {
  key: string;
  name: string;
  detail: string | null;
  sites: SiteRow[];
  loaded: number;
  visits: { scheduled: number; done: number };
  /** Above zero: more hours were worked than bid. Only sites where both are known. */
  hoursOver: Partial_;
  laborOverCents: Partial_;
  inspected: number;
  openIssues: number;
  value: Partial_;
  /** One price over several sites, counted here once. Always zero when grouping by site or region, where nobody can say whose it is. */
  undividedCents: number;
  margin: { percent: number | null; profitCents: number; known: number; of: number };
};

/** Contracts that end within `days` with nothing decided: the monthly value that could be lost, counted once each. */
export function exposed(contracts: readonly ContractRow[], days = 90): ContractRow[] {
  return contracts.filter((row) => row.renewal && !row.renewal.decided && row.renewal.daysLeft >= 0 && row.renewal.daysLeft <= days);
}

export function rollUp(rows: readonly SiteRow[], contracts: readonly ContractRow[], by: By): Group[] {
  const groups = new Map<string, { name: string; detail: string | null; sites: SiteRow[] }>();
  for (const row of rows) {
    const [key, name, detail] = by === "client" ? [row.customerId, row.client, null] : by === "region" ? [row.region, row.region, null] : [`${row.contractId}:${row.siteKey}`, row.label, row.client];
    const group = groups.get(key) ?? { name, detail, sites: [] };
    group.sites.push(row);
    groups.set(key, group);
  }
  return [...groups.entries()]
    .map(([key, group]) => {
      const got = group.sites.flatMap((row) => (row.figures ? [row.figures] : []));
      const over = (row: SiteFigures) => (row.hours.actual === null || row.hours.bid === null ? null : row.hours.actual - row.hours.bid);
      const full = got.filter((row) => row.costCents !== null && row.earnedCents !== null);
      const earned = full.reduce((sum, row) => sum + row.earnedCents!, 0);
      const profitCents = earned - full.reduce((sum, row) => sum + row.costCents!, 0);
      return {
        key,
        ...group,
        loaded: got.length,
        visits: { scheduled: got.reduce((sum, row) => sum + row.visits.scheduled, 0), done: got.reduce((sum, row) => sum + row.visits.done, 0) },
        hoursOver: add(got.map(over)),
        laborOverCents: add(got.map((row) => (over(row) === null || row.laborRateCents === null ? null : Math.round(over(row)! * row.laborRateCents)))),
        inspected: got.reduce((sum, row) => sum + row.inspected, 0),
        openIssues: got.reduce((sum, row) => sum + row.openIssues, 0),
        value: add(got.map((row) => row.valueCents)),
        undividedCents: by === "client" ? contracts.filter((row) => row.customerId === key).reduce((sum, row) => sum + (row.undividedCents ?? 0), 0) : 0,
        // The margin of the sites whose costs are all known, never of the group as if they were all of it.
        margin: { percent: earned > 0 ? Math.round((profitCents / earned) * 1000) / 10 : null, profitCents, known: full.length, of: group.sites.length },
      };
    })
    .sort((a, b) => b.value.value + b.undividedCents - (a.value.value + a.undividedCents) || a.name.localeCompare(b.name));
}
