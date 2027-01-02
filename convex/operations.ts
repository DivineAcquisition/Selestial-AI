/**
 * Selestial's operational monitoring (docs/operations/02-incidents.md): the checks that find incidents,
 * and what Selestial staff read and do about them. The staff Operations workspace reads these.
 *
 * Every count and state here comes from records: incidents and the source records they name. Nothing
 * is estimated, and no model is asked about infrastructure health.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { managerMutation, managerQuery, staffMutation, staffQuery } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { AREAS, CLOSE_BY_HAND, KIND_LABELS, SEVERITIES, areaValidator, checkValidator, nextActor, severityRank, stateValidator, type Area, type Severity, type State } from "./lib/operations/catalog";
import { DETECTORS, detectorFor } from "./lib/operations/detectors";
import { incidentPhase, incidentScope, PHASE_WORDS, QUIET_WORDS, reevaluate, SCOPE_WORDS, resolveIncident, runDetector, stateWords, verifyIncident } from "./lib/operations/incidents";
import { ALERT_CHANNELS, ALERT_PROBLEM_WORDS, combineOutcomes, type AlertLine, type AlertProblem } from "./lib/operations/alerts";
import { environment, isNonProduction } from "./lib/environment";
import { billingReadiness, messagingCharges, rateCardReadiness } from "./lib/operations/readiness";
import { queueStaffAlert } from "./lib/operations/notify";
import { alertRecipients, alertSettings } from "./lib/operations/alertSettings";
import { incidentReference, ownerCard, ownerUpdate } from "./lib/operations/owner";
import { AUTO_RECONCILE_MS, firstAttempt, reconcilable, startReconcile } from "./lib/operations/reconcile";
import { recordEvent } from "./lib/events";
import { text } from "./lib/text";

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
/** Provider callback failures are kept this long for the checks to read. */
const SIGNAL_KEEP = 7 * DAY;
/** At most this many failures are recorded in five minutes, so a flood of bad callbacks cannot flood the table. */
const SIGNAL_CAP = 200;

// ── Running the checks ────────────────────────────────────────────────────────────────────────────

/** Every five minutes (convex/crons.ts): starts each check that is due, each in its own transaction. */
export const tick = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let started = 0;
    for (const detector of DETECTORS) {
      const row = await ctx.db
        .query("monitorChecks")
        .withIndex("by_check", (q) => q.eq("check", detector.check))
        .first();
      // Thirty seconds of slack, so a check every five minutes is not skipped by a tick that ran a moment early.
      if (row && now - row.lastStartedAt < detector.everyMinutes * MINUTE - 30 * 1000) continue;
      if (row) await ctx.db.patch(row._id, { lastStartedAt: now });
      else await ctx.db.insert("monitorChecks", { check: detector.check, lastStartedAt: now });
      // One after another: a dozen started in the same moment on a busy backend run out of the second each has.
      await ctx.scheduler.runAfter(started * 250, internal.operations.runCheck, { check: detector.check });
      started += 1;
    }
    return started;
  },
});

/** One check. If it throws, nothing it did is kept and its last finish stays old, so it shows as failing. */
export const runCheck = internalMutation({
  args: { check: checkValidator },
  handler: async (ctx, args) => {
    const now = Date.now();
    const result = await runDetector(ctx, detectorFor(args.check), now);
    // A fresh unconfirmed text is checked with the provider by Selestial itself; an older one waits for a person.
    if (args.check === "uncertain_messages") await autoReconcile(ctx, now);
    if (args.check === "inbound_processing" || args.check === "client_failures") {
      const kind = args.check === "inbound_processing" ? "webhook_failed" : "client_failure";
      const old = await ctx.db
        .query("opsSignals")
        .withIndex("by_kind_at", (q) => q.eq("kind", kind).lt("at", now - SIGNAL_KEEP))
        .take(200);
      for (const row of old) await ctx.db.delete(row._id);
    }
    const row = await ctx.db
      .query("monitorChecks")
      .withIndex("by_check", (q) => q.eq("check", args.check))
      .first();
    if (row) await ctx.db.patch(row._id, { lastFinishedAt: now, found: result.found });
    else await ctx.db.insert("monitorChecks", { check: args.check, lastStartedAt: now, lastFinishedAt: now, found: result.found });
    return result;
  },
});

async function autoReconcile(ctx: MutationCtx, now: number) {
  const rows = await ctx.db
    .query("messages")
    .withIndex("by_status_attempted", (q) => q.eq("status", "unconfirmed").gte("attemptedAt", now - AUTO_RECONCILE_MS))
    .take(50);
  // Bounded by the first attempt, so a check that keeps losing its own answer is retried for 30 minutes, then left to a person.
  for (const message of rows) if (reconcilable(message, now) && !message.reconcile && now - (firstAttempt(message) ?? now) < AUTO_RECONCILE_MS) await startReconcile(ctx, message, { kind: "system" });
}

