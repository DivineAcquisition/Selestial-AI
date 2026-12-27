import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { RunStep } from "../../../../convex/lib/dispatch/run";
import type { Decision, Visit } from "../../../../convex/overview";
import { LiveRun } from "../live-run";
import { MoneyBand } from "../performance/money-flow";
import { DecisionFocus } from "./decision-focus";
import { TodayRing } from "./today-ring";

vi.mock("next/navigation", () => ({ usePathname: () => "/app", useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams() }));
vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null }));

const NOW = Date.UTC(2026, 11, 14, 15);
const HOUR = 3_600_000;
const decision = (id: string, over: Partial<Decision> = {}): Decision => ({ ref: { kind: "approval", id: id as Id<"approvals"> }, agent: "dispatch", agentName: "Dispatch", department: "Operations", title: "Jo can’t make Thursday", situation: "Priya is free and knows the house. She lives nearby.", recommended: null, authorizes: "Dispatch texts Priya one offer at $75.", ifWaiting: "The visit stays uncovered.", deadline: NOW + HOUR, context: [], objective: null, canDecide: true, carriesOut: true, run: [], reasons: null, oneByOne: false, shows: null, ...over });
const noop = () => undefined;
const focus = (decisions: Decision[]) => renderToStaticMarkup(<DecisionFocus decisions={decisions} now={NOW} timezone="America/Chicago" onApprove={noop} onOpen={noop} />);

describe("Home, one decision at a time", () => {
  it("shows the first decision with what a yes authorizes in plain sight, and says how many there are", () => {
    const page = focus([decision("a"), decision("b", { title: "Approve a discount" })]);
    expect(page).toContain("Jo can’t make Thursday");
    expect(page).not.toContain("Approve a discount");
    expect(page).toContain("1 of 2");
    expect(page).toContain("Hold to approve");
    // What it authorizes is outside the "Why" disclosure; the cost of waiting is inside it.
    expect(page.split("<details")[0]).toContain("Dispatch texts Priya one offer at $75.");
    expect(page.split("<details")[1]).toContain("The visit stays uncovered.");
    expect(page.split("<details")[0]).not.toContain("She lives nearby.");
  });

  it("asks a person to decide what no agent proposed, and never offers to approve it", () => {
    const page = focus([decision("t", { ref: { kind: "task", id: "t" as Id<"tasks"> }, authorizes: null })]);
    expect(page).not.toContain("Hold to approve");
    expect(page).toContain("Decide");
    expect(page).not.toContain("1 of");
  });
});

const visit = (id: string, hour: number, state: Visit["state"]): Visit => ({ jobId: id as Id<"jobs">, startsAt: NOW + hour * HOUR, endsAt: NOW + (hour + 2) * HOUR, customer: `Client ${id}`, place: "Austin", serviceType: "Standard clean", state, cleaner: null, crew: [], requiredCrew: 1, acceptedCrew: 0, respondBy: null });

describe("the day as a ring", () => {
  const ring = (visits: Visit[]) => renderToStaticMarkup(<TodayRing visits={visits} timezone="America/Chicago" day="today" onOpen={noop} />);
  it("counts covered visits, leaves cancelled ones out, and names the first that needs someone", () => {
    const page = ring([visit("a", 0, "accepted"), visit("b", 2, "cancelled"), visit("c", 3, "awaiting_acceptance"), visit("d", 4, "needs_coverage")]);
    expect(page).toContain("1 of 3");
    expect(page).toContain("1:00 PM needs someone");
    expect(page).toContain("1 more open");
    expect(page.match(/<button type="button" aria-label="[^"]*needs someone"/g)).toHaveLength(2);
    expect(ring([visit("a", 0, "completed")])).toContain("Everyone’s covered.");
    expect(ring([visit("a", 0, "cancelled")])).toContain("Nothing booked today.");
    expect(ring([])).toContain("Nothing booked today.");
  });
  it("keeps a mark for every visit on a full day, without houses too small to press", () => {
    const page = ring(Array.from({ length: 24 }, (_, i) => visit(`v${i}`, i / 4, "accepted")));
    expect(page).toContain("24 of 24");
    expect(page).not.toContain('aria-label="9:00 AM');
  });
});

describe("work under way", () => {
  const step = (key: string, state: RunStep["state"]): RunStep => ({ key, label: `Step ${key}`, detail: `About ${key}`, state }) as RunStep;
  it("puts the step it is on in front, moves only while something is waited for, and hands over to the trace when done", () => {
    const waiting = renderToStaticMarkup(<LiveRun steps={[step("a", "done"), step("b", "waiting"), step("c", "todo")]} />);
    expect(waiting).toContain("About b");
    expect(waiting).toContain("thread-pulse");
    expect(renderToStaticMarkup(<LiveRun steps={[step("a", "done"), step("b", "needs_you")]} />)).not.toContain("thread-pulse");
    const finished = renderToStaticMarkup(<LiveRun steps={[step("a", "done"), step("b", "done")]} />);
    expect(finished).not.toContain('aria-label="Steps"');
    // The drawing stays when the work is done: Dispatch, the last thing it did, and nothing moving.
    expect(finished).toContain('data-agent-avatar="dispatch"');
    expect(finished).toContain("About b");
    expect(finished).not.toContain("thread-pulse");
  });
});

describe("where the quotes went", () => {
  it("keeps the band's outline and says so when no quote went out", () => {
    const none = { cents: 0, count: 0 };
    const page = renderToStaticMarkup(<MoneyBand flow={{ quoted: none, booked: none, paid: none, waiting: none, period: { label: "Dec 1–14" } as never, complete: true }} />);
    expect(page).toContain("No quotes went out in this period.");
    expect(page).toContain("0 quotes");
    expect(page).not.toMatch(/NaN|still waiting/);
  });
  it("says the three figures in words and what is still waiting", () => {
    const period = { label: "Dec 1–14" } as never;
    const page = renderToStaticMarkup(<MoneyBand flow={{ quoted: { cents: 1240000, count: 31 }, booked: { cents: 820000, count: 19 }, paid: { cents: 0, count: 0 }, waiting: { cents: 420000, count: 6 }, period, complete: true }} />);
    for (const words of ["$12,400", "$8,200", "$0", "31 quotes", "$4,200 is still waiting on a yes.", "6 open quotes"]) expect(page).toContain(words);
    expect(page).not.toContain("NaN");
  });
});
