/**
 * Support metrics (docs/support/00-architecture.md, Phase 4): how Help & Support is doing, for Selestial's support
 * staff. Plain measurements only: no targets, no "on time" or "breached", and nothing here is ever shown to a
 * company. Selestial makes no response-time promise until one is configured and staffed.
 *
 * Times run from when a request reached the team: when it was sent, or when an assistant conversation was moved
 * to the team. A shared incident update is not a personal first reply, so it doesn't count as one.
 */
import type { Doc } from "../../_generated/dataModel";
import { HANDOFF_REASONS, type HandoffReason } from "./emailPolicy";
import { AREA_INFO, type Area } from "./requestCatalog";

export const METRIC_DAYS = [7, 30, 90] as const;
export type MetricDays = (typeof METRIC_DAYS)[number];

const AGENT_AREAS: readonly Area[] = ["recruiter", "sales", "dispatch", "retention", "quality", "care"];
const INTEGRATION_AREAS: readonly Area[] = ["email_connection", "phone_texting", "calendar", "developer_access"];

export type AreaGroup = "agent" | "integration" | "account";
export function areaGroup(area: Area): AreaGroup {
  if (AGENT_AREAS.includes(area)) return "agent";
  if (INTEGRATION_AREAS.includes(area)) return "integration";
  return "account";
}