/** Whether this route's last accepted delivery is due to be written down again. Read first, so most callbacks write nothing. */
export const webhookDue = internalQuery({
  args: { route: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("providerCallbacks")
      .withIndex("by_route", (q) => q.eq("route", args.route))
      .first();
    return !row || Date.now() - row.lastAcceptedAt > 10 * MINUTE;
  },
});

/** A provider called in with a signature that checked out, and it was handled (convex/lib/builders.ts providerWebhook). */
export const webhookAccepted = internalMutation({
  args: { route: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await ctx.db
      .query("providerCallbacks")
      .withIndex("by_route", (q) => q.eq("route", args.route))
      .first();
    if (!row) await ctx.db.insert("providerCallbacks", { route: args.route, lastAcceptedAt: now });
    else if (now - row.lastAcceptedAt > 10 * MINUTE) await ctx.db.patch(row._id, { lastAcceptedAt: now });
    return null;
  },
});

/** A provider callback that verified but could not be processed (convex/lib/builders.ts providerWebhook). */
export const webhookFailed = internalMutation({
  args: { source: v.string(), detail: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const recent = await ctx.db
      .query("opsSignals")
      .withIndex("by_kind_at", (q) => q.eq("kind", "webhook_failed").gt("at", now - 5 * MINUTE))
      .take(SIGNAL_CAP);
    if (recent.length >= SIGNAL_CAP) return null;
    await ctx.db.insert("opsSignals", { kind: "webhook_failed", source: args.source.slice(0, 100), detail: args.detail.split("\n")[0].slice(0, 300), at: now });
    return null;
  },
});

// ── What staff read ──────────────────────────────────────────────────────────────────────────────

type Freshness = "ok" | "stale" | "failing" | "never_run";

/** How each check is doing. A check that has not finished for three of its intervals is stale. */
function freshness(row: Doc<"monitorChecks"> | null, everyMinutes: number, now: number): Freshness {
  if (!row?.lastFinishedAt) return row && now - row.lastStartedAt > 10 * MINUTE ? "failing" : "never_run";
  if (row.lastStartedAt - row.lastFinishedAt > 10 * MINUTE) return "failing";
  if (now - row.lastFinishedAt > 3 * everyMinutes * MINUTE) return "stale";
  return "ok";
}

async function companyNames(ctx: { db: { get: (id: Id<"companies">) => Promise<Doc<"companies"> | null> } }, ids: Iterable<Id<"companies">>) {
  const names = new Map<string, string>();
  for (const id of ids) {
    if (names.has(id)) continue;
    const company = await ctx.db.get(id);
    names.set(id, company?.name ?? "Deleted company");
  }
  return names;
}

function incidentRow(incident: Doc<"incidents">, names: Map<string, string>) {
  const phase = incidentPhase(incident, Date.now());
  const scope = incidentScope(incident);
  return {
    id: incident._id,
    reference: incidentReference(incident._id),
    scope,
    scopeWords: SCOPE_WORDS[scope],
    kind: incident.kind,
    label: KIND_LABELS[incident.kind],
    /** Closed because reports stopped; nothing showed it fixed. */
    quiet: incident.closedQuiet === true,
    area: incident.area,
    company: incident.companyId ? { id: incident.companyId, name: names.get(incident.companyId) ?? "Deleted company" } : null,
    provider: incident.provider ?? null,
    severity: incident.severity,
    state: incident.state,
    stateWords: incident.closedQuiet ? QUIET_WORDS : stateWords(incident.state),
    phase,
    phaseWords: incident.closedQuiet ? QUIET_WORDS : PHASE_WORDS[phase],
    reopens: incident.reopens ?? 0,
    release: incident.release ?? null,
    nextActor: nextActor(incident.state),
    title: incident.title,
    impact: incident.impact,
    nextAction: incident.nextAction,
    occurrences: incident.occurrences,
    recoveryAttempts: incident.recoveryAttempts,
    firstSeenAt: incident.firstSeenAt,
    lastSeenAt: incident.lastSeenAt,
    lastCheckedAt: incident.lastCheckedAt,
    assignedTo: incident.assignedTo ?? null,
    parentId: incident.parentId ?? null,
    resolvedAt: incident.resolvedAt || null,
    resolution: incident.resolution ?? null,
  };
}

const bySeverityThenRecent = (a: Doc<"incidents">, b: Doc<"incidents">) => severityRank(a.severity) - severityRank(b.severity) || b.lastSeenAt - a.lastSeenAt;

