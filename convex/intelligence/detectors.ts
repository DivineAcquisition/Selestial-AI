/**
 * Shared situation detectors. Each one reads records an agent's lane already keeps, groups what it finds into one
 * situation per company and kind, and resolves it when the records no longer show it. None of them sends, books or
 * changes anything: the lane's own agent acts on its own records at the Owner's levels, and the situation says so.
 *
 * Every detector declares, as data a person can read (DETECTOR_SPECS):
 *   requires     the records it reads;            freshness    how old a reading may be before it is stale;
 *   trigger      what makes it a finding;         severity     how bad, from the records;
 *   agents       who it concerns;                 permission   the action that would act on it, read for the response;
 *   resolves     when it clears;                  cooldownMs   how long a dismissal keeps it quiet.
 *
 * Existing lane detectors are reused, not repeated: a stopped booking pattern and repeated complaints are Retention's
 * own signals (retentionSignals), read here so they appear once, beside the rest. A detector that could not read a
 * record it needs says so (`partial`) instead of counting a guess, and never opens a situation from missing data alone.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { authorityFor } from "../lib/authority";
import { neverWent } from "../lib/messaging/reached";
import type { Agent } from "../lib/statuses";
import type { Severity, SituationKind } from "./schema";

export const DETECTORS_VERSION = "detectors-2026-12-10";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const READ = 200;

type DetectorKind = Exclude<SituationKind, "capacity_shortfall">;

export type Item = { label: string; fact: string; source: { table: string; id: string }; asOf: number; severity: Severity };
export type Scan = { state: "found" | "clear"; items: Item[]; missing: string[] } | { state: "missing_data"; missing: string[] };

export type DetectorSpec = {
  kind: DetectorKind;
  observedBy: Agent;
  agents: Agent[];
  requires: string[];
  freshnessMs: number;
  trigger: string;
  severity: string;
  permission: string;
  resolves: string;
  cooldownMs: number;
  href: string;
  /** Plural title from the count. */
  title: (count: number) => string;
  /** One sentence: why it matters. */
  why: string;
};

