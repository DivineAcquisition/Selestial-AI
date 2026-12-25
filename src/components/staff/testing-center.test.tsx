/**
 * Staff › Operations › Testing Center and Growth › Bookings: results in words, every stage shown, running offered only
 * where it is allowed, a passed check never offered as a retry, and filing offered only for what can be filed.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

let answers: Record<string, unknown> = {};
vi.mock("convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  return { useQuery: (ref: never, args: unknown) => (args === "skip" ? undefined : answers[getFunctionName(ref)]), useMutation: () => async () => null };
});
vi.mock("next/navigation", () => ({ usePathname: () => "/staff/operations/testing", useRouter: () => ({ push: () => {} }) }));

const { TestingCenterView } = await import("./testing-center");
const { BookingReconcile } = await import("@/components/hq/sales/booking-reconcile");

const row = (key: string, result: string, extra = {}) => ({ key, area: "agent", owner: "sales", label: `Does ${key}`, trigger: "t", eligibility: "e", provider: "p", success: "s", failure: "f", tests: [], planned: null, result, executedAt: null, failedAt: null, next: null, ...extra });
const overview = (extra = {}) => ({ now: 0, windowDays: 14, complete: true, environment: "non_production", build: null, modelReady: true, canStart: true, startWords: "Nothing is sent.", rows: [row("a", "automated_tests_only"), row("b", "failed"), row("c", "planned"), row("d", "verified_sandbox")], checks: [{ key: "x", label: "Check X", proves: "It holds.", covers: [], last: null }, { key: "y", label: "Check Y", proves: "It holds.", covers: [], last: { id: "r1", status: "failed", startedAt: 0, elapsedMs: 5, attempt: 0, reason: "No.", build: null, environment: "sandbox", by: "daily", stages: [] } }, { key: "z", label: "Check Z", proves: "It holds.", covers: [], last: { id: "r2", status: "passed", startedAt: 0, elapsedMs: 5, attempt: 0, reason: null, build: null, environment: "sandbox", by: "person", stages: [] } }], ...extra });
const held = { now: 11 * 86_400_000, total: 4, capped: false, groups: [{ kind: "registration", channel: "sms", count: 4, oldestAt: 0, tooOld: 1, companies: 1, label: "Texting registration", who: "The Owner, then the carriers", fix: "Finish it." }] };

describe("Testing Center", () => {
  it("says each result in words, and shows what isn't proven first", () => {
    answers = { "testingCenter:overview": overview(), "heldMessages:overview": held };
    const html = renderToStaticMarkup(<TestingCenterView />);
    expect(html).toContain("Automated tests only");
    expect(html).toContain("Failed");
    expect(html).not.toContain("Does d");
    expect(html).toContain("Not proven here (2)");
    expect(html).toContain("4 texts · Texting registration");
    expect(html).toContain("Oldest 11 d");
    expect(html).toContain("will close unsent");
  });
  it("offers Run for a new or passed check, Retry only for one that didn't pass, and neither on production", () => {
    answers = { "testingCenter:overview": overview(), "heldMessages:overview": { ...held, total: 0, groups: [] } };
    const html = renderToStaticMarkup(<TestingCenterView />);
    expect(html).toContain('aria-label="Run: Check X"');
    expect(html).toContain('aria-label="Retry: Check Y"');
    expect(html).toContain('aria-label="Run: Check Z"');
    answers = { ...answers, "testingCenter:overview": overview({ canStart: false, environment: "production" }) };
    const live = renderToStaticMarkup(<TestingCenterView />);
    expect(live).not.toContain('aria-label="Run:');
    expect(live).toContain("Live backend");
  });
});

describe("booking counts", () => {
  const view = (extra = {}) => ({ window: { from: 0, to: 1 }, capped: false, confirmed: 4, byCalendar: { cal: 4, iclosed: 0, ghl: 0 }, setup: 3, pipeline: { ready: 1, no_email: 1, filed: 2 }, crm: { in_ghl: 2 }, meta: { accepted: 1, consent_denied: 1, no_choice_recorded: 2 }, outcomes: { attended: 1, no_show: 0, host_absent: 0, not_recorded: 2, cancelled: 1, upcoming: 0 }, gaps: [{ bookingId: "b1", at: 0, startTime: null, name: "Lena", email: "l@example.com", status: "accepted", moved: false, standing: "ready", why: "Not in the pipeline.", canFile: true, known: false }, { bookingId: "b2", at: 0, startTime: null, name: "Omar", email: null, status: "accepted", moved: false, standing: "no_email", why: "No email.", canFile: false, known: false }], ghl: "on", ownership: [{ moment: "no_show", label: "No-show recovery", owner: "GoHighLevel", alsoLive: ["Growth journeys"], state: "possible_duplicate", words: "Check." }], ...extra });
  it("explains each difference, and lets only what can be filed be ticked", () => {
    answers = { "growthReconcile:overview": view() };
    const html = renderToStaticMarkup(<BookingReconcile canEdit />);
    expect(html).toContain("1 missing from the pipeline");
    expect(html).toContain("1 visitor said no to advertising");
    expect(html).toContain('aria-label="File Lena"');
    expect(html).not.toContain('aria-label="File Omar"');
    expect(html).toContain("GoHighLevel, and Growth journeys");
    expect(renderToStaticMarkup(<BookingReconcile canEdit={false} />)).not.toContain("into the pipeline</button>");
  });
});