/** The Overview: what is broken, who is affected, what is blocked, whether recovery is running, who acts next. */
export const overview = staffQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const open = await ctx.db
      .query("incidents")
      .withIndex("by_resolved_seen", (q) => q.eq("resolvedAt", 0))
      .order("desc")
      .take(500);
    const recent = await ctx.db
      .query("incidents")
      .withIndex("by_resolved_seen", (q) => q.gt("resolvedAt", now - DAY))
      .take(200);
    const names = await companyNames(ctx, [...open, ...recent].flatMap((row) => (row.companyId ? [row.companyId] : [])));

    const byArea = Object.fromEntries(AREAS.map((area) => [area, 0])) as Record<Area, number>;
    const bySeverity = Object.fromEntries(SEVERITIES.map((severity) => [severity, 0])) as Record<Severity, number>;
    const byState: Partial<Record<State, number>> = {};
    const affected = new Map<string, { id: Id<"companies">; name: string; open: number; worst: Severity }>();
    for (const incident of open) {
      byArea[incident.area] += 1;
      bySeverity[incident.severity] += 1;
      byState[incident.state] = (byState[incident.state] ?? 0) + 1;
      if (incident.companyId) {
        const entry = affected.get(incident.companyId) ?? { id: incident.companyId, name: names.get(incident.companyId) ?? "Deleted company", open: 0, worst: "low" as Severity };
        entry.open += 1;
        if (severityRank(incident.severity) < severityRank(entry.worst)) entry.worst = incident.severity;
        affected.set(incident.companyId, entry);
      }
    }
    const checks = await Promise.all(
      DETECTORS.map(async (detector) => {
        const found = await ctx.db
          .query("monitorChecks")
          .withIndex("by_check", (q) => q.eq("check", detector.check))
          .first();
        return { check: detector.check, everyMinutes: detector.everyMinutes, lastStartedAt: found?.lastStartedAt ?? null, lastFinishedAt: found?.lastFinishedAt ?? null, found: found?.found ?? null, freshness: freshness(found, detector.everyMinutes, now) };
      }),
    );
    const sorted = [...open].sort(bySeverityThenRecent);
    const oldestWaiting = await ctx.db
      .query("staffAlerts")
      .withIndex("by_sent_at", (q) => q.eq("sentAt", 0))
      .first();
    const delivery = await ctx.db.query("alertDelivery").first();
    // Read from the staff list and settings as they are now, so a gap shows before an alert is ever raised.
    const settings = await alertSettings(ctx);
    const recipients = alertRecipients(await ctx.db.query("staff").take(200), settings).length;
    const undelivered = oldestWaiting !== null && (delivery?.failingSince !== undefined || now - oldestWaiting.at > ALERT_UNDELIVERED_MS);
    return {
      now,
      // Whether alerts are reaching staff. An alert nobody received is never shown as sent.
      alerts: {
        delivering: !undelivered,
        waitingSince: oldestWaiting?.at ?? null,
        failingSince: delivery?.failingSince ?? null,
        lastDeliveredAt: delivery?.lastDeliveredAt ?? null,
        /** How many active staff an alert would go to now. */
        recipients,
        /** Why the next alert would reach nobody, or be left out, though none is waiting yet. */
        gap: recipients === 0 ? ALERT_PROBLEM_WORDS.no_recipients : settings.minSeverity === "critical" ? "Only critical incidents alert. Someone stopped in setup, or a plan that gave no access, is a high incident: it shows here and nobody is emailed." : null,
        problem: undelivered ? (ALERT_PROBLEM_WORDS[delivery?.problem as AlertProblem] ?? "The alert sender has not run, or has not finished, since these alerts were raised.") : null,
      },
      // Deployment settings staff should see here rather than find out from an invoice (docs/billing/03-messaging-billing.md).
      readiness: { environment: environment(), messagingCharges: messagingCharges(), rateCard: rateCardReadiness(), billing: billingReadiness() },
      // Truncated at 500 open incidents: the counts say so rather than pretend.
      complete: open.length < 500,
      openCount: open.length,
      byArea,
      bySeverity,
      byState,
      platform: sorted.filter((row) => !row.companyId).map((row) => incidentRow(row, names)),
      needsStaff: sorted.filter((row) => row.state === "needs_staff").slice(0, 20).map((row) => incidentRow(row, names)),
      waitingOwner: sorted.filter((row) => row.state === "waiting_owner").slice(0, 20).map((row) => incidentRow(row, names)),
      recovering: sorted.filter((row) => row.state === "recovering" || row.state === "investigating").slice(0, 20).map((row) => incidentRow(row, names)),
      affectedCompanies: [...affected.values()].sort((a, b) => severityRank(a.worst) - severityRank(b.worst) || b.open - a.open).slice(0, 50),
      recentlyResolved: recent.sort((a, b) => b.resolvedAt - a.resolvedAt).slice(0, 20).map((row) => incidentRow(row, names)),
      checks,
      monitoringHealthy: checks.every((check) => check.freshness === "ok"),
    };
  },
});

/** Needs attention, Agent work, Communications, Connections, Billing: the open incidents of one area, or all. */
export const list = staffQuery({
  args: { area: v.optional(areaValidator), state: v.optional(stateValidator), companyId: v.optional(v.id("companies")), resolved: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    let rows: Doc<"incidents">[];
    if (args.companyId) {
      const companyId = args.companyId;
      rows = args.resolved
        ? await ctx.db.query("incidents").withIndex("by_company_resolved", (q) => q.eq("companyId", companyId).gt("resolvedAt", 0)).order("desc").take(200)
        : await ctx.db.query("incidents").withIndex("by_company_resolved", (q) => q.eq("companyId", companyId).eq("resolvedAt", 0)).order("desc").take(200);
    } else {
      rows = args.resolved
        ? await ctx.db.query("incidents").withIndex("by_resolved_seen", (q) => q.gt("resolvedAt", now - 30 * DAY)).order("desc").take(300)
        : await ctx.db.query("incidents").withIndex("by_resolved_seen", (q) => q.eq("resolvedAt", 0)).order("desc").take(500);
    }
    if (args.area) rows = rows.filter((row) => row.area === args.area);
    if (args.state) rows = rows.filter((row) => row.state === args.state);
    const names = await companyNames(ctx, rows.flatMap((row) => (row.companyId ? [row.companyId] : [])));
    return (args.resolved ? rows.sort((a, b) => b.resolvedAt - a.resolvedAt) : rows.sort(bySeverityThenRecent)).map((row) => incidentRow(row, names));
  },
});

