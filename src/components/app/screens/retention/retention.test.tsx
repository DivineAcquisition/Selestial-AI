/**
 * Retention's pages (docs/retention/02-pages.md), drawn from the test backend's own answers
 * (tests/fixtures/retentionScreens.json, written by convex/retentionScreens.test.ts): who is on the list and what each row's
 * press is for each role, that nothing the pages held before was lost, and what an empty one says.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";

import fixture from "../../../../../tests/fixtures/retentionScreens.json";

type Answer = unknown | ((args: Record<string, string>) => unknown);
let answers: Record<string, Answer> = {};
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const answer = args === "skip" ? undefined : answers[getFunctionName(ref)];
    return typeof answer === "function" ? (answer as (args: unknown) => unknown)(args) : answer;
  },
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/retention", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams("") }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => fixture.now }));

const { RetentionHome, lookAfter, figureOf } = await import("./home");
const { RetentionAttentionScreen } = await import("./attention");
const { RetentionContinuityScreen } = await import("./continuity");
const { RetentionReengagementScreen } = await import("./reengagement");
const { RetentionRecoveryScreen } = await import("./recovery");
const { plainDates } = await import("./shared");

const overview = fixture.overview as never as Parameters<typeof RetentionHome>[0]["overview"];
const html = (node: React.ReactNode, role: Role = "owner") => renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Harbor Clean Co.", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
const words = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
const home = (over: Partial<typeof overview> = {}, role: Role = "owner") => words(html(<RetentionHome overview={{ ...overview, ...over }} now={fixture.now} onOpen={() => undefined} />, role));

beforeEach(() => {
  answers = {
    "retentionAgent:signals": fixture.signals,
    "retentionAgent:continuity": fixture.continuity,
    "retentionAgent:reengagement": fixture.reengagement,
    "retentionAgent:outcomes": fixture.outcomes,
    "retentionAgent:cases": ({ view }: Record<string, string>) => (fixture.cases as Record<string, unknown>)[view!],
  };
});

describe("Retention's home", () => {
  it("lists everyone who waits on a person once, in the client's own words, with small pills to narrow it", () => {
    const page = home();
    expect(page).toContain("5 clients to look after.");
    const order = ["Lee Chen “Your cleaner broke a lamp in the hallway.”", "Hannah Morales “Lovely crew, but the shower was not cleaned.”", "Lakeview Dental Group No decision-maker", "Sam Okafor Recurring plan with no next visit", "Marcus Reed Paid, with no service scheduled"].map((row) => page.indexOf(row));
    expect(order.every((at) => at > 0), JSON.stringify(order)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(page).toMatch(/Everyone 5 Put right 2 Keep on schedule 2 Renew 1/);
    // The signal that already has a case isn't said twice.
    expect(lookAfter(overview, fixture.signals as never)).toHaveLength(5);
  });

  it("gives each row the one press its case waits for, and only to the people who may", () => {
    expect(home()).toMatch(/Take over.*Set pay.*Open.*Follow up.*Follow up/);
    // Only the Owner sets a crew's pay; a manager opens the case.
    const manager = home({}, "manager");
    expect(manager).toContain("Take over");
    expect(manager).not.toContain("Set pay");
    expect(manager).toContain("Follow up");
    // The office reads what the records show; deciding on it is a manager's.
    const office = home({}, "office");
    expect(office).toContain("Sam Okafor");
    expect(office).not.toContain("Follow up");
    expect(office).not.toContain("Nothing needed");
  });

  it("keeps a late commitment that is still being worked on the list, and says it is overdue", () => {
    const late = { ...overview.working.find((card) => card.customer === "Priya Nair")!, status: "action_underway" as const, overdue: true, dueAt: fixture.now - 86_400_000 };
    const page = home({ overdue: [late], counts: { ...overview.counts, overdue: 1 } });
    expect(page).toContain("6 clients to look after.");
    expect(page).toMatch(/Priya Nair .*overdue: /);
  });

  it("says what is behind every other part, and flags what is missing", () => {
    const page = home();
    for (const link of ["Recovery 1 under way", "First visits 3 asked", "Plans and renewals 3", "Ask back 1", "How cases ended 4", "The numbers", "Set up 2 to look at"]) expect(page).toContain(link);
  });

  it("never reads nothing waiting as everyone being happy, and says when it is paused", () => {
    answers["retentionAgent:signals"] = [];
    const clear = home({ needsOwner: [], working: [], overdue: [], counts: { ...overview.counts, needsOwner: 0, working: 0, open: 0 } });
    expect(clear).toContain("Nobody is waiting on you.");
    expect(clear).toContain("It does not mean every customer is satisfied.");
    expect(home({ paused: true })).toContain("Retention is paused. It reads nothing and sends nothing");
  });

  it("draws a case from a server that doesn't send its press yet, as one to open", () => {
    const older = overview.needsOwner.map((card) => ({ ...card, said: undefined, press: undefined })) as never;
    const page = home({ needsOwner: older });
    expect(page).toContain("Lee Chen A person authorized to handle");
    expect(page).not.toContain("Take over");
  });

  it("never shows a figure the records can't give", () => {
    const measures = fixture.outcomes.measures as never as Parameters<typeof figureOf>[0][];
    expect(Object.fromEntries(measures.map((measure) => [measure.key, figureOf(measure)]))).toMatchObject({ recurring_cohorts: null });
    expect(measures.map(figureOf).filter(Boolean)).toEqual(["5.9 days", "0 of 7", "$40"]);
  });
});

describe("Retention's other pages", () => {
  it("Needs Attention: the cases, what the records show, and what already has a case", () => {
    const page = words(html(<RetentionAttentionScreen />));
    expect(page).toContain("3 cases wait on a person.");
    expect(page).toContain("From the records 2");
    expect(page).toContain("Already in a case 1");
    expect(page).toContain("Nothing here is a risk score");
  });

  it("Recovery: each case with where it stands, its kind and its property", () => {
    const page = words(html(<RetentionRecoveryScreen />));
    expect(page).toContain("3 concerns still open.");
    expect(page).toContain("Service recovery · 418 Alder St");
    for (const status of ["Needs attention", "Waiting on customer", "Monitoring recovery"]) expect(page).toContain(status);
  });

  it("Plans and renewals: service beside billing, the mismatch with its press, dates in words", () => {
    const page = words(html(<RetentionContinuityScreen />));
    expect(page).toContain("1 plan doesn’t match the records.");
    expect(page).toContain("Next visit: none booked");
    expect(page).toContain("Not paused by a service pause.");
    expect(page).toContain("pausing one never pauses the other");
    expect(page).toContain("notice due by Mar 27, 2027");
    expect(page).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(page).toContain("What these checks cannot see");
    // Changing a plan is a manager's.
    expect(words(html(<RetentionContinuityScreen />, "office"))).not.toContain("Customer link");
  });

  it("Re-engagement: who may be asked and why they left, with no message for someone who may not", () => {
    expect(words(html(<RetentionReengagementScreen />))).toMatch(/1 former client you could ask back\..*Left: “Moving, back in spring\.”.*Write to them/);
    answers["retentionAgent:reengagement"] = { ...fixture.reengagement, candidates: fixture.reengagement.candidates.map((row) => ({ ...row, eligible: false, why: "No marketing permission is on record." })) };
    const refused = words(html(<RetentionReengagementScreen />));
    expect(refused).toContain("Nobody to ask back right now.");
    expect(refused).toContain("No marketing permission is on record.");
    expect(refused).not.toContain("Write to them");
  });

  it("says a date the way a person does, and leaves anything else alone", () => {
    expect(plainDates("Renews automatically 2027-04-26, by 2027-03-27.")).toBe("Renews automatically Apr 26, 2027, by Mar 27, 2027.");
    expect(plainDates("INV-1001 and 2 of 5")).toBe("INV-1001 and 2 of 5");
  });
});
