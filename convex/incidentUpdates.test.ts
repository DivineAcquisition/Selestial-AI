/**
 * Shared incident updates (docs/support/00-architecture.md, Phase 4): staff write one update and it is posted on
 * every open request linked to the incident, each company seeing only its own request; and when an incident's
 * check confirms it is fixed, each linked request says so with the time and waits on the customer. Only a person
 * resolves a request.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { company, person, refusal, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockNotices } from "./lib/messaging/email";

const HOUR = 60 * 60 * 1000;
let keys = 0;
type As = Awaited<ReturnType<typeof company>>["as"];

async function paid(t: T, companyId: Id<"companies">) {
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" }));
}

async function ask(as: As, companyId: Id<"companies">, subject: string) {
  return as.mutation(api.supportRequests.create, {
    companyId,
    subject,
    description: "Our calendar stopped updating this morning.",
    area: "other",
    kind: "problem",
    blocking: false,
    context: { page: "/app/schedule", browser: "Chrome", viewport: "1440×900", timezone: "America/Chicago" },
    references: [],
    attachmentIds: [],
    clientKey: `incident-key-${(keys += 1)}`,
  });
}

async function desk(t: T) {
  const who = { subject: "desk-inc", email: "desk-inc@selestial.test", name: "Robin Desk" };
  await t.run((ctx) => ctx.db.insert("staff", { userId: who.subject, email: who.email, name: who.name, role: "support", status: "active", addedAt: Date.now(), addedBy: "console" }));
  return t.withIdentity(person(who.subject, { email: who.email, name: who.name }));
}

function incident(t: T, fields: { companyId?: Id<"companies">; kind: "provider_outage" | "mailbox_reconnect"; parentId?: Id<"incidents"> }) {
  const now = Date.now();
  return t.run((ctx) =>
    ctx.db.insert("incidents", {
      key: `${fields.kind}:${fields.companyId ?? "shared"}:${Math.random()}`,
      check: "mailboxes",
      kind: fields.kind,
      area: "connections",
      ...(fields.companyId ? { companyId: fields.companyId } : {}),
      ...(fields.parentId ? { parentId: fields.parentId } : {}),
      severity: "high",
      state: "waiting_provider",
      title: "Google calendar writes failing",
      impact: "x",
      nextAction: "x",
      related: [],
      occurrences: 1,
      recoveryAttempts: 0,
      firstSeenAt: now,
      lastSeenAt: now,
      lastCheckedAt: now,
      resolvedAt: 0,
      updatedAt: now,
    }),
  );
}

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

describe("Shared incident updates", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-03T15:00:00Z"));
    process.env.EMAIL_PROVIDER = "mock";
    process.env.SUPPORT_EMAILS = "on";
    mockNotices.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["EMAIL_PROVIDER", "SUPPORT_EMAILS"]) delete process.env[name];
  });

  test("one update reaches every open linked request, each company sees only its own, and nothing is resolved", async () => {
    const t = start();
    const a = await company(t, "owner-inc-a", "Alpha");
    const b = await company(t, "owner-inc-b", "Bravo");
    await paid(t, a.companyId);
    await paid(t, b.companyId);
    const staff = await desk(t);
    const parent = await incident(t, { kind: "provider_outage" });
    const childA = await incident(t, { kind: "mailbox_reconnect", companyId: a.companyId, parentId: parent });
    const fromA = await ask(a.as, a.companyId, "Calendar not updating");
    const fromB = await ask(b.as, b.companyId, "Bookings missing from Google");
    const closedB = await ask(b.as, b.companyId, "Old calendar question");
    await staff.mutation(api.supportDesk.linkIncident, { requestId: fromA.requestId, incidentId: childA });
    await staff.mutation(api.supportDesk.linkIncident, { requestId: fromB.requestId, incidentId: parent });
    await staff.mutation(api.supportDesk.linkIncident, { requestId: closedB.requestId, incidentId: parent });
    await staff.mutation(api.supportDesk.resolve, { requestId: closedB.requestId, summary: "Answered how calendar sync works." });

    expect(await staff.query(api.supportDesk.incidentAudience, { incidentId: parent })).toMatchObject({ shared: true, requests: 2 });
    expect(await refusal(staff.mutation(api.supportDesk.postIncidentUpdate, { incidentId: parent, body: "short" }))).toContain("as the customer will read it");
    const body = "Google is having trouble saving calendar events. Your bookings are safe in Selestial and will sync when Google recovers.";
    expect(await staff.mutation(api.supportDesk.postIncidentUpdate, { incidentId: parent, body })).toEqual({ requests: 2 });
    await settle(t);

    const viewA = await a.as.query(api.supportRequests.get, { companyId: a.companyId, requestId: fromA.requestId });
    const viewB = await b.as.query(api.supportRequests.get, { companyId: b.companyId, requestId: fromB.requestId });
    for (const view of [viewA, viewB]) {
      expect(view.messages.at(-1)).toMatchObject({ author: "staff", body });
      // Someone's on it; nobody closed it.
      expect(view.request.status).not.toBe("resolved");
      // Nothing about the other company.
      expect(JSON.stringify(view)).not.toMatch(/Alpha|Bravo|Calendar not updating.*Bookings missing/);
    }
    expect(JSON.stringify(viewA)).not.toContain("Bookings missing");
    expect(JSON.stringify(viewB)).not.toContain("Calendar not updating");
    const closed = await b.as.query(api.supportRequests.get, { companyId: b.companyId, requestId: closedB.requestId });
    expect(closed.messages.some((row) => row.body === body)).toBe(false);

    // The requester is emailed as for any reply (their notice settings allow it by default).
    await settle(t);
    const mail = mockNotices.filter((row) => row.result === "accepted" && /Selestial Support replied|Re: /.test(row.subject));
    expect(mail.map((row) => row.to).sort()).toEqual(["owner-inc-a@example.com", "owner-inc-b@example.com"]);

    // The incident's own timeline says what went out, for staff.
    const updates = await t.run((ctx) => ctx.db.query("incidentUpdates").collect());
    expect(updates.find((row) => row.incidentId === parent && row.kind === "note")?.words).toContain("Update posted to 2 linked requests");
    // A broadcast isn't a personal first reply.
    expect((await t.run((ctx) => ctx.db.get(fromA.requestId)))?.firstStaffReplyAt).toBeUndefined();
  });

  test("when the check confirms the fix, each linked request says so with the time and waits on the customer", async () => {
    const t = start();
    const a = await company(t, "owner-fix-a", "Alpha");
    await paid(t, a.companyId);
    const staff = await desk(t);
    const own = await incident(t, { kind: "mailbox_reconnect", companyId: a.companyId });
    await t.run((ctx) => ctx.db.patch(own, { state: "waiting_owner" }));
    const made = await ask(a.as, a.companyId, "Inbox disconnected");
    await staff.mutation(api.supportDesk.linkIncident, { requestId: made.requestId, incidentId: own });

    // The Owner re-checks it after reconnecting: its check finds the problem gone.
    const target = { kind: "recheck_issue" as const, incidentId: own };
    const preview = await a.as.query(api.supportFixes.preview, { companyId: a.companyId, target });
    expect(await a.as.mutation(api.supportFixes.apply, { companyId: a.companyId, target, fingerprint: preview.fingerprint, clientKey: "recheck-key-0001", via: "help" })).toMatchObject({ result: "done" });
    vi.advanceTimersByTime(HOUR);
    await settle(t);

    const view = await a.as.query(api.supportRequests.get, { companyId: a.companyId, requestId: made.requestId });
    expect(view.messages.at(-1)).toMatchObject({ author: "system", body: expect.stringContaining("checks confirmed the problem behind this request is fixed, as of Dec 3") });
    const row = (await t.run((ctx) => ctx.db.get(made.requestId)))!;
    expect(row.state).toBe("waiting_customer");
    // Never closed by the check: a person does that.
    expect(row.resolvedAt).toBeUndefined();
    const audit = await t.run((ctx) => ctx.db.query("supportAudit").collect());
    expect(audit.some((entry) => entry.kind === "incident_fixed" && entry.actor.kind === "system")).toBe(true);
  });
});