/** One incident in the side panel: what it is, its records, its history, and the shared incident or its companies. */
export const incident = staffQuery({
  args: { id: v.id("incidents") },
  handler: async (ctx, args) => {
    const found = await ctx.db.get(args.id);
    if (!found) notFound();
    const updates = await ctx.db
      .query("incidentUpdates")
      .withIndex("by_incident_at", (q) => q.eq("incidentId", found._id))
      .order("desc")
      .take(100);
    const children = found.kind === "provider_outage" ? await ctx.db.query("incidents").withIndex("by_parent", (q) => q.eq("parentId", found._id)).take(100) : [];
    const parent = found.parentId ? await ctx.db.get(found.parentId) : null;
    const names = await companyNames(ctx, [found, ...children, ...(parent ? [parent] : [])].flatMap((row) => (row.companyId ? [row.companyId] : [])));
    const staffIds = new Set<Id<"staff">>();
    if (found.assignedTo) staffIds.add(found.assignedTo);
    for (const update of updates) if (update.by !== "system") staffIds.add(update.by);
    if (found.resolvedBy && found.resolvedBy !== "system") staffIds.add(found.resolvedBy);
    const staffNames = new Map<string, string>();
    for (const id of staffIds) staffNames.set(id, (await ctx.db.get(id))?.name ?? "Former staff");
    return {
      ...incidentRow(found, names),
      check: found.check,
      key: found.key,
      diagnostics: found.diagnostics ?? null,
      related: found.related,
      evidence: found.evidence ?? null,
      resolvedBy: found.resolvedBy ? (found.resolvedBy === "system" ? "Selestial (automatic check)" : staffNames.get(found.resolvedBy) ?? "Former staff") : null,
      assignedName: found.assignedTo ? staffNames.get(found.assignedTo) ?? "Former staff" : null,
      closeByHand: CLOSE_BY_HAND.has(found.kind),
      // Who has been told during this open period (convex/lib/operations/notify.ts).
      told: [
        found.notified?.action ? "owner asked to act" : null,
        found.notified?.interruption ? "owner told of the interruption" : null,
        found.notified?.escalated ? "owner told staff took over" : null,
        found.notified?.emailed ? "owner emailed" : null,
        found.notified?.staff ? "staff alerted" : null,
        found.notified?.support ? "company contacted support" : null,
      ].filter((item): item is string => item !== null),
      updates: updates.map((update) => ({ id: update._id, kind: update.kind, words: update.words, at: update.at, by: update.by === "system" ? "Selestial" : staffNames.get(update.by) ?? "Former staff" })),
      parent: parent ? incidentRow(parent, names) : null,
      children: children.sort(bySeverityThenRecent).map((child) => incidentRow(child, names)),
      // How many companies it reaches: its own, or every company grouped under a shared failure.
      affectedCompanies: found.kind === "provider_outage" ? new Set(children.flatMap((child) => (child.companyId ? [child.companyId] : []))).size : found.companyId ? 1 : null,
    };
  },
});

// ── What staff do ────────────────────────────────────────────────────────────────────────────────

async function openIncident(ctx: { db: { get: (id: Id<"incidents">) => Promise<Doc<"incidents"> | null> } }, id: Id<"incidents">) {
  const found = await ctx.db.get(id);
  if (!found) notFound();
  if (found.resolvedAt !== 0) throw userError("This incident is already resolved.");
  return found;
}

/** Takes an incident, hands it to another staff member, or lets it go. */
export const assign = staffMutation({
  args: { id: v.id("incidents"), staffId: v.union(v.id("staff"), v.null()) },
  handler: async (ctx, args) => {
    const found = await openIncident(ctx, args.id);
    let words = "Unassigned.";
    if (args.staffId) {
      const person = await ctx.db.get(args.staffId);
      if (!person || person.status !== "active") notFound();
      words = person._id === ctx.staff._id ? `${person.name} took it.` : `Assigned to ${person.name} by ${ctx.staff.name}.`;
    }
    await ctx.db.patch(found._id, { assignedTo: args.staffId ?? undefined, updatedAt: Date.now() });
    await ctx.db.insert("incidentUpdates", { incidentId: found._id, kind: "assigned", words, by: ctx.staff._id, at: Date.now() });
    return null;
  },
});