export const DETECTOR_SPECS: Record<DetectorKind, DetectorSpec> = {
  inquiry_waiting: {
    kind: "inquiry_waiting",
    observedBy: "sales",
    agents: ["sales"],
    requires: ["salesOpportunities (stage, receivedAt, firstResponseAt, deferredUntil)"],
    freshnessMs: 3 * HOUR,
    trigger: "An inquiry in New or Qualifying arrived more than an hour ago and has no first response on record.",
    severity: "Critical after a day without an answer, a warning after four hours, otherwise watch.",
    permission: "sales.reply_and_quote",
    resolves: "Each inquiry has a first response, is deferred, or is won or lost.",
    cooldownMs: DAY,
    href: "/app/agents/sales",
    title: (n) => `${n} ${n === 1 ? "inquiry is" : "inquiries are"} waiting for a first answer`,
    why: "People who ask about a cleaning usually book with whoever answers first.",
  },
  quote_follow_up_due: {
    kind: "quote_follow_up_due",
    observedBy: "sales",
    agents: ["sales"],
    requires: ["salesQuotes (status, sentAt, expiresAt)", "messages (sales_follow_up for the quote's opportunity)"],
    freshnessMs: 6 * HOUR,
    trigger: "A sent quote has had no answer for three days and no follow-up since it was sent.",
    severity: "A warning when it expires within two days, otherwise watch.",
    permission: "sales.follow_up",
    resolves: "Each quote is answered, followed up, expired or withdrawn.",
    cooldownMs: 2 * DAY,
    href: "/app/agents/sales",
    title: (n) => `${n} sent ${n === 1 ? "quote has" : "quotes have"} had no answer or follow-up for three days`,
    why: "A quote nobody follows up on tends to expire unanswered.",
  },
  onboarding_blocks_staffing: {
    kind: "onboarding_blocks_staffing",
    observedBy: "recruiter",
    agents: ["recruiter", "dispatch"],
    requires: ["onboardingHandoffs (open, requirements)", "situations (an open capacity shortfall) or tasks (an open staffing gap)"],
    freshnessMs: 6 * HOUR,
    trigger: "A new hire's onboarding has steps outstanding while the team is short of cleaners.",
    severity: "Critical when the shortfall is critical, otherwise a warning.",
    permission: "recruiter.follow_up",
    resolves: "The onboarding steps are recorded as done, or the staffing need clears.",
    cooldownMs: DAY,
    href: "/app/agents/recruiter",
    title: (n) => `${n} new ${n === 1 ? "hire is" : "hires are"} not ready while the team is short`,
    why: "Each new hire who finishes onboarding is time the short days need.",
  },
  visit_uncovered: {
    kind: "visit_uncovered",
    observedBy: "dispatch",
    agents: ["dispatch"],
    requires: ["jobs (scheduled, in the next 48 hours)", "assignments (accepted, per visit)"],
    freshnessMs: HOUR,
    trigger: "A scheduled visit in the next 48 hours has fewer accepted cleaners than it needs.",
    severity: "Critical within 12 hours, otherwise a warning.",
    permission: "dispatch.request_acceptance",
    resolves: "Each visit has the cleaners it needs, or it is no longer scheduled.",
    cooldownMs: 6 * HOUR,
    href: "/app/agents/dispatch",
    title: (n) => `${n} upcoming ${n === 1 ? "visit has" : "visits have"} no confirmed cleaner yet`,
    why: "A visit without an accepted cleaner is a visit that may not happen.",
  },
  repeat_quality_issues: {
    kind: "repeat_quality_issues",
    observedBy: "quality",
    agents: ["quality", "retention", "customer-care"],
    requires: ["retentionSignals (repeat_complaint, open or in a case)", "qualityCases (per customer, last 60 days)"],
    freshnessMs: 12 * HOUR,
    trigger: "Retention found a repeated complaint, or a customer has two or more Quality cases in 60 days.",
    severity: "A warning.",
    permission: "quality.open_case",
    resolves: "Retention's signal clears or is dismissed, and fewer than two cases remain in the window.",
    cooldownMs: 3 * DAY,
    href: "/app/agents/quality",
    title: (n) => `${n} ${n === 1 ? "customer has" : "customers have"} had repeated quality issues`,
    why: "The same problem twice is when a customer starts to leave.",
  },
  complaint_before_visit: {
    kind: "complaint_before_visit",
    observedBy: "retention",
    agents: ["retention", "customer-care", "dispatch"],
    requires: ["retentionCases (open recovery)", "careRequests (open complaint)", "jobs (scheduled, next 72 hours)"],
    freshnessMs: 3 * HOUR,
    trigger: "A customer with an unresolved complaint has a visit booked in the next three days.",
    severity: "Critical when the visit is within a day, otherwise a warning.",
    permission: "retention.send_case_message",
    resolves: "The complaint is closed, or the visit has passed or is no longer scheduled.",
    cooldownMs: DAY,
    href: "/app/agents/retention",
    title: (n) => `${n} ${n === 1 ? "customer has" : "customers have"} an open complaint and a visit coming up`,
    why: "The next visit is the moment the complaint is either fixed or repeated.",
  },
  booking_pattern_stopped: {
    kind: "booking_pattern_stopped",
    observedBy: "retention",
    agents: ["retention"],
    requires: ["retentionSignals (plan_missing_visit, open or in a case)"],
    freshnessMs: 12 * HOUR,
    trigger: "Retention found a running recurring plan with no visit booked.",
    severity: "A warning when Retention marked it high priority, otherwise watch.",
    permission: "retention.send_case_message",
    resolves: "Retention's signal clears (a visit is booked) or a person dismisses it.",
    cooldownMs: 3 * DAY,
    href: "/app/agents/retention",
    title: (n) => `${n} recurring ${n === 1 ? "customer has" : "customers have"} no visit booked`,
    why: "A recurring plan with nothing booked is often a customer quietly leaving.",
  },
};

// ── Scans ───────────────────────────────────────────────────────────────────────────────────────────────────

