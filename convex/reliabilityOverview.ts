/**
 * Staff › Operations › Overview, the founder's minute (section 28 of the reliability programme): the platform's
 * condition in figures, each counted from records this backend keeps and each with where to look next.
 *
 * Nothing here is estimated. A figure the backend has no record for says so (`unavailable`, with why and where it is
 * measured instead) and one with too little behind it to mean anything says it is collecting (`collecting`): neither
 * is ever shown as healthy. Every read is bounded; a figure that reached its bound says `capped` rather than present
 * a partial count as the whole.
 *
 * Staff only, checked on the server. Counts and provider names only: no customer content, no address, no record of
 * what anyone wrote.
 */
import type { QueryCtx } from "./_generated/server";
import { recentRuns, WINDOW_DAYS } from "./agentHealth";
import { staffQuery } from "./lib/builders";
import { ACTIVE_LIFECYCLE, ATTENTION_LIFECYCLE } from "./lib/executionLifecycle";
import { environment } from "./lib/environment";
import { SEVERITIES, type Severity } from "./lib/operations/catalog";
import { SECURITY_INCIDENT_KINDS } from "./lib/security/catalog";
import { selfCheck } from "./operations";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The most rows read for any one figure. */
const CAP = 2000;
/** Fewer finished runs than this in the window and a completion rate is not yet meaningful. */
const MIN_RUNS_FOR_RATE = 5;

type Tone = "good" | "warning" | "bad" | "neutral";
type Metric =
  | { key: string; label: string; status: "measured"; value: number; unit: "count" | "percent"; tone: Tone; detail: string; href: string; capped: boolean }
  | { key: string; label: string; status: "collecting" | "unavailable"; detail: string; href: string | null };

async function counted<T>(read: Promise<T[]>): Promise<{ rows: T[]; capped: boolean }> {
  const rows = await read;
  return { rows: rows.slice(0, CAP), capped: rows.length > CAP };
}

function pct(part: number, whole: number): number {
  return Math.round((part / whole) * 1000) / 10;
}

/** Sends in the window, by how they ended. `not_sent` is a pre-send check refusing, not a failure of the platform. */
async function communications(ctx: QueryCtx, since: number) {
  const read = (status: "sent" | "delivered" | "failed") =>
    counted(
      ctx.db
        .query("messages")
        .withIndex("by_status_attempted", (q) => q.eq("status", status).gt("attemptedAt", since))
        .take(CAP + 1),
    );
  const [sent, delivered, failed] = await Promise.all([read("sent"), read("delivered"), read("failed")]);
  return { succeeded: sent.rows.length + delivered.rows.length, failed: failed.rows, capped: sent.capped || delivered.capped || failed.capped };
}

async function billing(ctx: QueryCtx, since: number) {
  const read = (status: "done" | "failed" | "unconfirmed" | "processing", from?: number) =>
    counted(
      ctx.db
        .query("billingRequests")
        .withIndex("by_status_updated", (q) => (from === undefined ? q.eq("status", status) : q.eq("status", status).gt("updatedAt", from)))
        .take(CAP + 1),
    );
  const [done, failed, unconfirmed, processing] = await Promise.all([read("done", since), read("failed", since), read("unconfirmed"), read("processing")]);
  return { done: done.rows.length, failed: failed.rows.length, unconfirmed: unconfirmed.rows.length, processing: processing.rows.length, capped: done.capped || failed.capped || unconfirmed.capped || processing.capped };
}

/** AI and messaging charges whose settlement is not yet known: held, being confirmed or released, or unverified. */
async function unsettledCharges(ctx: QueryCtx) {
  let total = 0;
  let capped = false;
  for (const settlement of ["pending_confirm", "pending_release", "unverified"] as const) {
    const rows = await ctx.db
      .query("aiExecutions")
      .withIndex("by_settlement_next", (q) => q.eq("settlement", settlement))
      .take(CAP + 1);
    total += Math.min(rows.length, CAP);
    capped ||= rows.length > CAP;
  }
  for (const settlement of ["pending_confirm", "pending_release", "pending_track", "unverified"] as const) {
    const rows = await ctx.db
      .query("messagingCharges")
      .withIndex("by_settlement_next", (q) => q.eq("settlement", settlement))
      .take(CAP + 1);
    total += Math.min(rows.length, CAP);
    capped ||= rows.length > CAP;
  }
  return { total, capped };
}