/** A note on what a staff member found or did. Never a secret or a customer's message. */
export const addNote = staffMutation({
  args: { id: v.id("incidents"), words: v.string() },
  handler: async (ctx, args) => {
    const found = await ctx.db.get(args.id);
    if (!found) notFound();
    await ctx.db.insert("incidentUpdates", { incidentId: found._id, kind: "note", words: text(args.words, "The note", 1000), by: ctx.staff._id, at: Date.now() });
    return null;
  },
});

/** Looks at the incident's records again now, after a fix, instead of waiting for the next check. */
export const recheck = staffMutation({
  args: { id: v.id("incidents") },
  handler: async (ctx, args) => {
    const found = await openIncident(ctx, args.id);
    const now = Date.now();
    if (found.kind === "provider_outage") {
      await ctx.scheduler.runAfter(0, internal.operations.runCheck, { check: found.check });
      return { resolved: false, words: "The check is running again now." };
    }
    const result = await verifyIncident(ctx, detectorFor(found.check), found, now);
    return result === "resolved" ? { resolved: true, words: detectorFor(found.check).evidence === "reports" ? "Checked again: nobody has reported it in the last 30 minutes, so it is closed. That isn't proof it was fixed." : "Checked again: the condition is gone, so it is resolved." } : { resolved: false, words: "Checked again: it is still happening." };
  },
});

/**
 * Resolves an incident by hand. Only for kinds whose record ends in a final state (a failed job stays
 * failed), with the reason it is handled; and only once its records no longer show anything worse. Every
 * other incident resolves when its check finds the condition gone, so clicking Retry never closes one.
 */
export const resolve = staffMutation({
  args: { id: v.id("incidents"), reason: v.string() },
  handler: async (ctx, args) => {
    const found = await openIncident(ctx, args.id);
    const reason = text(args.reason, "The reason", 1000);
    if (reason.length < 10) throw userError("Say what was done, so the next person can tell why it was closed.");
    const now = Date.now();
    if (found.kind === "provider_outage") {
      const child = await ctx.db.query("incidents").withIndex("by_parent", (q) => q.eq("parentId", found._id).eq("resolvedAt", 0)).first();
      if (child) throw userError("Companies under it still have open incidents. It resolves by itself once theirs do.");
    }
    const present = found.kind === "provider_outage" ? [] : await reevaluate(ctx, detectorFor(found.check), found, now);
    if (present.length > 0 && !CLOSE_BY_HAND.has(found.kind)) {
      throw userError("It is still happening: its check found the condition again just now. It resolves by itself once the condition is gone.");
    }
    await resolveIncident(ctx, found, { by: ctx.staff._id, resolution: `Resolved by ${ctx.staff.name}.`, evidence: reason }, now);
    return null;
  },
});


// ── Staff alerts, grouped ────────────────────────────────────────────────────────────────────────

/** What is waiting to go to staff, and to whom: active admins and support staff. */
export const pendingAlerts = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("staffAlerts")
      .withIndex("by_sent_at", (q) => q.eq("sentAt", 0))
      .take(100);
    if (rows.length === 0) return null;
    const lines: AlertLine[] = [];
    for (const row of rows) {
      const incident = await ctx.db.get(row.incidentId);
      if (!incident) continue;
      const company = incident.companyId ? await ctx.db.get(incident.companyId) : null;
      lines.push({ reason: row.reason, title: incident.title, company: company?.name ?? null, severity: incident.severity, reference: incidentReference(incident._id), at: row.at });
    }
    const settings = await alertSettings(ctx);
    const staff = alertRecipients(await ctx.db.query("staff").take(200), settings);
    const origin = process.env.ADMIN_ORIGIN?.trim() || process.env.APP_ORIGIN?.trim() || null;
    return {
      ids: rows.map((row) => row._id),
      batch: { key: `${rows[0]._id}-${rows.length}`, lines, consoleUrl: origin ? `${origin.replace(/\/$/, "")}/staff/operations` : null },
      recipients: staff.map((row) => ({ email: row.email, name: row.name })),
      textTo: settings.textCritical ? staff.map((row) => row._id) : [],
    };
  },
});

export const markAlertsSent = internalMutation({
  args: { ids: v.array(v.id("staffAlerts")) },
  handler: async (ctx, args) => {
    const now = Date.now();
    for (const id of args.ids) {
      const row = await ctx.db.get(id);
      if (row && row.sentAt === 0) await ctx.db.patch(id, { sentAt: now });
    }
    return null;
  },
});

/** Whether alerts reached anyone on the last run, kept so the Operations overview and /health can say so. */
export const recordAlertDelivery = internalMutation({
  args: { reached: v.number(), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await ctx.db.query("alertDelivery").first();
    const next = args.reached > 0 ? { lastAttemptAt: now, lastDeliveredAt: now, failingSince: undefined, problem: undefined } : { lastAttemptAt: now, failingSince: row?.failingSince ?? now, problem: args.problem?.slice(0, 60) };
    if (row) await ctx.db.patch(row._id, next);
    else await ctx.db.insert("alertDelivery", next);
    return null;
  },
});

