/**
 * Sales's home (docs/sales/02-pages.md), and Dispatch and Retention overviews in Recruiter's four parts: Needs you, Working on, Completed (the
 * last 7 days) and Ask, with setup blockers above Needs you and every card opening its record. Quality,
 * Care and Marketing are covered in their own screen tests. With VISUAL_OUT set, each overview is also written
 * there as HTML, to be looked at with the built styles.
 */
import { writeFileSync } from "node:fs";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ChatContextValue } from "@/components/app/chat/chat-context";
import { CompanyProvider } from "@/components/app/company";

const NOW = Date.UTC(2026, 11, 8, 15);
const DAY = 86_400_000;
let answers: Record<string, unknown> = {};

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : answers[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams("") }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => NOW }));

const { SalesOverviewScreen } = await import("./sales-agent/overview");
const { DispatchOverviewScreen } = await import("./dispatch/overview");
const { RetentionOverviewScreen } = await import("./retention/overview");

const chat = { ask: () => undefined } as never;
function page(node: React.ReactNode, withChat = true) {
  const tree = <CompanyProvider company={{ companyId: "c" as never, name: "Brightside Cleaning Co.", timezone: "America/Chicago", role: "owner" }}>{node}</CompanyProvider>;
  return renderToStaticMarkup(withChat ? <ChatContextValue.Provider value={chat}>{tree}</ChatContextValue.Provider> : tree);
}
function keep(name: string, markup: string) {
  const out = process.env.VISUAL_OUT;
  if (out) writeFileSync(`${out}/${name}.html`, markup);
}
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
/** The four parts in order; returns the text of each. */
function parts(words: string, agent: string) {
  const marks = ["Needs you", "Working on", "Completed", `Ask ${agent}`];
  const at = marks.map((mark) => words.lastIndexOf(mark));
  for (const [i, index] of at.entries()) expect(index, marks[i]).toBeGreaterThan(-1);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  return { needs: words.slice(at[0], at[1]), working: words.slice(at[1], at[2]), done: words.slice(at[2], at[3]), ask: words.slice(at[3]), at };
}

describe("Sales overview", () => {
  const measures = { days: 30, inquiries: 0, responded: 0, medianResponseMinutes: null, qualified: 0, quotesSent: 0, quotesAccepted: 0, bookings: 0, quotedValueCents: 0, bookedValueCents: 0, collectedCents: null, lost: [], withPersonInvolved: 0, deliveryFailures: 0 };
  const booking = (customer: string, wonAt: number) => ({ opportunityId: `opp-${customer}`, customer, startsAt: NOW + DAY, priceCents: 18000, bookingId: null, recurring: false, wonAt, crew: "not_yet" });
  const overview = {
    paused: false,
    state: "working",
    working: null,
    reader: "rules",
    firstBatch: { decided: true, at: 1 },
    counts: { newInquiries: 1, awaitingDetails: 2, quotesForReview: 0, quotesWithCustomer: 1, bookingPending: 0, followUpsDue: 3, needsYou: 0, open: 4 },
    attention: [],
    recentBookings: [booking("Dana Whitfield", NOW - 2 * DAY), booking("Lee Chen", NOW - 20 * DAY)],
    recentActions: [],
    measures,
  };

  it("leads with what was booked this week and who needs a person, with everything else behind a door", () => {
    answers = { "salesInquiries:overview": overview, "salesInquiries:readiness": [{ key: "services", ok: false, label: "Services", detail: "No published service yet." }], "salesActions:waiting": { firstBatch: { decided: true, at: 1 }, pending: [] } };
    const markup = page(<SalesOverviewScreen />);
    keep("overview-sales", markup);
    const words = text(markup);
    // The week's bookings lead, then who needs a person, then a door to everything else.
    expect(words).toContain("1 job booked.");
    const order = ["1 job booked.", "Nothing needs you", "Ask Sales", "Pipeline 4 jobs on the go, 1 quote out", "Follow-ups 3 reminders due in the next day"].map((mark) => words.lastIndexOf(mark));
    expect(order.every((at) => at >= 0), JSON.stringify(order)).toBe(true);
    expect([...order].sort((one, two) => one - two)).toEqual(order);
    // What is missing is on its own door, flagged.
    expect(words).toContain("Set up Services");
    expect(words).toContain("1 to fix");
    // Only the last 7 days: Dana's booking from two days ago, not Lee's from twenty.
    expect(words).toContain("Dana Whitfield");
    expect(words).not.toContain("Lee Chen");
    expect(words).toContain("No crew yet");
    for (const request of ["Show the pipeline", "Ask which opportunities are waiting on me"]) expect(words).toContain(request);
  });

  it("offers chat requests only where the chat is there to take them", () => {
    answers = { "salesInquiries:overview": overview, "salesInquiries:readiness": [], "salesActions:waiting": { firstBatch: { decided: true, at: 1 }, pending: [] } };
    const words = text(page(<SalesOverviewScreen />, false));
    expect(words).toContain("Show the pipeline");
    expect(words).not.toContain("Ask which opportunities are waiting on me");
  });
});