type Ctx = QueryCtx | MutationCtx;
const ago = (ms: number) => (ms >= DAY ? `${Math.round(ms / DAY)} ${Math.round(ms / DAY) === 1 ? "day" : "days"}` : `${Math.max(1, Math.round(ms / HOUR))} ${Math.max(1, Math.round(ms / HOUR)) === 1 ? "hour" : "hours"}`);

async function customerName(ctx: Ctx, id: Id<"customers"> | undefined, names: Map<string, string>): Promise<string> {
  if (!id) return "A customer";
  if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.name || "A customer");
  return names.get(id)!;
}

const SCANS: Record<DetectorKind, (ctx: Ctx, company: Doc<"companies">, now: number) => Promise<Scan>> = {
  async inquiry_waiting(ctx, company, now) {
    const items: Item[] = [];
    for (const stage of ["new", "qualifying"] as const) {
      const rows = await ctx.db
        .query("salesOpportunities")
        .withIndex("by_company_stage", (q) => q.eq("companyId", company._id).eq("stage", stage))
        .order("desc")
        .take(READ);
      for (const row of rows) {
        if (row.receivedAt === undefined || row.firstResponseAt !== undefined) continue;
        if (row.deferredUntil !== undefined && row.deferredUntil > now) continue;
        const waited = now - row.receivedAt;
        if (waited < HOUR) continue;
        items.push({ label: row.title, fact: `Arrived ${ago(waited)} ago; no first response is on record.`, source: { table: "salesOpportunities", id: row._id }, asOf: now, severity: waited > DAY ? "critical" : waited > 4 * HOUR ? "warning" : "watch" });
      }
    }
    return { state: items.length ? "found" : "clear", items, missing: [] };
  },

  async quote_follow_up_due(ctx, company, now) {
    const rows = await ctx.db
      .query("salesQuotes")
      .withIndex("by_company_created", (q) => q.eq("companyId", company._id))
      .order("desc")
      .take(READ);
    const items: Item[] = [];
    const missing = new Set<string>();
    const names = new Map<string, string>();
    for (const quote of rows) {
      if (quote.status !== "sent" || quote.sentAt === undefined || now - quote.sentAt < 3 * DAY) continue;
      if (quote.expiresAt !== undefined && quote.expiresAt <= now) continue;
      if (quote.opportunityId) {
        const followed = await ctx.db
          .query("messages")
          .withIndex("by_company_opportunity", (q) => q.eq("companyId", company._id).eq("opportunityId", quote.opportunityId).gt("queuedAt", quote.sentAt!))
          .take(20);
        // One that failed or was never sent followed nobody up.
        if (followed.some((m) => !neverWent(m) && (m.purpose === "sales_follow_up" || m.purpose === "sales_reply" || m.purpose === "conversation_reply"))) continue;
      } else {
        missing.add("Some quotes aren't linked to a Sales conversation, so a follow-up sent outside Selestial can't be seen.");
      }
      const soon = quote.expiresAt !== undefined && quote.expiresAt - now < 2 * DAY;
      items.push({ label: await customerName(ctx, quote.customerId, names), fact: `Sent ${ago(now - quote.sentAt)} ago with no answer or follow-up${soon ? "; it expires within two days" : ""}.`, source: { table: "salesQuotes", id: quote._id }, asOf: now, severity: soon ? "warning" : "watch" });
    }
    return { state: items.length ? "found" : "clear", items, missing: [...missing] };
  },

  async onboarding_blocks_staffing(ctx, company, now) {
    const open = await ctx.db
      .query("onboardingHandoffs")
      .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "open"))
      .take(50);
    const waiting = open.filter((row) => row.requirements.some((r) => r.status === "outstanding"));
    if (!waiting.length) return { state: "clear", items: [], missing: [] };
    const shortfall = await ctx.db
      .query("situations")
      .withIndex("by_company_key_status", (q) => q.eq("companyId", company._id).eq("key", "capacity_shortfall").eq("status", "open"))
      .first();
    let gap = false;
    if (!shortfall) {
      for (const status of ["open", "needs_decision", "waiting"] as const) {
        const tasks = await ctx.db
          .query("tasks")
          .withIndex("by_company_agent_status", (q) => q.eq("companyId", company._id).eq("agent", "recruiter").eq("status", status))
          .take(READ);
        if (tasks.some((t) => t.key?.startsWith("recruiter.staffing_gap:"))) {
          gap = true;
          break;
        }
      }
    }
    if (!shortfall && !gap) return { state: "clear", items: [], missing: [] };
    const items: Item[] = [];
    for (const row of waiting) {
      const applicant = await ctx.db.get(row.applicantId);
      const left = row.requirements.filter((r) => r.status === "outstanding").map((r) => r.label.toLowerCase());
      items.push({ label: applicant?.name ?? "A new hire", fact: `Still outstanding: ${left.slice(0, 4).join(", ")}${left.length > 4 ? ` and ${left.length - 4} more` : ""}.`, source: { table: "onboardingHandoffs", id: row._id }, asOf: now, severity: shortfall?.severity === "critical" ? "critical" : "warning" });
    }
    return { state: "found", items, missing: [] };
  },

  async visit_uncovered(ctx, company, now) {
    const jobs = await ctx.db
      .query("jobs")
      .withIndex("by_company_status_start", (q) => q.eq("companyId", company._id).eq("status", "scheduled").gte("startsAt", now).lt("startsAt", now + 2 * DAY))
      .take(READ);
    const items: Item[] = [];
    const names = new Map<string, string>();
    for (const job of jobs) {
      const rows = await ctx.db
        .query("assignments")
        .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
        .take(20);
      const accepted = rows.filter((a) => a.status === "accepted").length;
      const needed = Math.max(1, job.requiredCrew ?? 1);
      if (accepted >= needed) continue;
      const until = job.startsAt - now;
      items.push({ label: await customerName(ctx, job.customerId, names), fact: `Starts in ${ago(until)}; ${accepted} of ${needed} ${needed === 1 ? "cleaner has" : "cleaners have"} accepted.`, source: { table: "jobs", id: job._id }, asOf: now, severity: until < 12 * HOUR ? "critical" : "warning" });
    }
    return { state: items.length ? "found" : "clear", items, missing: [] };
  },

  async repeat_quality_issues(ctx, company, now) {
    const byCustomer = new Map<string, Item>();
    const names = new Map<string, string>();
    for (const status of ["open", "in_case"] as const) {
      const signals = await ctx.db
        .query("retentionSignals")
        .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", status))
        .take(READ);
      for (const s of signals) {
        if (s.kind !== "repeat_complaint" || !s.customerId) continue;
        byCustomer.set(s.customerId, { label: await customerName(ctx, s.customerId, names), fact: s.what, source: { table: "retentionSignals", id: s._id }, asOf: s.lastSeenAt ?? s.occurredAt, severity: "warning" });
      }
    }
    const cases = await ctx.db
      .query("qualityCases")
      .withIndex("by_company_created", (q) => q.eq("companyId", company._id).gte("createdAt", now - 60 * DAY))
      .order("desc")
      .take(READ);
    const counts = new Map<string, Doc<"qualityCases">[]>();
    for (const c of cases) if (c.customerId && !c.historical) counts.set(c.customerId, [...(counts.get(c.customerId) ?? []), c]);
    for (const [customerId, rows] of counts) {
      if (rows.length < 2 || byCustomer.has(customerId)) continue;
      byCustomer.set(customerId, { label: await customerName(ctx, customerId as Id<"customers">, names), fact: `${rows.length} Quality cases in the last 60 days.`, source: { table: "qualityCases", id: rows[0]!._id }, asOf: now, severity: "warning" });
    }
    const items = [...byCustomer.values()];
    return { state: items.length ? "found" : "clear", items, missing: [] };
  },

  async complaint_before_visit(ctx, company, now) {
    const open = new Map<string, { source: { table: string; id: string }; what: string }>();
    const recovery = await ctx.db
      .query("retentionCases")
      .withIndex("by_company_kind", (q) => q.eq("companyId", company._id).eq("kind", "recovery"))
      .order("desc")
      .take(READ);
    for (const c of recovery) if (c.status !== "closed") open.set(c.customerId, { source: { table: "retentionCases", id: c._id }, what: c.title });
    for (const status of ["new", "in_progress", "waiting_customer", "waiting_team", "waiting_owner"] as const) {
      const requests = await ctx.db
        .query("careRequests")
        .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", status))
        .take(READ);
      for (const r of requests) if (r.category === "complaint" && !open.has(r.customerId)) open.set(r.customerId, { source: { table: "careRequests", id: r._id }, what: r.summary });
    }
    const items: Item[] = [];
    const names = new Map<string, string>();
    for (const [customerId, complaint] of open) {
      const next = await ctx.db
        .query("jobs")
        .withIndex("by_company_customer_start", (q) => q.eq("companyId", company._id).eq("customerId", customerId as Id<"customers">).gte("startsAt", now).lt("startsAt", now + 3 * DAY))
        .take(10);
      const visit = next.find((j) => j.status === "scheduled");
      if (!visit) continue;
      const until = visit.startsAt - now;
      items.push({ label: await customerName(ctx, customerId as Id<"customers">, names), fact: `Open complaint ("${complaint.what.slice(0, 80)}") and a visit in ${ago(until)}.`, source: complaint.source, asOf: now, severity: until < DAY ? "critical" : "warning" });
    }
    return { state: items.length ? "found" : "clear", items, missing: [] };
  },

  async booking_pattern_stopped(ctx, company) {
    const items: Item[] = [];
    const names = new Map<string, string>();
    for (const status of ["open", "in_case"] as const) {
      const signals = await ctx.db
        .query("retentionSignals")
        .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", status))
        .take(READ);
      for (const s of signals) {
        if (s.kind !== "plan_missing_visit") continue;
        items.push({ label: await customerName(ctx, s.customerId, names), fact: s.what, source: { table: "retentionSignals", id: s._id }, asOf: s.lastSeenAt ?? s.occurredAt, severity: s.priority === "high" ? "warning" : "watch" });
      }
    }
    return { state: items.length ? "found" : "clear", items, missing: [] };
  },
};