/**
 * Every five minutes (convex/crons.ts): one grouped message per staff member, through every channel.
 *
 * An alert is marked sent only when at least one person was reached. A refused send (a revoked key), no
 * email service, or no active admin or support staff leaves every alert waiting, and the Operations
 * overview and GET /health say alerts are not being delivered. The same batch goes again on the next run
 * under the same key, so nobody who did receive it receives it twice.
 */
export const sendStaffAlerts = internalAction({
  args: {},
  handler: async (ctx): Promise<{ sent: number }> => {
    const pending = await ctx.runQuery(internal.operations.pendingAlerts, {});
    if (!pending) return { sent: 0 };
    const outcomes = [];
    for (const channel of ALERT_CHANNELS) outcomes.push(await channel.send(pending.batch, pending.recipients));
    // Critical incidents also go by text to staff who confirmed a phone for alerts (convex/staffAlerts.ts). Email
    // stays the record of whether alerts were delivered; the text is a nudge to open Operations.
    const critical = pending.batch.lines.filter((line) => line.reason === "critical");
    if (critical.length && pending.textTo.length) await ctx.runMutation(internal.staffAlerts.textCritical, { key: pending.batch.key, lines: critical.map((line) => ({ title: line.title, reference: line.reference })), to: pending.textTo });
    const outcome = combineOutcomes(outcomes);
    // A backend that is not production sends only to its test addresses; with none, its alerts are dropped
    // (said so in the record) rather than left to grow. Production never takes this path.
    const droppedOnTest = outcome.reached === 0 && !outcome.retry && isNonProduction();
    const delivered = outcome.reached > 0 && !outcome.retry;
    if (delivered || droppedOnTest) await ctx.runMutation(internal.operations.markAlertsSent, { ids: pending.ids });
    await ctx.runMutation(internal.operations.recordAlertDelivery, droppedOnTest ? { reached: 0, problem: "not_production" } : { reached: outcome.reached, problem: outcome.problem ?? undefined });
    return { sent: delivered ? pending.batch.lines.length : 0 };
  },
});

// ── Whether monitoring itself is alive ───────────────────────────────────────────────────────────

/** An alert that has waited this long has not reached anyone: the sender runs every five minutes. */
const ALERT_UNDELIVERED_MS = 20 * MINUTE;
/** A check is late when it has not finished for three of its intervals plus this. */
const CHECK_SLACK_MS = 10 * MINUTE;
/** How long a check added by a deployment has to finish for the first time, from when the tick first asked for it. */
const FIRST_RUN_MS = 10 * MINUTE;

/**
 * What GET /health answers from (convex/http.ts, docs/operations/06-heartbeat.md). Reason codes only: no
 * company, no id, no count. One indexed read per check and one for the oldest waiting alert, so an outside
 * monitor can ask every minute.
 *
 *  - checks_not_run: nothing has ever finished here, or a new check still hasn't ten minutes after it was first started;
 *  - checks_stale: the operations tick has stopped starting or finishing its checks;
 *  - alerts_undelivered: an alert has waited over twenty minutes, so staff are not being told.
 */
export const health = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ ok: boolean; reasons: string[] }> => selfCheck(ctx, Date.now()),
});

/** A problem is on the public page only once it has lasted: most clear by themselves in a few minutes. */
const PUBLIC_AFTER = 10 * MINUTE;

/** The part of Selestial an open platform incident affects, as the public status page names it. Anything else stays with staff. */
function publicPart(incident: Doc<"incidents">): "website" | "texting" | "email" | "agents" | null {
  if (incident.kind === "website_down") return "website";
  if (incident.kind === "telnyx_key_refused" || incident.kind === "telnyx_unreachable") return "texting";
  if (incident.kind !== "provider_paused") return null;
  return incident.provider === "telnyx" ? "texting" : incident.provider === "resend" ? "email" : incident.provider === "agent_model" ? "agents" : null;
}

/** GET /status: each part of Selestial and whether it is in trouble, from the same incidents staff work on. */
export const publicStatus = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ parts: Record<string, { state: "ok" | "trouble"; since: number | null }> }> => {
    const now = Date.now();
    const parts: Record<string, { state: "ok" | "trouble"; since: number | null }> = Object.fromEntries(["website", "work", "agents", "texting", "email"].map((id) => [id, { state: "ok" as const, since: null }]));
    const open = await ctx.db
      .query("incidents")
      .withIndex("by_company_resolved", (q) => q.eq("companyId", undefined).eq("resolvedAt", 0))
      .take(200);
    for (const incident of open) {
      const part = publicPart(incident);
      if (!part || now - incident.firstSeenAt < PUBLIC_AFTER) continue;
      parts[part] = { state: "trouble", since: Math.min(parts[part].since ?? Infinity, incident.firstSeenAt) };
    }
    // The checks themselves have stopped: scheduled work, which they are part of, isn't running on time.
    if ((await selfCheck(ctx, now)).reasons.some((reason) => reason.startsWith("checks_"))) parts.work = { state: "trouble", since: null };
    return { parts };
  },
});

