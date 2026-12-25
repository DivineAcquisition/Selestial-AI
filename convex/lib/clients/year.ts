/**
 * A client's last twelve months as visits and breaks, for the ring on their page. A break is measured against the
 * client's own rhythm, never a fixed number of days: a fortnightly client who misses two months has one, and a client
 * who books every quarter does not.
 */
const DAY = 24 * 60 * 60 * 1000;

export type Break = { from: number; to: number | null };

/** The usual time between two visits: the median, so one long break does not hide itself. */
export function usualGap(visits: readonly number[]): number | null {
  if (visits.length < 3) return null;
  const gaps = visits
    .slice(1)
    .map((at, i) => at - visits[i])
    .sort((a, b) => a - b);
  return gaps[Math.floor((gaps.length - 1) / 2)];
}

/** Longer than two and a half times the usual gap, and never under five weeks. `to` is null while it is still going on. */
export function breaksIn(visits: readonly number[], asOf: number, nextAt: number | null): Break[] {
  const usual = usualGap(visits);
  if (usual === null) return [];
  const long = Math.max(usual * 2.5, 35 * DAY);
  const out: Break[] = [];
  for (let i = 1; i < visits.length; i += 1) if (visits[i] - visits[i - 1] > long) out.push({ from: visits[i - 1], to: visits[i] });
  const last = visits[visits.length - 1];
  // A visit already booked ends the wait: the client has not stopped.
  if (nextAt === null && asOf - last > long) out.push({ from: last, to: null });
  return out;
}
