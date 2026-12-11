/**
 * @vitest-environment edge-runtime
 *
 * Verified outcomes: the real event path (recordEvent → trackOutcome) opens one row per action and key, closes it
 * only on evidence from records someone else made, words silence as not a failure, keeps associations apart from
 * results, and keeps each company's rows to itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, start } from "../../tests/harness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { recordEvent } from "../lib/events";
import { recordAction, recordOutcome, summaryFor } from "./outcomes";

const NOW = Date.UTC(2027, 1, 1, 15);
const DAY = 86_400_000;

type T = ReturnType<typeof start>;

async function applicant(t: T, companyId: Id<"companies">, name = "Maria Lopez") {
  return t.run(async (ctx) => {
    const applicantId = await ctx.db.insert("applicants", { companyId, name, createdAt: NOW });
    const applicationId = await ctx.db.insert("applications", { companyId, applicantId, source: "manual", appliedAt: NOW, stage: "received", contact: { status: "missing", evidence: [] }, facts: [], followUpsSent: 0, createdAt: NOW });
    return { applicantId, applicationId };
  });
}

let counter = 0;
async function send(t: T, companyId: Id<"companies">, applicationId: Id<"applications">, purpose: "application_follow_up" | "interview_invitation" = "application_follow_up", type = "message.sent") {
  return t.run(async (ctx) => {
    const messageId = await ctx.db.insert("messages", { companyId, purpose, applicationId, to: "+15550100", body: "Hi", dedupeKey: `m${++counter}`, status: "sent", attempts: 1, queuedAt: Date.now() });
    await recordEvent(ctx as unknown as MutationCtx, { companyId, type, actor: { kind: "system" }, subject: { table: "messages", id: messageId } });
    return messageId;
  });
}

const rows = (t: T, companyId: Id<"companies">) => t.run((ctx) => ctx.db.query("outcomeRecords").withIndex("by_company_updated", (q) => q.eq("companyId", companyId)).collect());

describe("verified outcomes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("tracks an applicant follow-up from the provider's acceptance to the applicant's own form, once per applicant", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const { applicationId } = await applicant(t, companyId);
    await send(t, companyId, applicationId);
    let [row] = await rows(t, companyId);
    expect(row).toMatchObject({ workflow: "applicant_follow_up", agent: "recruiter", state: "awaiting_evidence", open: true, attempts: 1, action: { kind: "message_sent" } });
    expect(row!.summary).toBe("Recruiter sent the reminder. We're waiting for Maria to finish their application.");

    // A second reminder adds an attempt to the same row.
    vi.setSystemTime(NOW + 2 * DAY);
    await send(t, companyId, applicationId);
    expect(await rows(t, companyId)).toHaveLength(1);
    [row] = await rows(t, companyId);
    expect(row).toMatchObject({ attempts: 2, windowEndsAt: NOW + 2 * DAY + 7 * DAY });

    // The applicant's own form is the evidence. It came after the reminder, so it is associated, not caused.
    await t.run((ctx) => recordEvent(ctx as unknown as MutationCtx, { companyId, type: "application.form_submitted", actor: { kind: "system" }, subject: { table: "applications", id: applicationId } }));
    [row] = await rows(t, companyId);
    expect(row).toMatchObject({ state: "verified", open: false, outcome: { kind: "form_submitted", attribution: "associated" } });
    expect(row!.summary).toContain("Maria answered");

    const shown = await as.query(api.agentOutcomes.recent, { companyId, agent: "recruiter" });
    expect(shown[0]).toMatchObject({ state: "verified", open: false, label: "Applicant follow-up", evidence: { outcome: "The applicant submitted the form or replied." } });
  });

  it("an applicant who doesn't answer is not a failure: the window closes as not achieved, in plain words", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const { applicationId } = await applicant(t, companyId, "Sam");
    await send(t, companyId, applicationId);
    vi.setSystemTime(NOW + 6 * DAY);
    expect(await t.mutation(internal.intelligence.api.closeOutcomes, {})).toBe(0);
    vi.setSystemTime(NOW + 8 * DAY);
    expect(await t.mutation(internal.intelligence.api.closeOutcomes, {})).toBe(1);
    const [row] = await rows(t, companyId);
    expect(row).toMatchObject({ state: "not_achieved", open: false, outcome: { kind: "window_ended" } });
    expect(row!.summary).toContain("That's not a failure");
    // A form that arrives later changes nothing: the row is closed.
    await t.run((ctx) => recordEvent(ctx as unknown as MutationCtx, { companyId, type: "application.form_submitted", actor: { kind: "system" }, subject: { table: "applications", id: applicationId } }));
    expect((await rows(t, companyId))[0]).toMatchObject({ state: "not_achieved" });
  });

  it("a bounced message goes to the Owner, and closes as unverifiable if nobody follows it up", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const { applicationId } = await applicant(t, companyId, "Lee");
    const messageId = await send(t, companyId, applicationId);
    await t.run((ctx) => recordEvent(ctx as unknown as MutationCtx, { companyId, type: "message.bounced", actor: { kind: "system" }, subject: { table: "messages", id: messageId } }));
    let [row] = await rows(t, companyId);
    expect(row).toMatchObject({ state: "owner_needed", open: true });
    expect(row!.summary).toBe("Recruiter's message to Lee didn't get through. The address rejected it.");
    vi.setSystemTime(NOW + 8 * DAY);
    await t.mutation(internal.intelligence.api.closeOutcomes, {});
    [row] = await rows(t, companyId);
    expect(row).toMatchObject({ state: "unverifiable", open: false });
  });

  it("an interview invitation is verified by the confirmed booking, as a direct result", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const { applicationId } = await applicant(t, companyId, "Ana");
    await send(t, companyId, applicationId, "interview_invitation");
    expect((await rows(t, companyId))[0]!.summary).toBe("Recruiter invited Ana to interview. We're waiting for them to pick a time.");
    await t.run((ctx) => recordEvent(ctx as unknown as MutationCtx, { companyId, type: "interview.confirmed", actor: { kind: "system" }, subject: { table: "companies", id: companyId }, data: { applicationId } }));
    expect((await rows(t, companyId))[0]).toMatchObject({ workflow: "interview_coordination", state: "verified", outcome: { kind: "interview_confirmed", attribution: "direct" } });
  });

  it("never says outreach caused a later booking", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run(async (ctx) => {
      const c = ctx as unknown as MutationCtx;
      await recordAction(c, { companyId, workflow: "retention_outreach", key: "customer:x", about: "Pat Doe", state: "awaiting_evidence", kind: "message_sent", ref: { table: "messages", id: "m" } });
      await recordOutcome(c, { companyId, workflow: "retention_outreach", key: "customer:x", state: "verified", kind: "booked_again", attribution: "associated", detail: "They have since booked again; that's counted as associated, not as a result of the message." });
    });
    const [row] = await rows(t, companyId);
    expect(row).toMatchObject({ state: "verified", outcome: { attribution: "associated" } });
    expect(row!.summary).not.toMatch(/because|brought|caused by|thanks to/i);
    expect(row!.summary).toContain("associated, not as a result");
  });

  it("words every state for every workflow without claiming more than the evidence", () => {
    const workflows = ["applicant_follow_up", "interview_coordination", "staffing_request", "quote_follow_up", "customer_issue", "retention_outreach"] as const;
    const states = ["proposed", "authorized", "attempted", "completed", "awaiting_evidence", "verified", "not_achieved", "unverifiable", "owner_needed"] as const;
    for (const w of workflows) for (const s of states) expect(summaryFor(w, s, "Maria Lopez").length).toBeGreaterThan(10);
    expect(summaryFor("quote_follow_up", "not_achieved", "Pat", "They declined the quote.")).toBe("Sales followed up with Pat. They declined the quote.");
  });

  it("keeps each company's outcomes to itself", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const b = await company(t, "owner-b", "Beta Cleaning");
    const { applicationId } = await applicant(t, a.companyId);
    await send(t, a.companyId, applicationId);
    expect(await a.as.query(api.agentOutcomes.recent, { companyId: a.companyId })).toHaveLength(1);
    expect(await b.as.query(api.agentOutcomes.recent, { companyId: b.companyId })).toHaveLength(0);
  });
});