/**
 * The self-check behind GET /health, also shown on Staff › Operations (section 28's deployment health).
 *
 * A check a deployment just added is not a failure while it waits for its first run. Before the tick has met it, it has
 * no row: if the tick has stopped, the checks that did run go stale and say so. After that its time runs from the row's
 * creation, never from lastStartedAt, which every tick moves: a new check that always throws would look new for ever.
 */
export async function selfCheck(ctx: QueryCtx, now: number): Promise<{ ok: boolean; reasons: string[] }> {
  const reasons = new Set<string>();
  let finished = 0;
  for (const detector of DETECTORS) {
    const row = await ctx.db
      .query("monitorChecks")
      .withIndex("by_check", (q) => q.eq("check", detector.check))
      .first();
    if (row?.lastFinishedAt) {
      finished += 1;
      if (now - row.lastFinishedAt > 3 * detector.everyMinutes * MINUTE + CHECK_SLACK_MS) reasons.add("checks_stale");
    } else if (row && now - row._creationTime > FIRST_RUN_MS) reasons.add("checks_not_run");
  }
  if (!finished) reasons.add("checks_not_run");
  const waiting = await ctx.db
    .query("staffAlerts")
    .withIndex("by_sent_at", (q) => q.eq("sentAt", 0))
    .first();
  if (waiting && now - waiting.at > ALERT_UNDELIVERED_MS) reasons.add("alerts_undelivered");
  return { ok: reasons.size === 0, reasons: [...reasons].sort() };
}

// ── What the company sees ────────────────────────────────────────────────────────────────────────

const RECOVERED_SHOWN_FOR = 3 * DAY;

/**
 * The company's own problems, in its words: what is wrong now, and what was fixed in the last three
 * days. Owners and Managers, who can act on them. No provider codes, record ids or diagnostics.
 */
export const issues = managerQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const open = await ctx.db
      .query("incidents")
      .withIndex("by_company_resolved", (q) => q.eq("companyId", ctx.companyId).eq("resolvedAt", 0))
      .order("desc")
      .take(50);
    const recent = await ctx.db
      .query("incidents")
      .withIndex("by_company_resolved", (q) => q.eq("companyId", ctx.companyId).gt("resolvedAt", now - RECOVERED_SHOWN_FOR))
      .order("desc")
      .take(20);
    const shape = async (incident: Doc<"incidents">) => {
      const card = ownerCard(incident);
      if (!card) return null;
      const updates = await ctx.db
        .query("incidentUpdates")
        .withIndex("by_incident_at", (q) => q.eq("incidentId", incident._id))
        .order("desc")
        .take(20);
      return {
        id: incident._id,
        reference: incidentReference(incident._id),
        ...card,
        since: incident.firstSeenAt,
        checkedAt: incident.lastCheckedAt,
        resolvedAt: incident.resolvedAt || null,
        supportAsked: Boolean(incident.notified?.support),
        updates: updates.flatMap((update) => {
          const words = ownerUpdate(update);
          return words ? [{ at: update.at, words }] : [];
        }).slice(0, 8),
      };
    };
    const openCards = (await Promise.all(open.map(shape))).filter((row) => row !== null);
    const fixed = (await Promise.all(recent.map(shape))).filter((row) => row !== null);
    // What needs the company first, then what Selestial is handling.
    openCards.sort((a, b) => (a.tone === b.tone ? b.since - a.since : a.tone === "action" ? -1 : 1));
    return { open: openCards, fixed };
  },
});

/**
 * "Contact support" on a card: tells Selestial staff, notes it on the incident, and hands back what the
 * company's message should say, so nobody has to describe what Selestial already knows. The handoff has
 * the reference, the affected work, the times and what was tried. Never secrets or message content.
 */
export const contactSupport = managerMutation({
  args: { incidentId: v.id("incidents") },
  handler: async (ctx, args) => {
    const incident = await ctx.db.get(args.incidentId);
    if (!incident || incident.companyId !== ctx.companyId) notFound();
    const card = ownerCard(incident);
    if (!card) notFound();
    const now = Date.now();
    const reference = incidentReference(incident._id);
    if (!incident.notified?.support || now - incident.notified.support > DAY) {
      await ctx.db.insert("incidentUpdates", { incidentId: incident._id, kind: "note", words: `${ctx.member.name} at the company asked Selestial support for help.`, by: "system", at: now });
      await queueStaffAlert(ctx, incident._id, "owner_asked", now);
      await ctx.db.patch(incident._id, { notified: { ...(incident.notified ?? {}), support: now } });
    }
    const when = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: ctx.company.timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(at));
    const lines = [
      `Reference: ${reference}`,
      `Company: ${ctx.company.name}`,
      `Problem: ${card.title}`,
      `Affected: ${card.affected}`,
      `First noticed: ${when(incident.firstSeenAt)}`,
      `Last checked: ${when(incident.lastCheckedAt)}`,
      `Status: ${incident.resolvedAt ? "Fixed" : stateWords(incident.state)}`,
      `What Selestial has done: ${card.done}`,
    ];
    return { reference, subject: `Help with ${reference}: ${card.title}`, body: `${lines.join("\n")}\n\n(Add anything else you'd like us to know here.)` };
  },
});

