/**
 * Offline experiment: estimating the labor a scheduled visit will take (docs/learning/00-architecture.md § Offline labor experiment).
 *
 * Synthetic records only. Production inference is off: nothing here is called by scheduling, pricing or dispatch,
 * and an experiment's manifest says so. Promotion needs a real, authorized holdout and an explicit release decision.
 *
 * The target is summed verified cleaner-minutes: two cleaners who each worked 90 minutes is 180, not the 90 minutes
 * the visit occupied the calendar. Elapsed time, planned hours and travel are kept apart and never used as the target.
 * Only features known when the visit is scheduled are read (service, property attributes, frequency, approved extras,
 * crew size); anything recorded during or after the visit is not a feature.
 *
 * Two approaches on the same time split:
 *   - grouped median: the median of training visits with the same service, size band and extras, falling back to the
 *     service's median when the group is sparse, and giving no estimate when the service itself is sparse;
 *   - ridge regression: one small linear model on one-hot and numeric features, standardized with training-only
 *     statistics.
 */

export const LABOR_CODE_VERSION = "labor-experiment-2026-12-18";

export const SERVICES = ["standard", "deep", "move_out", "post_construction"] as const;
export type Service = (typeof SERVICES)[number];
export const FREQUENCIES = ["weekly", "biweekly", "monthly", "one_time"] as const;
export const EXTRAS = ["oven", "fridge", "windows", "cabinets"] as const;

export type Property = { id: string; bedrooms: number; bathrooms: number; sqft: number; pets: boolean };

/** One visit, as history would hold it. Only `features()` decides what a model may read. */
export type VisitRecord = {
  visitId: string;
  propertyId: string;
  scheduledAt: number;
  service: Service;
  frequency: (typeof FREQUENCIES)[number];
  extras: string[];
  crewSize: number;
  property: Property;
  /** Planned hours on the calendar: a plan, never the target. */
  plannedMinutes: number;
  /** Verified work sessions per cleaner (start and finish received as they happened). Empty when unverified. */
  workedMinutes: number[];
  /** First start to last finish: calendar occupancy, kept apart. */
  elapsedMinutes: number | null;
  travelMinutes: number;
  /** Recorded after the visit. Never a feature. */
  afterVisit: { rating: number; notes: string };
};

/** The scheduling-time features. Adding a field recorded later fails the leakage test (labor.test.ts). */
export const FEATURE_SCHEMA = ["service", "frequency", "bedrooms", "bathrooms", "sqft", "pets", "extras", "crewSize"] as const;

export function features(visit: VisitRecord): Record<(typeof FEATURE_SCHEMA)[number], string | number | boolean | string[]> {
  return { service: visit.service, frequency: visit.frequency, bedrooms: visit.property.bedrooms, bathrooms: visit.property.bathrooms, sqft: visit.property.sqft, pets: visit.property.pets, extras: [...visit.extras].sort(), crewSize: visit.crewSize };
}

/** Summed verified cleaner-minutes, or null when any crew member's time is unverified. */
export function target(visit: VisitRecord): number | null {
  if (visit.workedMinutes.length === 0 || visit.workedMinutes.length !== visit.crewSize) return null;
  return visit.workedMinutes.reduce((n, m) => n + m, 0);
}

// ── Synthetic generator ─────────────────────────────────────────────────────────────────────────