describe("Dispatch overview", () => {
  it("answers Needs you, Working on, Completed and Ask, and Completed keeps to the last 7 days", () => {
    const event = (id: string, at: number, text: string) => ({ id, at, type: "offer.sent", actor: { kind: "agent", label: "Dispatch", agent: "dispatch" }, text, described: true, ref: null });
    answers = {
      "dispatchViews:overview": { needingCoverage: [], partiallyStaffed: [], awaitingApproval: [], pendingOffers: [], activeDelays: [], notCheckedIn: [], coverageSearches: [], awaitingHandoff: [], truncated: false, total: 0, paused: false, tasks: [] },
      "dispatchViews:board": { jobs: [] },
      "compliance:readiness": { operations: [] },
      "details:activity": [event("e1", NOW - DAY, "offered the visit to Rosa"), event("e2", NOW - 30 * DAY, "offered the visit to Sam")],
      "overview:decisions": [],
    };
    const markup = page(<DispatchOverviewScreen />);
    keep("overview-dispatch", markup);
    const words = text(markup);
    const { needs, working, done, ask } = parts(words, "Dispatch");
    expect(needs).toContain("No Dispatch task is with a person.");
    expect(working).toContain("Need staffing");
    expect(done).toContain("offered the visit to Rosa");
    expect(done).not.toContain("offered the visit to Sam");
    for (const request of ["Show the Dispatch Board", "Ask which visits are short of cleaners, and who is free"]) expect(ask).toContain(request);
  });
});

describe("Retention overview", () => {
  it("answers Needs you, Working on, Completed and Ask, and Completed keeps to the last 7 days", () => {
    const closed = (caseId: string, title: string, at: number) => ({ caseId, title, outcome: { code: "customer_confirmed", words: "The customer confirmed it was put right", verified: true, at } });
    answers = {
      "retentionAgent:overview": {
        paused: false,
        state: "working",
        readiness: [],
        counts: { open: 0, needsOwner: 0, working: 0, overdue: 0, signals: 0, renewals: 0 },
        needsOwner: [],
        working: [],
        overdue: [],
        renewals: [],
        outcomes: [closed("rc1", "Oven missed at 12 Elm St", NOW - DAY), closed("rc2", "Shower streaks at 4 Oak Ave", NOW - 20 * DAY)],
        missing: [],
      },
    };
    const markup = page(<RetentionOverviewScreen />);
    keep("overview-retention", markup);
    const words = text(markup);
    const { needs, working, done, ask } = parts(words, "Retention");
    expect(needs).toContain("Nothing is waiting on you");
    expect(working).toContain("No case is under way");
    expect(done).toContain("Oven missed at 12 Elm St");
    expect(done).not.toContain("Shower streaks at 4 Oak Ave");
    for (const request of ["Show cases waiting on you", "Ask which cases are waiting on me, and what is due next"]) expect(ask).toContain(request);
  });
});