// ── Unconfirmed messages: check with the provider, or leave it ───────────────────────────────────────

const PURPOSE: Record<string, string> = { offer: "Job offer", backup_offer: "Job offer", assignment_confirmed: "Job confirmation", reminder: "Visit reminder", before_photos: "Photo reminder", after_photos: "Photo reminder", checklist_link: "Checklist", check_in_nudge: "Check-in reminder", reconfirm: "Visit reconfirmation", departure_check: "On-the-way question", offer_withdrawn: "Offer withdrawn", assignment_ended: "Assignment ended" };

function masked(to: string | undefined, channel: string) {
  if (!to) return "";
  if (channel === "email") {
    const [name, domain] = to.split("@");
    return `${name.slice(0, 1)}…@${domain ?? ""}`;
  }
  return `…${to.slice(-4)}`;
}

/**
 * The messages behind "we're checking whether a message was sent": what each was, to whom (masked),
 * and whether it can still be checked with the provider. Never the message's words.
 */
export const uncertainMessages = managerQuery({
  args: { incidentId: v.id("incidents") },
  handler: async (ctx, args) => {
    const incident = await ctx.db.get(args.incidentId);
    if (!incident || incident.companyId !== ctx.companyId || incident.kind !== "message_unconfirmed") notFound();
    const now = Date.now();
    const out = [];
    for (const related of incident.related) {
      if (related.table !== "messages") continue;
      const id = ctx.db.normalizeId("messages", related.id);
      const message = id ? await ctx.db.get(id) : null;
      if (!message || message.companyId !== ctx.companyId || message.status !== "unconfirmed" || message.reviewedAt !== undefined) continue;
      const channel = message.channel ?? "sms";
      out.push({
        id: message._id,
        what: PURPOSE[message.purpose] ?? (channel === "email" ? "Email" : "Text"),
        channel,
        to: masked(message.to, channel),
        attemptedAt: message.attemptedAt ?? message.queuedAt,
        checking: message.reconcile !== undefined,
        canCheck: reconcilable(message, now),
        visit: message.jobId ?? null,
      });
    }
    return out;
  },
});

async function unconfirmedOf(ctx: { db: MutationCtx["db"]; companyId: Id<"companies"> }, messageId: Id<"messages">) {
  const message = await ctx.db.get(messageId);
  if (!message || message.companyId !== ctx.companyId) notFound();
  return message;
}

/**
 * Check with the texting provider whether an unconfirmed text went, and send it only if it never did
 * (convex/lib/operations/reconcile.ts). It reaches a person, so a support session needs communications.send.
 */
export const checkMessage = managerMutation({
  args: { messageId: v.id("messages") },
  support: { capability: "communications.send", summary: "checked with the texting provider whether a message went" },
  handler: async (ctx, args) => checkUnconfirmed(ctx, await unconfirmedOf(ctx, args.messageId)),
});

/**
 * The check behind "Check with the provider": shared with Help & Support's fixes (convex/lib/support/fixes.ts),
 * so a fix settles an unconfirmed text exactly as the issue card does, and never sends it twice.
 */
export async function checkUnconfirmed(ctx: MutationCtx & { companyId: Id<"companies">; member: Doc<"members">; support: { staff: Doc<"staff">; session: Doc<"supportSessions"> } | null }, message: Doc<"messages">): Promise<boolean> {
  if (message.status !== "unconfirmed" && !message.reconcile) throw userError("This message isn't waiting on a check any more.");
  // A Quo or HighLevel text is settled from the provider's own record (convex/quoSend.ts, convex/highlevelSend.ts); it is never queued to send again.
  if (message.provider === "quo" || message.provider === "highlevel") {
    await ctx.scheduler.runAfter(0, message.provider === "quo" ? internal.quoSend.reconcile : internal.highlevelSend.reconcile, { messageId: message._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "message.reconcile_requested", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "messages", id: message._id } });
    return true;
  }
  if (!message.reconcile && !reconcilable(message, Date.now())) throw userError("It's too late to check this one with the provider: its 24-hour window has passed.");
  const started = await startReconcile(ctx, message, ctx.support ? { kind: "support", staffId: ctx.support.staff._id, sessionId: ctx.support.session._id } : { kind: "member", memberId: ctx.member._id });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "message.reconcile_requested", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "messages", id: message._id } });
  return started;
}

/** Leave an unconfirmed message as it is: nothing is sent, and it is no longer tracked. */
export const leaveMessage = managerMutation({
  args: { messageId: v.id("messages") },
  support: { capability: "records.edit", summary: "marked an unconfirmed message as handled" },
  handler: async (ctx, args) => {
    const message = await unconfirmedOf(ctx, args.messageId);
    if (message.status !== "unconfirmed" || message.reconcile) return null;
    await ctx.db.patch(message._id, { reviewedAt: Date.now(), reviewedBy: ctx.support ? `staff:${ctx.support.staff._id}` : `member:${ctx.member._id}` });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "message.left_unconfirmed", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "messages", id: message._id } });
    return null;
  },
});