// ── Persisting ──────────────────────────────────────────────────────────────────────────────────────────────

const SEVERITY_RANK: Record<Severity, number> = { watch: 0, warning: 1, critical: 2 };
const worst = (items: Item[]): Severity => items.reduce<Severity>((w, i) => (SEVERITY_RANK[i.severity] > SEVERITY_RANK[w] ? i.severity : w), "watch");

const AGENT_NAMES: Record<Agent, string> = { sales: "Sales", recruiter: "Recruiter", dispatch: "Dispatch", retention: "Retention", quality: "Quality", "customer-care": "Care", marketing: "Marketing", prospector: "Prospector" };

/** What happens next, from the level the Owner set for the action that would act on it. Nothing here acts. */
async function responseFor(ctx: Ctx, company: Doc<"companies">, spec: DetectorSpec, now: number): Promise<{ response: string; state: "observed" | "awaiting_owner" }> {
  const who = AGENT_NAMES[spec.observedBy];
  const authority = await authorityFor(ctx, company._id, spec.permission, now);
  if (authority.kind === "level" && (authority.level === "execute" || authority.level === "execute_and_report")) return { response: `${who} works these from its own records at the level you set. Nothing new was sent because of this summary.`, state: "observed" };
  if (authority.kind === "level" && authority.level === "propose") return { response: `${who} prepares each for your approval; open ${who} to decide.`, state: "awaiting_owner" };
  return { response: `${who} won't act on these by itself at your current settings, so they wait for a person. Open ${who} to see each one.`, state: "awaiting_owner" };
}