/** A small deterministic generator (mulberry32), so every run of the experiment sees the same records. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BASE: Record<Service, number> = { standard: 120, deep: 240, move_out: 300, post_construction: 420 };
const EXTRA_MINUTES: Record<string, number> = { oven: 35, fridge: 30, windows: 45, cabinets: 40 };

export function generateVisits(seed = 20261218, count = 600): VisitRecord[] {
  const r = rng(seed);
  const pick = <T>(items: readonly T[]) => items[Math.floor(r() * items.length)]!;
  const properties: (Property & { quirk: number })[] = Array.from({ length: 80 }, (_, i) => {
    const bedrooms = 1 + Math.floor(r() * 5);
    return { id: `prop-${i + 1}`, bedrooms, bathrooms: Math.max(1, Math.min(4, bedrooms - 1 + Math.floor(r() * 2))), sqft: 600 + bedrooms * 350 + Math.floor(r() * 400), pets: r() < 0.35, quirk: 0.8 + r() * 0.5 };
  });
  const start = Date.UTC(2026, 0, 5, 15);
  const visits: VisitRecord[] = [];
  for (let i = 0; i < count; i++) {
    // Ten properties first book in the last quarter: the test period holds homes the models have never seen.
    const late = i >= count * 0.78 && r() < 0.3;
    const property = late ? properties[70 + Math.floor(r() * 10)]! : properties[Math.floor(r() * 70)]!;
    // A rare service: too few visits to estimate. The experiment must say so rather than guess.
    const service: Service = i % 150 === 7 ? "post_construction" : pick(["standard", "standard", "standard", "deep", "move_out"] as const);
    const frequency = service === "standard" ? pick(["weekly", "biweekly", "monthly"] as const) : "one_time";
    const extras = EXTRAS.filter(() => r() < (service === "standard" ? 0.12 : 0.35));
    const crewSize = service === "standard" ? (property.bedrooms >= 4 ? 2 : 1) : property.bedrooms >= 3 ? 3 : 2;
    const truth = (BASE[service] + property.bedrooms * 22 + property.bathrooms * 28 + (property.pets ? 25 : 0) + extras.reduce((n, e) => n + EXTRA_MINUTES[e]!, 0)) * property.quirk * (frequency === "weekly" ? 0.85 : frequency === "monthly" ? 1.1 : 1);
    const noisy = truth * (0.85 + r() * 0.3);
    const per = Array.from({ length: crewSize }, () => Math.round((noisy / crewSize) * (0.9 + r() * 0.2)));
    // About one visit in twelve has a cleaner whose finish was never received: no verified total.
    const verified = r() > 0.08;
    const scheduledAt = start + Math.floor((i / count) * 330) * 86_400_000 + Math.floor(r() * 8) * 3_600_000;
    visits.push({
      visitId: `visit-${i + 1}`,
      propertyId: property.id,
      scheduledAt,
      service,
      frequency,
      extras,
      crewSize,
      property: { id: property.id, bedrooms: property.bedrooms, bathrooms: property.bathrooms, sqft: property.sqft, pets: property.pets },
      plannedMinutes: Math.round((BASE[service] * 1.1) / crewSize / 30) * 30,
      workedMinutes: verified ? per : per.slice(1),
      elapsedMinutes: verified ? Math.max(...per) + Math.round(r() * 15) : null,
      travelMinutes: 10 + Math.floor(r() * 30),
      afterVisit: { rating: 3 + Math.floor(r() * 3), notes: "Synthetic." },
    });
    // Some histories hold the same visit twice (exported twice, or re-synced). Kept together, counted once.
    if (r() < 0.04) visits.push({ ...visits[visits.length - 1]!, workedMinutes: [...visits[visits.length - 1]!.workedMinutes] });
  }
  return visits;
}

// ── Split ───────────────────────────────────────────────────────────────────────────────────────

export type Split = { train: VisitRecord[]; test: VisitRecord[]; cutoff: number; duplicatesDropped: number; ineligible: number };

/**
 * Eligible visits (a verified target), one per visit id, split by time: everything scheduled before the cutoff
 * trains, everything after tests. Duplicates collapse before the split, so no copy can sit on both sides.
 */
export function timeSplit(visits: VisitRecord[], trainShare = 0.75): Split {
  const byId = new Map<string, VisitRecord>();
  let duplicatesDropped = 0;
  for (const visit of visits) {
    if (byId.has(visit.visitId)) duplicatesDropped++;
    else byId.set(visit.visitId, visit);
  }
  const unique = [...byId.values()];
  const eligible = unique.filter((visit) => target(visit) !== null).sort((a, b) => a.scheduledAt - b.scheduledAt || a.visitId.localeCompare(b.visitId));
  const cutoffIndex = Math.floor(eligible.length * trainShare);
  const cutoff = eligible[cutoffIndex]?.scheduledAt ?? Number.POSITIVE_INFINITY;
  return { train: eligible.filter((visit) => visit.scheduledAt < cutoff), test: eligible.filter((visit) => visit.scheduledAt >= cutoff), cutoff, duplicatesDropped, ineligible: unique.length - eligible.length };
}

