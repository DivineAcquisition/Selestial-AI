/**
 * Support metrics (docs/support/00-architecture.md, Phase 4): reply and resolution times by priority and area,
 * the reopen rate, the assistant's use and cost, and the most common problems. For staff who work support
 * requests only; measurements without targets, and nothing about who or which company.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { company, person, refusal, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { durations, percentile, requestMetrics } from "./lib/support/metrics";

const NOW = Date.parse("2026-12-03T15:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
let keys = 0;

async function staffAs(t: T, subject: string, role: "admin" | "support" | "reviewer") {
  await t.run((ctx) => ctx.db.insert("staff", { userId: subject, email: `${subject}@selestial.test`, name: subject, role, status: "active", addedAt: Date.now(), addedBy: "console" }));
  return t.withIdentity(person(subject, { email: `${subject}@selestial.test`, name: subject }));
}

async function request(t: T, as: Awaited<ReturnType<typeof company>>["as"], companyId: Id<"companies">, patch: Partial<Doc<"supportRequests">>) {
  const made = await as.mutation(api.supportRequests.create, {
    companyId,
    subject: "Something about the account",
    description: "SECRET WORDS from the customer.",
    area: "other",
    kind: "problem",
    blocking: false,
    context: { page: "/app", browser: "Chrome", viewport: "1440×900", timezone: "America/Chicago" },
    references: [],
    attachmentIds: [],
    clientKey: `metrics-key-${(keys += 1)}`,
  });
  await t.run((ctx) => ctx.db.patch(made.requestId, { createdAt: NOW - 2 * HOUR, ...patch }));
  return made.requestId;
}

describe("Support metrics", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  test("medians and the 90th percentile by nearest rank", () => {
    expect(percentile([], 0.5)).toBeNull();
    expect(percentile([5], 0.9)).toBe(5);
    expect(durations([40, 10, 30, 20]).median).toBe(20);
    expect(durations([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).p90).toBe(9);
    // Assistant conversations count from when they reached the team.
    const base = { stage: "team", priority: "normal", area: "imports", reopenedCount: 0, state: "investigating" } as const;
    const metrics = requestMetrics(
      [
        { ...base, createdAt: 0, escalation: { at: 60 * MINUTE }, firstStaffReplyAt: 70 * MINUTE } as unknown as Doc<"supportRequests">,
        { ...base, createdAt: 0, state: "resolved", resolvedAt: 3 * HOUR, firstStaffReplyAt: 30 * MINUTE, reopenedCount: 1 } as unknown as Doc<"supportRequests">,
      ],
      4 * HOUR,
    );
    expect(metrics.overall.reply).toEqual({ count: 2, median: 10 * MINUTE, p90: 30 * MINUTE });
    expect(metrics.reopen).toEqual({ resolved: 1, reopened: 1, rate: 1 });
  });

  test("support staff see times, reopen rate, the assistant and top problems; nobody else does, and nothing names a company", async () => {
    const t = start();
    const a = await company(t, "owner-metrics-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(a.companyId, { plan: "operate" }));
    await request(t, a.as, a.companyId, { priority: "urgent", area: "dispatch", firstStaffReplyAt: NOW - 2 * HOUR + 20 * MINUTE, state: "resolved", resolvedAt: NOW - HOUR });
    await request(t, a.as, a.companyId, { priority: "normal", area: "dispatch", firstStaffReplyAt: NOW - 2 * HOUR + 40 * MINUTE, reopenedCount: 1, resolvedAt: undefined, state: "investigating" });
    await request(t, a.as, a.companyId, { priority: "normal", area: "email_connection" });
    // Older than the period: not counted.
    await request(t, a.as, a.companyId, { createdAt: NOW - 40 * 24 * HOUR, area: "billing_plan" });
    await t.run(async (ctx) => {
      await ctx.db.insert("supportAssistantStats", { companyId: a.companyId, day: "2026-12-02", conversations: 10, questions: 14, answers: 13, failed: 1, limited: 0, helpful: 6, unhelpful: 2, escalations: 2, micros: 120_000, backups: 1 });
      await ctx.db.insert("supportAssistantSpend", { month: "2026-12", micros: 120_000, runs: 13 });
      await ctx.db.insert("incidents", { key: "mailbox_reconnect:a", check: "mailboxes", kind: "mailbox_reconnect", area: "connections", companyId: a.companyId, provider: "gmail", severity: "high", state: "waiting_owner", title: "Inbox needs reconnecting", impact: "x", nextAction: "x", related: [], occurrences: 1, recoveryAttempts: 0, firstSeenAt: NOW - HOUR, lastSeenAt: NOW - HOUR, lastCheckedAt: NOW, resolvedAt: 0, updatedAt: NOW });
    });

    const support = await staffAs(t, "metrics-support", "support");
    const result = await support.query(api.supportMetrics.overview, { days: 30 });
    expect(result.requests.overall).toMatchObject({ requests: 3, open: 2, awaitingReply: 1 });
    expect(result.requests.overall.reply).toEqual({ count: 2, median: 20 * MINUTE, p90: 40 * MINUTE });
    expect(result.requests.byPriority.map((row) => [row.key, row.requests])).toEqual([["urgent", 1], ["normal", 2]]);
    expect(result.requests.byArea[0]).toMatchObject({ key: "dispatch", requests: 2, group: "agent" });
    expect(result.requests.reopen).toEqual({ resolved: 2, reopened: 1, rate: 0.5 });
    expect(result.assistant).toMatchObject({ questions: 14, helpfulRate: 0.75, sentToTeamRate: 0.2, backups: 1, costMicros: 120_000 });
    expect(result.assistant.spend[0]).toEqual({ month: "2026-12", micros: 120_000, runs: 13 });
    expect(result.problems.byAgent[0]).toMatchObject({ key: "dispatch", label: "Dispatch (visits and cleaners)", count: 2 });
    expect(result.problems.byIntegration[0]).toMatchObject({ key: "email_connection", count: 1, open: 1 });
    expect(result.problems.incidentsByKind[0]).toMatchObject({ label: "Inbox needs reconnecting", open: 1 });
    expect(result.problems.incidentsByProvider[0]).toMatchObject({ key: "gmail" });
    // Measurements only: no company, no customer's words, no target.
    const text = JSON.stringify(result);
    for (const absent of ["Alpha", "SECRET", "target", "breach", "sla"]) expect(text.toLowerCase()).not.toContain(absent.toLowerCase());

    const reviewer = await staffAs(t, "metrics-reviewer", "reviewer");
    expect(await refusal(reviewer.query(api.supportMetrics.overview, { days: 30 }))).toBe("Not found.");
    expect(await refusal(a.as.query(api.supportMetrics.overview, { days: 30 }))).toBeTruthy();
  });
});