export type Detected = { kind: DetectorKind; outcome: "opened" | "refreshed" | "resolved" | "quiet" | "none" | "skipped"; count: number };

/** Runs every detector for one company and keeps one situation per kind in step with the records. */
export async function detectSituations(ctx: MutationCtx, companyId: Id<"companies">, now = Date.now()): Promise<Detected[]> {
  const company = await ctx.db.get(companyId);
  if (!company || company.deletedAt !== undefined || company.closingAt !== undefined) return [];
  const out: Detected[] = [];
  for (const kind of Object.keys(DETECTOR_SPECS) as DetectorKind[]) {
    const spec = DETECTOR_SPECS[kind];
    const scan = await SCANS[kind](ctx, company, now);
    const key = `detector:${kind}`;
    const open = await ctx.db
      .query("situations")
      .withIndex("by_company_key_status", (q) => q.eq("companyId", companyId).eq("key", key).eq("status", "open"))
      .first();
    // Missing data is never a finding: an open row stays as it was, and goes stale where context reads it.
    if (scan.state === "missing_data") {
      out.push({ kind, outcome: "skipped", count: 0 });
      continue;
    }
    if (scan.state === "clear") {
      if (open) {
        await ctx.db.patch(open._id, { status: "resolved", closedAt: now, closedBy: "condition_cleared", lastSeenAt: now });
        out.push({ kind, outcome: "resolved", count: 0 });
      } else out.push({ kind, outcome: "none", count: 0 });
      continue;
    }
    const items = scan.items;
    const severity = worst(items);
    const findings = {
      count: items.length,
      items: items.slice(0, 10).map(({ label, fact, source, asOf }) => ({ label: label.slice(0, 120), fact: fact.slice(0, 240), source, asOf })),
      dataState: scan.missing.length ? ("partial" as const) : ("confirmed" as const),
      missing: scan.missing,
      href: spec.href,
    };
    const reliability = { level: scan.missing.length ? ("medium" as const) : ("high" as const), reasons: scan.missing.length ? scan.missing : [`Read from ${spec.requires.join("; ")}.`] };
    const { response, state } = await responseFor(ctx, company, spec, now);
    const summary = `${spec.why} ${items.length === 1 ? `${items[0]!.label}: ${items[0]!.fact}` : `The first: ${items[0]!.label}: ${items[0]!.fact}`}`.slice(0, 600);
    if (open) {
      await ctx.db.patch(open._id, { severity, title: spec.title(items.length), summary, response, responseState: state, reliability, findings, lastSeenAt: now, rulesVersion: DETECTORS_VERSION });
      out.push({ kind, outcome: "refreshed", count: items.length });
      continue;
    }
    // A dismissal holds for the cooldown, unless it got worse: more records, or a higher severity.
    const dismissed = await ctx.db
      .query("situations")
      .withIndex("by_company_key_status", (q) => q.eq("companyId", companyId).eq("key", key).eq("status", "dismissed"))
      .order("desc")
      .first();
    if (dismissed && (dismissed.closedAt ?? 0) > now - spec.cooldownMs && items.length <= (dismissed.findings?.count ?? 0) && SEVERITY_RANK[severity] <= SEVERITY_RANK[dismissed.severity]) {
      out.push({ kind, outcome: "quiet", count: items.length });
      continue;
    }
    await ctx.db.insert("situations", {
      companyId,
      kind,
      key,
      status: "open",
      severity,
      observedBy: spec.observedBy,
      concerns: spec.agents,
      title: spec.title(items.length),
      summary,
      response,
      responseState: state,
      reliability,
      findings,
      rulesVersion: DETECTORS_VERSION,
      firstSeenAt: now,
      lastSeenAt: now,
    });
    out.push({ kind, outcome: "opened", count: items.length });
  }
  return out;
}

/** The Owner says a detector's situation needs nothing. It stays quiet for the detector's cooldown unless it gets worse. */
export async function dismissDetected(ctx: MutationCtx, member: Doc<"members">, situation: Doc<"situations">): Promise<void> {
  if (situation.kind === "capacity_shortfall" || situation.status !== "open") return;
  await ctx.db.patch(situation._id, { status: "dismissed", closedAt: Date.now(), closedBy: "owner", response: `Dismissed by ${member.name || "a person"}.` });
}
