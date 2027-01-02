/**
 * Cleaners as pages that answer one question first (docs/cleaners/03-pages.md): the directory's shelves, the week, one
 * person's doors and the onboarding track. Each keeps what the page had, one press away, and shows each role only its own.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

import { answers as fixture } from "../../../../tests/visual/app-fixture";
import { profileAnswers } from "../../../../tests/visual/profile-fixture";

const NOW = Date.UTC(2026, 11, 14, 15);
let search = "";
let answers: Record<string, unknown> = {};
let paged: { results: unknown[]; status: string } = { results: [], status: "LoadingFirstPage" };

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : answers[getFunctionName(ref)]),
  usePaginatedQuery: () => ({ ...paged, loadMore: () => undefined }),
  useMutation: () => async () => undefined,
  useConvex: () => ({}),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/cleaners", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => NOW }));

const { CleanersScreen } = await import("./directory");
const { CleanerProfileScreen } = await import("./profile-screen");
const { OnboardingHome } = await import("./onboarding-home");
const { CrewsScreen } = await import("./crews");
const { missingWords } = await import("./shelves");
const { waysIn, standing } = await import("./person");

type Role = "owner" | "manager" | "office";
function page(node: React.ReactNode, query = "", role: Role = "owner") {
  search = query;
  return renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Harbor Clean Co.", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
}
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const title = (html: string) => text(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? "").trim();
/** What the page finds today, said under its fixed name. */
const says = (html: string) => text(/<p data-page-says[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "").trim();
const profile = profileAnswers(NOW)["cleanerProfile:profile"] as Parameters<typeof waysIn>[0];

describe("the directory", () => {
  it("answers how many can work, then puts everyone on a shelf with the one thing missing", () => {
    answers = fixture;
    const html = page(<CleanersScreen />);
    expect(title(html)).toBe("Cleaners");
    expect(says(html)).toBe("6 can work.");
    const words = text(html);
    expect(words).toContain("Ready 6");
    expect(words).toContain("Almost 2");
    expect(words).toContain("Needs background check and 2 more");
    expect(words).toContain("1 paused");
    // Everything the page had is still reachable: views, filters, the menu, what needs a person, former cleaners.
    for (const kept of ["Week", "Table", "Filters", "Skill or area", "Former cleaners are kept with their history.", "Dee Morgan can't take visits yet"]) expect(words).toContain(kept);
  });

  it("says who is free on the chosen day in the week, counting only people who can be offered work", () => {
    answers = fixture;
    const html = page(<CleanersScreen />, "view=week");
    // Dee has the hours but isn't ready: shown, never counted.
    expect(title(html)).toBe("Cleaners");
    expect(says(html)).toBe("2 are free today.");
    expect(html).toContain("Not ready yet");
    expect(html.match(/data-day-state=/g)).toHaveLength(49);
    expect(html).toContain('data-day-state="clash"');
    expect(html).toContain("Thursday: working, 9:00 AM to 1:00 PM");
    expect(text(html)).toContain("Jo has a clash on Thursday Bea, Lena and Mia are free then.");
  });

  it("puts what is missing in a few words", () => {
    const row = { readiness: { state: "blocked", blockers: ["Background check"], nextStep: null }, stage: null };
    expect(missingWords(row as never)).toBe("Needs background check");
    expect(missingWords({ ...row, readiness: { ...row.readiness, blockers: ["ID photo", "Agreement"] } } as never)).toBe("Needs ID photo and 1 more");
  });
});

describe("one cleaner", () => {
  it("says whether they can work, what to fix first, and has a door to every part of the record", () => {
    answers = { ...fixture, ...profileAnswers(NOW) };
    const html = page(<CleanerProfileScreen cleanerId="cleanerjo1" section="overview" />);
    expect(title(html)).toBe("Jo Park: Ready to work.");
    expect(text(html)).toContain("Two visits overlap on Thursday");
    for (const section of ["availability", "onboarding", "skills", "pay", "performance", "activity"]) expect(html).toContain(`href="/app/cleaners/cleanerjo1/${section}"`.replace("cleanerjo1", profile.cleanerId as string));
    expect(html).toContain("All details");
  });

  it("gives each role only its own doors: pay is the Owner's, performance the managers'", () => {
    const ids = (viewer: { manager: boolean; owner: boolean }) => waysIn({ ...profile, viewer: { ...profile.viewer, ...viewer } }).map((way) => way.id);
    expect(ids({ manager: true, owner: true })).toEqual(["availability", "onboarding", "skills", "pay", "performance", "activity"]);
    expect(ids({ manager: true, owner: false })).not.toContain("pay");
    expect(ids({ manager: false, owner: false })).toEqual(["availability", "onboarding", "skills", "activity"]);
  });

  it("never says ready when they aren't", () => {
    const not = { ...profile, readiness: { ...profile.readiness, state: "blocked" as const } };
    expect(standing(profile)).toBe("Ready to work.");
    expect(standing(not)).toBe("Can’t work yet.");
    expect(standing({ ...profile, status: "paused" })).toBe("Taking a break.");
    expect(standing({ ...not, status: "onboarding" })).toBe("Almost there.");
  });

  it("opens a part with its name and the way back to the person", () => {
    answers = { ...fixture, ...profileAnswers(NOW) };
    const html = page(<CleanerProfileScreen cleanerId="cleanerjo1" section="availability" />);
    expect(title(html)).toBe("Schedule");
    expect(html).toContain('href="/app/cleaners/cleanerjo1"');
    expect(text(html)).toContain("Weekly hours");
  });
});

describe("onboarding", () => {
  it("counts who waits on the office, and gives each person their steps and one button", () => {
    answers = fixture;
    const html = page(<OnboardingHome />);
    expect(title(html)).toBe("Onboarding");
    expect(says(html)).toBe("2 are waiting on you.");
    expect(html.match(/aria-label="Their steps"/g)).toHaveLength(5);
    for (const button of ["Review Dee Morgan", "Make Theo James active", "Remind Chris Lee", "Remind Priya Nair"]) expect(html).toContain(`aria-label="${button}"`);
    expect(text(html)).toContain("Background check: waiting for you to check");
  });

  it("offers making someone active to managers only", () => {
    answers = fixture;
    expect(page(<OnboardingHome />, "", "office")).not.toContain("Make Theo James active");
  });
});

describe("the crew builder's jobs", () => {
  const job = (index: number, openPlaces: number) => ({ jobId: `j${index}`, customer: `Client ${index}`, serviceType: "standard", startsAt: NOW + index * 60_000, requiredCrew: 1, acceptedCrew: 1 - openPlaces, offersOut: 0, openPlaces });
  const builder = (results: unknown[], status: string) => {
    answers = { "crews:list": [] };
    paged = { results, status };
    return text(page(<CrewsScreen />));
  };
  const ALL_STAFFED = "Every scheduled job in the next two weeks has the cleaners it needs.";
  const staffed = Array.from({ length: 200 }, (_, index) => job(index + 1, 0));

  it("says every job is staffed only when every job was read", () => {
    for (const status of ["LoadingFirstPage", "CanLoadMore", "LoadingMore"]) expect(builder(staffed, status), status).not.toContain(ALL_STAFFED);
    expect(builder(staffed, "CanLoadMore")).toContain("Still checking the later jobs.");
    expect(builder(staffed, "Exhausted")).toContain(ALL_STAFFED);
    const found = builder([...staffed, job(201, 1)], "Exhausted");
    expect(found).toContain("Client 201");
    expect(found).not.toContain(ALL_STAFFED);
  });

  it("stops at enough open jobs, says later ones aren't checked, and offers to check them", () => {
    const open = Array.from({ length: 30 }, (_, index) => job(index + 1, 1));
    const words = builder(open, "CanLoadMore");
    expect(words).toContain("These are the first 30 jobs with open places. Later jobs aren’t checked yet.");
    expect(words).toContain("Check later jobs");
    expect(builder(open, "Exhausted")).not.toContain("Check later jobs");
  });
});
