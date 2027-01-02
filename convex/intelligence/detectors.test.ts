/**
 * @vitest-environment edge-runtime
 *
 * Shared situation detectors, through the real sweep: one grouped situation per kind, counts from records, the
 * response read from the Owner's level, resolution when the records clear, dismissals respected, and each company's
 * situations kept to itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, dispatchJob, dispatchPlace, HOUR, JOB_START, refusal, start } from "../../tests/harness";
import { homeSpec, publish } from "../../tests/salesHarness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { DETECTOR_SPECS } from "./detectors";

const NOW = JOB_START - 20 * HOUR;
type T = ReturnType<typeof start>;

async function inquiry(t: T, companyId: Id<"companies">, title: string, receivedAt: number) {
  return t.run((ctx) => ctx.db.insert("salesOpportunities", { companyId, title, segment: "residential", stage: "new", followUps: "on", receivedAt, createdAt: receivedAt, updatedAt: receivedAt }));
}

describe("shared situation detectors", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("groups waiting inquiries into one situation from the records, and resolves it once each has an answer", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await as.mutation(api.permissions.set, { companyId, action: "sales.reply_and_quote", level: "execute" });
    await inquiry(t, companyId, "Deep clean, 3 bed", NOW - 5 * HOUR);
    await inquiry(t, companyId, "Move-out clean", NOW - 2 * HOUR);
    await inquiry(t, companyId, "Just arrived", NOW - 10 * 60_000);
    const results = await t.mutation(internal.intelligence.api.detect, { companyId });
    expect(results.find((r) => r.kind === "inquiry_waiting")).toMatchObject({ outcome: "opened", count: 2 });

    const { open } = await as.query(api.intelligence.api.situations, { companyId });
    const row = open.find((s) => s.kind === "inquiry_waiting")!;
    expect(row).toMatchObject({ title: "2 inquiries are waiting for a first answer", severity: "warning", needsOwner: false, findings: { count: 2, dataState: "confirmed", href: "/app/agents/sales" } });
    expect(row.findings!.items.map((i) => i.label).sort()).toEqual(["Deep clean, 3 bed", "Move-out clean"]);
    // At Act, the situation says Sales works them, and that nothing new was sent because of it.
    expect(row.response).toContain("Nothing new was sent");

    // A second pass refreshes the same row.
    expect((await t.mutation(internal.intelligence.api.detect, { companyId })).find((r) => r.kind === "inquiry_waiting")).toMatchObject({ outcome: "refreshed" });
    // Answered: it resolves.
    await t.run(async (ctx) => {
      for (const o of await ctx.db.query("salesOpportunities").collect()) await ctx.db.patch(o._id, { firstResponseAt: NOW });
    });
    expect((await t.mutation(internal.intelligence.api.detect, { companyId })).find((r) => r.kind === "inquiry_waiting")).toMatchObject({ outcome: "resolved" });
    expect((await as.query(api.intelligence.api.situations, { companyId })).open.find((s) => s.kind === "inquiry_waiting")).toBeUndefined();
  });

  it("says a person must act when the Owner's level keeps the agent from acting", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await as.mutation(api.permissions.set, { companyId, action: "sales.reply_and_quote", level: "off" });
    await inquiry(t, companyId, "Office clean", NOW - 30 * HOUR);
    await t.mutation(internal.intelligence.api.detect, { companyId });
    const row = (await as.query(api.intelligence.api.situations, { companyId })).open.find((s) => s.kind === "inquiry_waiting")!;
    expect(row).toMatchObject({ severity: "critical", responseState: "awaiting_owner", needsOwner: false });
    expect(row.response).toContain("wait for a person");
  });

  it("finds a visit in the next two days with no accepted cleaner, and resolves when it is no longer scheduled", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const place = await dispatchPlace(as, companyId);
    const jobId = await dispatchJob(as, companyId, place);
    await t.mutation(internal.intelligence.api.detect, { companyId });
    const row = (await as.query(api.intelligence.api.situations, { companyId })).open.find((s) => s.kind === "visit_uncovered")!;
    expect(row).toMatchObject({ title: "1 upcoming visit has no confirmed cleaner yet", severity: "warning", findings: { count: 1 } });
    expect(row.findings!.items[0]).toMatchObject({ label: "Dana Whitfield", source: { table: "jobs", id: jobId } });
    expect(row.findings!.items[0]!.fact).toContain("0 of 1 cleaner has accepted");
    await as.mutation(api.jobs.cancel, { companyId, jobId, reason: "Customer moved" });
    expect((await t.mutation(internal.intelligence.api.detect, { companyId })).find((r) => r.kind === "visit_uncovered")).toMatchObject({ outcome: "resolved" });
  });

  it("counts a quote as followed up only by a message that went, or may yet go", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(as, companyId, homeSpec());
    const { customerId } = await dispatchPlace(as, companyId);
    const messageId = await t.run(async (ctx) => {
      const at = NOW - 4 * 24 * HOUR;
      const version = (await ctx.db.query("serviceVersions").first())!;
      const opportunityId = await ctx.db.insert("salesOpportunities", { companyId, customerId, title: "Dana", segment: "residential", stage: "quoting", followUps: "on", receivedAt: at, firstResponseAt: at, createdAt: at, updatedAt: at });
      const draftId = await ctx.db.insert("salesDrafts", { companyId, mode: "booking", segment: "residential", bookingKind: "one_time", body: {}, revision: 0, status: "quoted", createdAt: at, updatedAt: at });
      const serviceQuoteId = await ctx.db.insert("serviceQuotes", { companyId, serviceId: version.serviceId, versionId: version._id, version: version.version, engineVersion: 1, input: "{}", inputHash: "fixture", outcome: "firm", totalCents: 21000, per: "visit", lines: [], purpose: "sales", createdBy: { kind: "system" }, createdAt: at } as never);
      await ctx.db.insert("salesQuotes", { companyId, draftId, opportunityId, customerId, kind: "one_time", visit: { serviceKey: key, versionId: version._id, serviceQuoteId, totalCents: 21000, outcome: "firm" }, snapshot: {}, status: "sent", expiresAt: NOW + 10 * 24 * HOUR, sentAt: at, createdAt: at } as never);
      return ctx.db.insert("messages", { companyId, customerId, opportunityId, channel: "sms", body: "Any questions about your quote?", purpose: "sales_follow_up", to: "+13125550142", dedupeKey: "follow-up", status: "sent", attempts: 1, queuedAt: at + HOUR } as never);
    });
    const due = async (status: string) => {
      await t.run((ctx) => ctx.db.patch(messageId, { status } as never));
      return (await t.mutation(internal.intelligence.api.detect, { companyId })).find((r) => r.kind === "quote_follow_up_due")?.outcome;
    };
    expect(await due("sent")).toBe("none");
    expect(await due("queued")).toBe("none");
    // It failed, so the customer has heard nothing since the quote.
    expect(await due("failed")).toBe("opened");
    expect(await due("not_sent")).toBe("refreshed");
    expect(await due("delivered")).toBe("resolved");
  });

  it("keeps a dismissed situation quiet for its cooldown unless it gets worse, and only the Owner dismisses", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await inquiry(t, companyId, "One", NOW - 2 * HOUR);
    await t.mutation(internal.intelligence.api.detect, { companyId });
    const row = (await as.query(api.intelligence.api.situations, { companyId })).open.find((s) => s.kind === "inquiry_waiting")!;
    const manager = await addMember(t, as, companyId, "manager-b", "manager");
    expect(await refusal(manager.mutation(api.intelligence.api.decide, { companyId, situationId: row.situationId, decision: "dismiss" }))).toBeTruthy();
    expect(await as.mutation(api.intelligence.api.decide, { companyId, situationId: row.situationId, decision: "dismiss" })).toEqual({ state: "dismissed" });
    expect((await t.mutation(internal.intelligence.api.detect, { companyId })).find((r) => r.kind === "inquiry_waiting")).toMatchObject({ outcome: "quiet" });
    // Worse: another inquiry. It opens again.
    await inquiry(t, companyId, "Two", NOW - 2 * HOUR);
    expect((await t.mutation(internal.intelligence.api.detect, { companyId })).find((r) => r.kind === "inquiry_waiting")).toMatchObject({ outcome: "opened", count: 2 });
  });

  it("keeps each company's findings to itself", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const b = await company(t, "owner-b", "Beta Cleaning");
    await inquiry(t, a.companyId, "Alpha's inquiry", NOW - 3 * HOUR);
    await t.mutation(internal.intelligence.api.detect, { companyId: a.companyId });
    await t.mutation(internal.intelligence.api.detect, { companyId: b.companyId });
    expect((await a.as.query(api.intelligence.api.situations, { companyId: a.companyId })).open.some((s) => s.kind === "inquiry_waiting")).toBe(true);
    expect((await b.as.query(api.intelligence.api.situations, { companyId: b.companyId })).open).toEqual([]);
  });

  it("declares, for every detector, what it reads, when it triggers and resolves, its permission and its cooldown", () => {
    for (const spec of Object.values(DETECTOR_SPECS)) {
      expect(spec.requires.length).toBeGreaterThan(0);
      for (const field of [spec.trigger, spec.severity, spec.resolves, spec.permission, spec.why]) expect(field.length).toBeGreaterThan(5);
      expect(spec.cooldownMs).toBeGreaterThan(0);
      expect(spec.freshnessMs).toBeGreaterThan(0);
      expect(spec.agents).toContain(spec.observedBy);
    }
  });
});