/** The value at a fraction of a sorted list (nearest rank). Null for an empty one. */
export function percentile(sorted: number[], fraction: number): number | null {
  if (!sorted.length) return null;
  const rank = Math.max(1, Math.ceil(fraction * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1];
}

export type Durations = { count: number; median: number | null; p90: number | null };
export function durations(values: number[]): Durations {
  const sorted = values.filter((value) => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
  return { count: sorted.length, median: percentile(sorted, 0.5), p90: percentile(sorted, 0.9) };
}

/** When a request reached the team. */
export function teamAt(request: Pick<Doc<"supportRequests">, "createdAt" | "escalation">): number {
  return request.escalation?.at ?? request.createdAt;
}

export type Group = { key: string; label: string; requests: number; open: number; awaitingReply: number; reply: Durations; resolution: Durations };

function group(key: string, label: string, rows: Doc<"supportRequests">[]): Group {
  return {
    key,
    label,
    requests: rows.length,
    open: rows.filter((row) => row.state !== "resolved").length,
    awaitingReply: rows.filter((row) => row.state !== "resolved" && row.firstStaffReplyAt === undefined).length,
    reply: durations(rows.flatMap((row) => (row.firstStaffReplyAt !== undefined ? [row.firstStaffReplyAt - teamAt(row)] : []))),
    resolution: durations(rows.flatMap((row) => (row.state === "resolved" && row.resolvedAt !== undefined ? [row.resolvedAt - teamAt(row)] : []))),
  };
}

const PRIORITY_ORDER = ["urgent", "high", "normal", "low"] as const;
const PRIORITY_LABELS: Record<(typeof PRIORITY_ORDER)[number], string> = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };

export type RequestMetrics = {
  overall: Group;
  byPriority: Group[];
  byArea: (Group & { group: AreaGroup })[];
  reopen: { resolved: number; reopened: number; rate: number | null };
  oldestWaiting: number | null;
};

/** Requests sent to the team in the period. */
export function requestMetrics(rows: Doc<"supportRequests">[], now: number): RequestMetrics {
  const team = rows.filter((row) => row.stage === "team");
  const byPriority = PRIORITY_ORDER.map((priority) => group(priority, PRIORITY_LABELS[priority], team.filter((row) => row.priority === priority))).filter((row) => row.requests > 0);
  const areas = [...new Set(team.map((row) => row.area))];
  const byArea = areas
    .map((area) => ({ ...group(area, AREA_INFO[area].label, team.filter((row) => row.area === area)), group: areaGroup(area) }))
    .sort((a, b) => b.requests - a.requests || a.label.localeCompare(b.label));
  // Requests that were resolved at least once; reopened ones may be open again now.
  const everResolved = team.filter((row) => row.resolvedAt !== undefined || row.reopenedCount > 0);
  const reopened = everResolved.filter((row) => row.reopenedCount > 0).length;
  const waiting = team.filter((row) => row.state !== "resolved" && row.firstStaffReplyAt === undefined).map((row) => now - teamAt(row));
  return {
    overall: group("all", "All requests", team),
    byPriority,
    byArea,
    reopen: { resolved: everResolved.length, reopened, rate: everResolved.length ? reopened / everResolved.length : null },
    oldestWaiting: waiting.length ? Math.max(...waiting) : null,
  };
}

export type AssistantMetrics = {
  conversations: number;
  questions: number;
  answers: number;
  failed: number;
  limited: number;
  helpful: number;
  unhelpful: number;
  helpfulRate: number | null;
  escalations: number;
  sentToTeamRate: number | null;
  backups: number;
  backupRate: number | null;
  costMicros: number;
};

export function assistantMetrics(rows: Doc<"supportAssistantStats">[]): AssistantMetrics {
  const sum = (field: "conversations" | "questions" | "answers" | "failed" | "limited" | "helpful" | "unhelpful" | "escalations" | "micros" | "backups") => rows.reduce((total, row) => total + (row[field] ?? 0), 0);
  const helpful = sum("helpful");
  const unhelpful = sum("unhelpful");
  const conversations = sum("conversations");
  const escalations = sum("escalations");
  const answers = sum("answers");
  const backups = sum("backups");
  return {
    conversations,
    questions: sum("questions"),
    answers,
    failed: sum("failed"),
    limited: sum("limited"),
    helpful,
    unhelpful,
    helpfulRate: helpful + unhelpful ? helpful / (helpful + unhelpful) : null,
    escalations,
    sentToTeamRate: conversations ? escalations / conversations : null,
    backups,
    backupRate: answers ? backups / answers : null,
    costMicros: sum("micros"),
  };
}

export type ProblemRow = { key: string; label: string; count: number; open: number };

/** The most common problems: requests by area within a group, or incidents by what they were. */
export function topRows<T>(rows: T[], keyOf: (row: T) => string, labelOf: (key: string) => string, isOpen: (row: T) => boolean, limit = 8): ProblemRow[] {
  const counts = new Map<string, { count: number; open: number }>();
  for (const row of rows) {
    const key = keyOf(row);
    const entry = counts.get(key) ?? { count: 0, open: 0 };
    entry.count += 1;
    if (isOpen(row)) entry.open += 1;
    counts.set(key, entry);
  }
  return [...counts.entries()]
    .map(([key, entry]) => ({ key, label: labelOf(key), ...entry }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit);
}

export type EmailAgentMetrics = {
  /** Requests the agent could answer by itself: from a proven sender, with the switch on. Drafts are counted apart. */
  eligible: number;
  drafted: number;
  /** From the email arriving to the provider taking the first answer. Of the requests that got one. */
  firstAnswer: Durations;
  answered: number;
  handedOff: number;
  handoffs: ProblemRow[];
  deliveryFailures: number;
  overdue: number;
  /** Confirmed solved by the customer, with no reply, takeover or resolution by staff. Never one that only went quiet. */
  confirmedWithoutStaff: number;
  confirmedRate: number | null;
  open: number;
  resolvedOnce: number;
  reopened: number;
  reopenRate: number | null;
  costMicros: number;
};

/** The email support agent's requests in the period, each with its request as it is now. Rates say what they are out of. */
export function emailAgentMetrics(rows: { row: Doc<"supportEmailCases">; request: Doc<"supportRequests"> }[]): EmailAgentMetrics {
  const auto = rows.filter(({ row }) => row.mode === "auto");
  const answered = auto.filter(({ row }) => row.firstSentAt !== undefined);
  const handed = auto.filter(({ row }) => row.handoffs.length > 0);
  const resolvedOnce = auto.filter(({ request }) => request.state === "resolved" || request.reopenedCount > 0);
  const reopened = resolvedOnce.filter(({ request }) => request.reopenedCount > 0).length;
  const confirmed = answered.filter(({ row, request }) => request.state === "resolved" && request.resolution?.by === "customer" && !row.staffTouched).length;
  return {
    eligible: auto.length,
    drafted: rows.length - auto.length,
    firstAnswer: durations(answered.map(({ row }) => row.firstSentAt! - row.createdAt)),
    answered: answered.length,
    handedOff: handed.length,
    // Each reason once per request, so one request passed back and forth isn't counted as many.
    handoffs: topRows(
      handed.flatMap(({ row, request }) => [...new Set(row.handoffs)].map((reason) => ({ reason, request }))),
      (item) => item.reason,
      (reason) => HANDOFF_REASONS[reason as HandoffReason] ?? reason,
      (item) => item.request.state !== "resolved",
      12,
    ),
    deliveryFailures: auto.filter(({ row }) => row.deliveryFailures > 0).length,
    overdue: auto.filter(({ row, request }) => row.overdueAt !== undefined && request.state !== "resolved" && request.awaitingStaff).length,
    confirmedWithoutStaff: confirmed,
    confirmedRate: auto.length ? confirmed / auto.length : null,
    open: auto.filter(({ request }) => request.state !== "resolved").length,
    resolvedOnce: resolvedOnce.length,
    reopened,
    reopenRate: resolvedOnce.length ? reopened / resolvedOnce.length : null,
    costMicros: rows.reduce((total, { row }) => total + row.costMicros, 0),
  };
}