/** Hourly counts over the last day, oldest first: what screens reported, provider callbacks that threw, and sends that failed. */
async function errorTrend(ctx: QueryCtx, now: number, failedSends: { attemptedAt?: number }[]) {
  const start = Math.floor((now - DAY) / HOUR) * HOUR + HOUR;
  const buckets = Array.from({ length: 24 }, (_, i) => ({ at: start + i * HOUR, screens: 0, callbacks: 0, sends: 0 }));
  const slot = (at: number) => buckets[Math.floor((at - start) / HOUR)];
  let capped = false;
  for (const kind of ["client_failure", "webhook_failed"] as const) {
    const rows = await ctx.db
      .query("opsSignals")
      .withIndex("by_kind_at", (q) => q.eq("kind", kind).gte("at", start))
      .take(CAP * 2 + 1);
    capped ||= rows.length > CAP * 2;
    for (const row of rows.slice(0, CAP * 2)) {
      const bucket = slot(row.at);
      if (!bucket) continue;
      if (kind === "client_failure") bucket.screens++;
      else bucket.callbacks++;
    }
  }
  for (const row of failedSends) {
    const bucket = row.attemptedAt === undefined ? undefined : slot(row.attemptedAt);
    if (bucket) bucket.sends++;
  }
  return { buckets, capped };
}

/** The latest hourly read-only probe of each provider account (convex/providerHealth.ts), and any paused sender. */
async function integrations(ctx: QueryCtx, now: number) {
  const probes = await ctx.db
    .query("opsSignals")
    .withIndex("by_kind_at", (q) => q.eq("kind", "provider_probe").gt("at", now - DAY))
    .order("desc")
    .take(500);
  const latest = new Map<string, { provider: string; outcome: "ok" | "refused" | "unreachable" | null; at: number }>();
  for (const probe of probes) if (!latest.has(probe.source)) latest.set(probe.source, { provider: probe.source, outcome: probe.outcome ?? null, at: probe.at });
  const breakers = await ctx.db
    .query("providerBreakers")
    .withIndex("by_state", (q) => q.eq("state", "open"))
    .take(50);
  const paused = new Set(breakers.map((row) => row.provider));
  const providers = [...latest.values()]
    .map((row) => ({ ...row, paused: paused.has(row.provider) }))
    .sort((a, b) => a.provider.localeCompare(b.provider));
  for (const provider of paused) if (!latest.has(provider)) providers.push({ provider, outcome: null, at: 0, paused: true });
  return providers;
}

