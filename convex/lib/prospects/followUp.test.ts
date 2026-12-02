import { describe, expect, it } from "vitest";

import { AGENT_WORKFLOWS, cleanInference } from "./brief";
import { canEnable, sendVerdict, WORKFLOW_DEFAULTS, WORKFLOW_KEYS, type SendCheck } from "./followUp";
import { customFieldPayload, matchFields, matchPipeline, GHL_CUSTOM_FIELDS } from "./ghl";
import { isIclosedRedirect, parseApiCall, parseIclosedHint } from "./iclosed";
import { STAGES } from "./pipeline";

// 15:00 UTC = 9:00 in Chicago (outside quiet hours).
const NOON = Date.UTC(2026, 11, 3, 15);
const base: SendCheck = {
  workflow: { key: "paid_onboarding", enabled: true, channel: "email", stages: ["customer_paid"] },
  prospect: { stage: "customer_paid", consent: { email: "unknown", sms: "unknown" }, unsubscribedAt: null, timeZone: "America/Chicago" },
  now: NOON,
};

describe("follow-up rules", () => {
  it("assigns exactly one sender to each message type and starts every workflow inactive", () => {
    expect(WORKFLOW_DEFAULTS.map((w) => w.key)).toEqual([...WORKFLOW_KEYS]);
    expect(new Set(WORKFLOW_DEFAULTS.map((w) => w.key)).size).toBe(WORKFLOW_KEYS.length);
    // Confirmations and reminders come only from the calendar that took the booking.
    expect(WORKFLOW_DEFAULTS.find((w) => w.key === "appointment_confirmation")!.sender).toBe("scheduling_provider");
    expect(WORKFLOW_DEFAULTS.find((w) => w.key === "appointment_reminder")!.sender).toBe("scheduling_provider");
  });

  it("can be switched on only after every check is verified", () => {
    expect(canEnable({ sender: "ghl", verified: { sender: true, content: true, permissions: false } })).toMatchObject({ ok: false });
    expect(canEnable({ sender: "none", verified: { sender: true, content: true, permissions: true } })).toMatchObject({ ok: false });
    expect(canEnable({ sender: "ghl", verified: { sender: true, content: true, permissions: true } })).toEqual({ ok: true });
  });

  it("suppresses after opt-out, revoked consent, inactive workflows and stage changes", () => {
    expect(sendVerdict(base)).toEqual({ kind: "send" });
    expect(sendVerdict({ ...base, prospect: { ...base.prospect, unsubscribedAt: 1 } })).toMatchObject({ kind: "skip", why: "prospect opted out" });
    expect(sendVerdict({ ...base, prospect: { ...base.prospect, consent: { email: "revoked", sms: "unknown" } } })).toMatchObject({ kind: "skip" });
    expect(sendVerdict({ ...base, workflow: { ...base.workflow, enabled: false } })).toMatchObject({ kind: "skip" });
    expect(sendVerdict({ ...base, workflow: { ...base.workflow, channel: "sms" } })).toMatchObject({ kind: "skip", why: "no text consent on record" });
    // A purchase stops prospect sales sequences: a checkout follow-up for a paid customer is skipped.
    expect(sendVerdict({ ...base, workflow: { key: "checkout_follow_up", enabled: true, channel: "email", stages: ["checkout_sent"] } })).toMatchObject({ kind: "skip" });
  });

  it("invalidates messages for a cancelled or rescheduled appointment", () => {
    const appt = { planned: "a1", current: "a1", plannedStart: 100, currentStart: 100 };
    const pre = { ...base, workflow: { key: "pre_call_preparation" as const, enabled: true, channel: "email" as const, stages: ["call_booked" as const] }, prospect: { ...base.prospect, stage: "call_booked" as const } };
    expect(sendVerdict({ ...pre, appointment: appt })).toEqual({ kind: "send" });
    expect(sendVerdict({ ...pre, appointment: { ...appt, current: null } })).toMatchObject({ kind: "skip" });
    expect(sendVerdict({ ...pre, appointment: { ...appt, currentStart: 200 } })).toMatchObject({ kind: "skip", why: "planned for a time that was rescheduled" });
  });

  it("waits out quiet hours in the prospect's time zone", () => {
    const late = Date.UTC(2026, 11, 4, 4); // 22:00 in Chicago
    const verdict = sendVerdict({ ...base, now: late });
    expect(verdict.kind).toBe("wait");
    if (verdict.kind === "wait") expect(new Date(verdict.until).getUTCHours()).toBe(14); // 8:00 Chicago
  });
});