// ── Models ──────────────────────────────────────────────────────────────────────────────────────

export type Estimator = { name: string; estimate: (visit: VisitRecord) => number | null; params: Record<string, unknown> };

const median = (values: number[]) => {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};
const sizeBand = (visit: VisitRecord) => (visit.property.bedrooms <= 2 ? "small" : visit.property.bedrooms <= 3 ? "medium" : "large");

export const MIN_GROUP = 5;

export function groupedMedian(train: VisitRecord[], minGroup = MIN_GROUP): Estimator {
  const groups = new Map<string, number[]>();
  const services = new Map<string, number[]>();
  for (const visit of train) {
    const t = target(visit)!;
    const key = `${visit.service}|${sizeBand(visit)}|${visit.extras.length}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
    services.set(visit.service, [...(services.get(visit.service) ?? []), t]);
  }
  return {
    name: "grouped_median",
    params: { minGroup, groups: groups.size, fallback: "service median when the group has fewer than minGroup visits; no estimate when the service does" },
    estimate: (visit) => {
      const group = groups.get(`${visit.service}|${sizeBand(visit)}|${visit.extras.length}`);
      if (group && group.length >= minGroup) return median(group);
      const service = services.get(visit.service);
      if (service && service.length >= minGroup) return median(service);
      return null;
    },
  };
}

function vectorOf(visit: VisitRecord): number[] {
  return [
    ...SERVICES.map((s) => (visit.service === s ? 1 : 0)),
    ...FREQUENCIES.map((f) => (visit.frequency === f ? 1 : 0)),
    visit.property.bedrooms,
    visit.property.bathrooms,
    visit.property.sqft / 1000,
    visit.property.pets ? 1 : 0,
    ...EXTRAS.map((e) => (visit.extras.includes(e) ? 1 : 0)),
    visit.crewSize,
  ];
}

/** Solves (XᵀX + λI)w = Xᵀy by Gaussian elimination. Small and dependency-free on purpose. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    const p = m[col]![col]! || 1e-12;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const f = m[row]![col]! / p;
      for (let k = col; k <= n; k++) m[row]![k]! -= f * m[col]![k]!;
    }
  }
  return m.map((row, i) => row[n]! / (row[i]! || 1e-12));
}

export function ridge(train: VisitRecord[], lambda = 1, minService = MIN_GROUP): Estimator {
  const xs = train.map(vectorOf);
  const ys = train.map((visit) => target(visit)!);
  const d = xs[0]?.length ?? 0;
  // Standardization from training rows only.
  const mean = Array.from({ length: d }, (_, j) => xs.reduce((n, x) => n + x[j]!, 0) / Math.max(1, xs.length));
  const std = Array.from({ length: d }, (_, j) => Math.sqrt(xs.reduce((n, x) => n + (x[j]! - mean[j]!) ** 2, 0) / Math.max(1, xs.length)) || 1);
  const yMean = ys.reduce((n, y) => n + y, 0) / Math.max(1, ys.length);
  const z = xs.map((x) => x.map((value, j) => (value - mean[j]!) / std[j]!));
  const xtx = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j) => z.reduce((n, row) => n + row[i]! * row[j]!, 0) + (i === j ? lambda : 0)));
  const xty = Array.from({ length: d }, (_, i) => z.reduce((n, row, k) => n + row[i]! * (ys[k]! - yMean), 0));
  const w = d ? solve(xtx, xty) : [];
  const serviceCounts = new Map<string, number>();
  for (const visit of train) serviceCounts.set(visit.service, (serviceCounts.get(visit.service) ?? 0) + 1);
  return {
    name: "ridge",
    params: { lambda, features: d, standardizedOn: "training rows only", minService },
    estimate: (visit) => {
      if ((serviceCounts.get(visit.service) ?? 0) < minService) return null;
      const x = vectorOf(visit);
      return Math.max(30, yMean + x.reduce((n, value, j) => n + ((value - mean[j]!) / std[j]!) * w[j]!, 0));
    },
  };
}

// ── Evaluation ──────────────────────────────────────────────────────────────────────────────────

export type LaborMetrics = {
  estimated: number;
  noEstimate: number;
  mae: number | null;
  medianAbsError: number | null;
  /** Share of estimates below the verified minutes: crews running late. */
  underestimationRate: number | null;
  /** Misses of more than 30% of the verified minutes and more than 45 minutes. */
  largeMisses: number;
  byService: { service: string; visits: number; estimated: number; mae: number | null }[];
  familiar: { visits: number; mae: number | null };
  unseen: { visits: number; mae: number | null };
};

export function evaluate(estimator: Estimator, test: VisitRecord[], train: VisitRecord[]): LaborMetrics {
  const seen = new Set(train.map((visit) => visit.propertyId));
  const rows = test.map((visit) => ({ visit, actual: target(visit)!, guess: estimator.estimate(visit) }));
  const done = rows.filter((row) => row.guess !== null) as { visit: VisitRecord; actual: number; guess: number }[];
  const errs = (list: typeof done) => list.map((row) => Math.abs(row.guess - row.actual));
  const mae = (list: typeof done) => (list.length ? errs(list).reduce((n, e) => n + e, 0) / list.length : null);
  return {
    estimated: done.length,
    noEstimate: rows.length - done.length,
    mae: mae(done),
    medianAbsError: done.length ? median(errs(done)) : null,
    underestimationRate: done.length ? done.filter((row) => row.guess < row.actual).length / done.length : null,
    largeMisses: done.filter((row) => Math.abs(row.guess - row.actual) > Math.max(45, row.actual * 0.3)).length,
    byService: SERVICES.map((service) => ({ service, visits: rows.filter((row) => row.visit.service === service).length, estimated: done.filter((row) => row.visit.service === service).length, mae: mae(done.filter((row) => row.visit.service === service)) })),
    familiar: { visits: rows.filter((row) => seen.has(row.visit.propertyId)).length, mae: mae(done.filter((row) => seen.has(row.visit.propertyId))) },
    unseen: { visits: rows.filter((row) => !seen.has(row.visit.propertyId)).length, mae: mae(done.filter((row) => !seen.has(row.visit.propertyId))) },
  };
}

export type LaborManifest = {
  key: string;
  dataset: { origin: "synthetic"; seed: number; records: number; duplicatesDropped: number; ineligible: number };
  eligibility: string;
  featureSchema: readonly string[];
  target: string;
  window: { trainFrom: number; trainTo: number; testFrom: number; testTo: number };
  codeVersion: string;
  models: { name: string; params: Record<string, unknown>; metrics: LaborMetrics }[];
  fallback: string;
  inference: "disabled";
  promotion: string;
  retirement: string;
};

/** The whole experiment, reproducibly: generate, split, fit both, evaluate on the held-out later period. */
export function runLaborExperiment(seed = 20261218, count = 600): LaborManifest {
  const visits = generateVisits(seed, count);
  const split = timeSplit(visits);
  const estimators = [groupedMedian(split.train), ridge(split.train)];
  const span = (list: VisitRecord[]) => ({ from: Math.min(...list.map((v) => v.scheduledAt)), to: Math.max(...list.map((v) => v.scheduledAt)) });
  const train = span(split.train);
  const test = span(split.test);
  return {
    key: `labor-${seed}-${count}`,
    dataset: { origin: "synthetic", seed, records: visits.length, duplicatesDropped: split.duplicatesDropped, ineligible: split.ineligible },
    eligibility: "A visit is eligible when every crew member's start and finish were received as they happened; planned hours are never substituted.",
    featureSchema: FEATURE_SCHEMA,
    target: "Summed verified cleaner-minutes (2 cleaners × 90 minutes = 180).",
    window: { trainFrom: train.from, trainTo: train.to, testFrom: test.from, testTo: test.to },
    codeVersion: LABOR_CODE_VERSION,
    models: estimators.map((estimator) => ({ name: estimator.name, params: estimator.params, metrics: evaluate(estimator, split.test, split.train) })),
    fallback: `Group median → service median (≥ ${MIN_GROUP} training visits) → no estimate. The scheduler keeps its current planned hours.`,
    inference: "disabled",
    promotion: "Needs a real, authorized company holdout evaluated under the same manifest, and an explicit release decision. Synthetic results are not evidence about any real company.",
    retirement: "Retire the manifest when its code version or feature schema changes; replay the stored seed to reproduce it.",
  };
}