export const overview = staffQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const since = now - DAY;

    const companies = await ctx.db.query("companies").take(CAP + 1);
    const live = companies.slice(0, CAP).filter((row) => row.deletedAt === undefined && row.closingAt === undefined);

    const open = await ctx.db
      .query("incidents")
      .withIndex("by_resolved_seen", (q) => q.eq("resolvedAt", 0))
      .take(500);
    const affected = new Set(open.flatMap((row) => (row.companyId ? [row.companyId] : [])));
    const bySeverity = Object.fromEntries(SEVERITIES.map((severity) => [severity, 0])) as Record<Severity, number>;
    for (const row of open) bySeverity[row.severity]++;
    const connectionIncidents = open.filter((row) => row.area === "connections");

    const sends = await communications(ctx, since);
    const money = await billing(ctx, since);
    const charges = await unsettledCharges(ctx);
    const { runs, complete: runsComplete } = await recentRuns(ctx, now - WINDOW_DAYS * DAY, now);
    const ended = runs.filter((run) => !ACTIVE_LIFECYCLE.has(run.state) && run.state !== "cancelled");
    const completed = ended.filter((run) => run.state === "completed").length;
    const runsToday = ended.filter((run) => run.at > since);
    const troubledToday = runsToday.filter((run) => ATTENTION_LIFECYCLE.has(run.state)).length;
    const interrupted = runs.filter((run) => run.runtime === "agent" && (run.state === "interrupted" || run.state === "failed") && run.at > now - 3 * DAY).length;
    const recovering = open.filter((row) => row.state === "recovering").length;

    const screenFailures = await counted(
      ctx.db
        .query("opsSignals")
        .withIndex("by_kind_at", (q) => q.eq("kind", "client_failure").gt("at", since))
        .take(CAP + 1),
    );
    const warnings = await counted(
      ctx.db
        .query("securityEvents")
        .withIndex("by_at", (q) => q.gt("at", since))
        .order("desc")
        .take(CAP + 1),
    );
    const securityWarnings = warnings.rows.filter((row) => row.severity === "warning").length;
    const securityIncidents = open.filter((row) => row.kind in SECURITY_INCIDENT_KINDS).length;

    const providers = await integrations(ctx, now);
    const providersDown = providers.filter((row) => row.paused || (row.outcome !== null && row.outcome !== "ok")).length;
    const health = await selfCheck(ctx, now);
    const trend = await errorTrend(ctx, now, sends.failed);

    const succeeded = sends.succeeded + money.done + runsToday.length - troubledToday;
    const failedOps = sends.failed.length + money.failed + troubledToday + screenFailures.rows.length;

    const metrics: Metric[] = [
      {
        key: "availability",
        label: "Platform availability",
        status: "unavailable",
        detail: `Measured outside the app: the uptime workflow probes the site and /health every five minutes and opens a GitHub issue labelled "uptime" when either fails. This backend's own self-check is ${health.ok ? "passing" : `failing (${health.reasons.join(", ")})`}.`,
        href: "/staff/operations",
      },
      { key: "companies", label: "Active companies", status: "measured", value: live.length, unit: "count", tone: "neutral", detail: "Not deleted or closing.", href: "/staff/companies", capped: companies.length > CAP },
      { key: "affected", label: "Affected companies", status: "measured", value: affected.size, unit: "count", tone: affected.size ? "warning" : "good", detail: "With at least one open incident.", href: "/staff/operations/attention", capped: open.length >= 500 },
      succeeded + failedOps === 0
        ? { key: "operations", label: "Successful operations, 24 h", status: "collecting", detail: "Nothing recorded in the last day: sends, billing requests and agent runs.", href: "/staff/operations/activity" }
        : { key: "operations", label: "Successful operations, 24 h", status: "measured", value: pct(succeeded, succeeded + failedOps), unit: "percent", tone: failedOps / (succeeded + failedOps) > 0.1 ? "bad" : failedOps ? "warning" : "good", detail: `${succeeded} succeeded of ${succeeded + failedOps}: sends, billing requests, agent runs, and failures screens reported.`, href: "/staff/operations/activity", capped: sends.capped || money.capped || screenFailures.capped || !runsComplete },
      { key: "failed", label: "Failed operations, 24 h", status: "measured", value: failedOps, unit: "count", tone: failedOps ? "warning" : "good", detail: `${sends.failed.length} sends, ${money.failed} billing requests, ${troubledToday} agent runs, ${screenFailures.rows.length} screen failures.`, href: "/staff/reliability", capped: sends.capped || money.capped || screenFailures.capped },
      {
        key: "sessions",
        label: "Error-free sessions",
        status: "unavailable",
        detail: "Sessions are not tracked. Screens report failures (sampled and deduplicated), so failures are counted but sessions without one are not.",
        href: "/staff/reliability",
      },
      ended.length < MIN_RUNS_FOR_RATE && (completed > 0 || ended.length === 0)
        ? { key: "agents", label: `Agent completion, ${WINDOW_DAYS} days`, status: "collecting", detail: `${ended.length} finished run${ended.length === 1 ? "" : "s"} so far; a rate needs ${MIN_RUNS_FOR_RATE}.`, href: "/staff/operations/agent-health" }
        : { key: "agents", label: `Agent completion, ${WINDOW_DAYS} days`, status: "measured", value: pct(completed, ended.length), unit: "percent", tone: completed / ended.length < 0.8 ? "bad" : completed / ended.length < 0.95 ? "warning" : "good", detail: `${completed} of ${ended.length} finished runs completed (stopped by a person not counted).`, href: "/staff/operations/agent-health", capped: !runsComplete },
      { key: "recovery", label: "Pending recovery", status: "measured", value: recovering + interrupted, unit: "count", tone: recovering + interrupted ? "warning" : "good", detail: `${recovering} incidents recovering automatically; ${interrupted} agent runs ended early in the last three days.`, href: "/staff/operations/agent-health", capped: !runsComplete },
      { key: "money", label: "Unconfirmed financial transactions", status: "measured", value: money.unconfirmed + money.processing + charges.total, unit: "count", tone: money.unconfirmed + charges.total ? "warning" : "good", detail: `${money.unconfirmed} billing requests unconfirmed, ${money.processing} processing, ${charges.total} AI or messaging charges not yet settled.`, href: "/staff/operations/billing", capped: money.capped || charges.capped },
      { key: "communications", label: "Failed communications, 24 h", status: "measured", value: sends.failed.length, unit: "count", tone: sends.failed.length ? "warning" : "good", detail: `${sends.succeeded} sent or delivered.`, href: "/staff/operations/communications", capped: sends.capped },
      providers.length === 0
        ? { key: "integrations", label: "Integration availability", status: "collecting", detail: "No provider check has run in the last day.", href: "/staff/operations/connections" }
        : { key: "integrations", label: "Integration availability", status: "measured", value: providers.length - providersDown, unit: "count", tone: providersDown ? "bad" : connectionIncidents.length ? "warning" : "good", detail: `${providers.length - providersDown} of ${providers.length} providers answering; ${connectionIncidents.length} open connection incidents.`, href: "/staff/operations/connections", capped: false },
      { key: "security", label: "Security warnings, 24 h", status: "measured", value: securityWarnings + securityIncidents, unit: "count", tone: securityIncidents ? "bad" : securityWarnings ? "warning" : "good", detail: `${securityWarnings} warning events, ${securityIncidents} open security incidents.`, href: "/staff/security", capped: warnings.capped },
    ];

    return {
      now,
      metrics,
      bySeverity,
      trend: trend.buckets,
      trendCapped: trend.capped,
      providers,
      deployment: { environment: environment(), release: process.env.SELESTIAL_RELEASE?.trim().slice(0, 40) || null, selfCheck: health },
    };
  },
});