describe("call brief guardrails", () => {
  it("drops money, percentages, savings and workflows outside the list", () => {
    const cleaned = cleanInference({
      priority: "They will save you $2,000 a month",
      workflows: [AGENT_WORKFLOWS[0], "Autonomously run payroll"],
      openQuestions: ["How many inquiries come in each week?", "Expect a 30% revenue lift"],
      setup: ["Moving client records from Jobber"],
    });
    expect(cleaned).toEqual({ priority: "", workflows: [AGENT_WORKFLOWS[0]], openQuestions: ["How many inquiries come in each week?"], setup: ["Moving client records from Jobber"] });
  });
});

describe("GHL mapping", () => {
  it("reuses existing fields by key or name, lists missing ones, and never sends empty values", () => {
    const { ids, missing } = matchFields([
      { id: "x1", fieldKey: "contact.selestial_cleaner_count" },
      { id: "x2", name: "Selestial: Current platform" },
    ]);
    expect(ids).toEqual({ cleaner_count: "x1", current_platform: "x2" });
    expect(missing).toHaveLength(GHL_CUSTOM_FIELDS.length - 2);
    expect(customFieldPayload({ cleaner_count: "6–15", current_platform: "", objections: null }, ids)).toEqual([{ id: "x1", field_value: "6–15" }]);
  });

  it("finds the exact pipeline and stages, and reports what's missing", () => {
    const all = matchPipeline([{ id: "p", name: "Selestial — User Acquisition", stages: STAGES.map((s) => ({ id: s.key, name: s.name })) }]);
    expect(all.missing).toEqual([]);
    expect(all.stageIds.customer_paid).toBe("customer_paid");
    const none = matchPipeline([{ id: "p", name: "Other" }]);
    expect(none.pipelineId).toBeNull();
  });
});

describe("iClosed parsing", () => {
  it("reads a webhook only as a hint, and a call from the API defensively", () => {
    expect(parseIclosedHint("not json")).toBeNull();
    expect(parseIclosedHint(JSON.stringify({ hookType: "Call booked" }))).toBeNull();
    const hint = parseIclosedHint(JSON.stringify({ hookType: "Call booked", invitee: { email: "A@Example.com", uuid: "inv-12345" }, event: { utc_start_time: "2026-12-05T15:00:00Z" } }))!;
    expect(hint).toMatchObject({ email: "a@example.com", inviteeUuid: "inv-12345", kind: "call booked" });
    const call = parseApiCall({ id: 7, inviteeEmail: "a@example.com", dateTimeUTC: "2026-12-05T15:00:00Z", cancelReason: "busy", task: [{ outcome: "no_sale", noSaleReason: "no_show" }] })!;
    expect(call).toMatchObject({ callId: "7", cancelled: true, outcome: "NO_SALE", noSaleReason: "NO_SHOW", startAt: Date.UTC(2026, 11, 5, 15) });
    expect(parseApiCall({})).toBeNull();
  });

  it("recognises iClosed's confirmation redirect by its own parameters only", () => {
    expect(isIclosedRedirect({ invitee_uuid: "x" })).toBe(true);
    expect(isIclosedRedirect({ Event_Type_UUID: "x" })).toBe(true);
    expect(isIclosedRedirect({ ghl_contact: "x" })).toBe(false);
  });
});
