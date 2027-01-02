/**
 * Buildings: the week, one building, its parts and one shift (docs/commercial/04-pages.md), drawn from what the test backend
 * answered (tests/fixtures/buildingScreens.json, convex/buildingScreens.test.ts). Each says one thing first, never calls an offer
 * cover, and shows a person only what they may read and press.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";
import { boardSays, buildingSays, hours, night, rowSays, shiftSays, why, whyNot, type Board, type Story } from "@/lib/app/building-words";

import fixture from "../../../../tests/fixtures/buildingScreens.json";

type Moment = { now: number; board: Board; views: Record<string, unknown>; work: Record<string, Story>; replacements: Record<string, never>; happened: Record<string, unknown>; inspections: Record<string, unknown> };
const records = fixture as unknown as { at: Record<string, Moment>; shared: Record<string, unknown>; sharedOffice: Record<string, unknown>; customerId: string; propertyId: string; jobId: string };
let search = "";
let now = records.at.yes!.now;
let answers: Record<string, unknown> = {};

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    const found = answers[getFunctionName(ref)];
    return typeof found === "function" ? (found as (args: unknown) => unknown)(args) : found;
  },
  useMutation: () => async () => undefined,
  useAction: () => async () => undefined,
  useConvex: () => ({}),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/buildings", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => now }));

const { BuildingsScreen, shiftToShow } = await import("./front");
const { ContractsScreen } = await import("./contracts");
const { ClientProfileScreen } = await import("../clients/profile");
const { SupervisorBuilding } = await import("../supervisor");
const { stopsOf, trailOf } = await import("./shift");

type Args = { propertyId: string; jobId: string };
function at(name: string, more: Record<string, unknown> = {}) {
  const moment = records.at[name]!;
  now = moment.now;
  answers = {
    ...(name === "office" ? records.sharedOffice : records.shared),
    "commercialFacilities:board": moment.board,
    "commercialFacilities:view": (args: Args) => moment.views[args.propertyId],
    "commercialFacilities:work": (args: Args) => moment.work[args.jobId],
    "commercialFacilities:replacements": (args: Args) => moment.replacements[args.jobId] ?? null,
    "commercialFacilities:happened": (args: Args) => moment.happened[args.propertyId],
    "commercialInspections:forProperty": (args: Args) => moment.inspections[args.propertyId],
    "quality:forProperty": { open: [], recent: [], standard: null },
    "clientCare:forRecord": { rows: [], open: 0, paused: false },
    "companyAgreements:forRecord": [],
    "commercialContracts:month": { days: [{ date: "2026-12-14", jobId: "j1", planned: false, exception: null, minutes: 120, tasks: [{ id: "trash", label: "Empty trash", state: "open" }, { id: "floors", label: "Detail floors", state: "open" }] }, { date: "2027-01-22", jobId: null, planned: true, exception: null, minutes: 120, tasks: [{ id: "trash", label: "Empty trash", state: "open" }] }], made: true },
    ...more,
  };
  return moment;
}
type Role = "owner" | "manager" | "office";
function page(node: React.ReactNode, query = "", role: Role = "owner", supervisor?: true) {
  search = query;
  return renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Harbor Clean Co.", timezone: "America/Chicago", role, ...(supervisor ? { supervisor } : {}) }}>{node}</CompanyProvider>);
}
const building = (query = "", role: Role = "owner") => page(<ClientProfileScreen customerId={records.customerId} tab="properties" propertyId={records.propertyId} />, query, role);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const title = (html: string) => text(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? "");
/** What the page finds today, said under its fixed name. */
const says = (html: string) => text(/<p data-page-says[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "").trim();
const fill = `part=shifts&shift=${records.jobId}`;

describe("the week of buildings", () => {
  it("says what waits for a person first, and names who was asked elsewhere", () => {
    at("yes");
    const html = page(<BuildingsScreen />);
    expect(title(html)).toBe("Buildings");
    expect(says(html)).toBe("Dispatch needs one yes.");
    const words = text(html);
    expect(words).toContain("Northwind HQ Needs your yes");
    expect(words).toContain("Harbor Clinic Asked Ana, waiting");
    expect(words).toContain("Pulse Gym All covered");
    // A press on a phone opens the building's own page.
    expect(html).toContain(`/properties/${records.propertyId}"`);
  });

  it("has a headline for every week there can be", () => {
    const { board } = at("yes");
    const says = (name: string) => boardSays(records.at[name]!.board.rows, records.at[name]!.board.days);
    expect(says("several")).toBe("3 need your yes.");
    expect(says("waiting")).toBe("Dispatch is waiting on 4 answers.");
    expect(says("covered")).toBe("Every shift is covered.");
    expect(says("nobody")).toBe("One shift needs you.");
    expect(boardSays(board.rows.map((row) => ({ ...row, week: [] })), board.days)).toBe("No shifts this week.");
    const only = (state: string, people = 1) => board.rows.slice(0, 1).map((row) => ({ ...row, week: row.week.slice(0, 1).map((shift) => ({ ...shift, state: state as "waiting", people: Array.from({ length: people }, (_, i) => ({ cleanerId: `${i}` as never, name: ["Ivy Chen", "Jo Park"][i]!, stage: "offered" as const })) })) }));
    expect(boardSays(only("waiting"), board.days)).toBe("Dispatch is waiting on Ivy.");
    expect(boardSays(only("waiting", 2), board.days)).toBe("Dispatch is waiting on Ivy and Jo.");
    expect(boardSays(only("looking"), board.days)).toBe("Dispatch is filling one shift.");
    expect(boardSays(only("later"), board.days)).toBe("Every shift asked for is covered.");
  });

  it("names each pick when several wait, and asks nobody who can't say yes", () => {
    const { board, now: when } = at("several");
    const northwind = board.rows.find((row) => row.name === "Northwind HQ")!;
    expect(rowSays(northwind, board.days, when, { alone: false, mayDecide: true })).toEqual({ say: "Mia for Wednesday", need: true, working: true });
    expect(rowSays(northwind, board.days, when, { alone: false, mayDecide: false }).say).toBe("Needs a yes");
    at("office");
    expect(text(page(<BuildingsScreen />, "", "office"))).toContain("Needs a yes 1");
  });

  it("keeps the client, the next shift, who answers for it and the crew in the list, and the week by day", () => {
    at("yes");
    const list = text(page(<BuildingsScreen />, "view=list"));
    expect(list).toContain("5 buildings.");
    expect(list).toContain("Northwind Offices, Chicago");
    expect(list).toContain("Tonight, 6 to 8 PM");
    expect(list).toContain("Dana Cruz 2 regulars");
    expect(list).toContain("Nobody answers for it");
    const week = page(<BuildingsScreen />, "view=week");
    expect(week).toContain("Northwind HQ, Wed, Dec 16, 6:00 PM to 8:00 PM: Lena Voss on it: 1 place open");
    expect(week).toContain("Northwind HQ, Fri, Dec 18, 6:00 PM to 8:00 PM: nobody on it: 2 asked, no answer yet");
    expect(week).toContain(`?part=shifts&amp;shift=${records.jobId}"`);
  });

  it("explains a plan that leaves buildings out, and how the first one starts", () => {
    at("yes", { "commercialFacilities:board": { allowed: false, why: "Building crews aren't part of the Launch plan." } });
    const locked = page(<BuildingsScreen />);
    expect(text(locked)).toContain("Building crews aren't part of the Launch plan. Your visits and their crews stay as they are.");
    expect(locked).toContain("/app/settings/billing?tab=plan");
    expect(page(<BuildingsScreen />, "", "manager")).not.toContain("See plans");
    at("yes", { "commercialFacilities:board": { ...records.at.yes!.board, rows: [] } });
    expect(says(page(<BuildingsScreen />))).toBe("Add your first building.");
  });
});

describe("one building", () => {
  it("opens on the shift that waits for a yes, with its steps and a door to every part", () => {
    at("yes");
    const html = building();
    const words = text(html);
    expect(title(html)).toBe("Dispatch needs one yes.");
    expect(words).toContain("Mia can take Wednesday, 6 to 8 PM");
    expect(words).toMatch(/Theo is out.*10 checked.*Picked Mia.*Your yes.*Covered/);
    expect(words).toContain("Hold to ask Mia");
    expect(words).toContain("Backup here Free then Has the skills $44");
    expect(words).toContain("Asked Nia and Omar for Friday They have until 10:05 AM");
    for (const part of ["shifts", "crew", "work", "access", "checks", "contract", "client", "details"]) expect(html).toContain(`?part=${part}"`);
    expect(html).not.toContain('aria-label="Client sections"');
  });

  it("says whose turn it is at every step", () => {
    const heading = (name: string) => {
      at(name);
      return title(building());
    };
    expect(heading("waiting")).toBe("Waiting on Mia.");
    expect(heading("covered")).toBe("Nothing needs you here.");
    expect(heading("nobody")).toBe("Nobody can take Wednesday.");
    expect(heading("tonight")).toBe("Lena and Theo are in.");
    expect(heading("several")).toBe("Dispatch needs one yes.");
    at("nobody");
    const nobody = text(building());
    expect(nobody).toMatch(/Mia said no.*Omar never answered.*Your call/);
    expect(nobody).toContain("Lena is still coming.");
    expect(nobody).toContain("Move the visit");
    expect(nobody).toContain("Recruiter is looking for someone");
    at("tonight");
    expect(text(building())).toMatch(/Lena, 5:58.*Theo, 6:04.*1\/3 Tasks done.*Finished/);
  });

  it("gives the office the whole story and none of the presses or the pay", () => {
    at("office");
    const html = building("", "office");
    const words = text(html);
    expect(words).toContain("With an Owner or Manager");
    expect(words).toContain("Their yes");
    expect(words).toContain("An Owner or Manager says yes. You’ll see it change here.");
    expect(html).not.toContain("Hold to ask");
    expect(words).not.toContain("$44");
    const shift = text(building(fill, "office"));
    expect(shift).not.toContain("Sick today");
    expect(shift).not.toMatch(/ask someone else|Lena can’t come|Who could take it/i);
    for (const part of ["shifts", "crew", "work", "access", "checks", "client", "details"]) expect(text(building(`part=${part}`, "office")), part).not.toMatch(/Change the crew|Change the tasks|Add a closed day|Show it|Check it|Only Owners and Managers see this/);
  });

  it("keeps every fact and control behind the doors", () => {
    at("yes");
    const parts: Record<string, string[]> = {
      shifts: ["Coming up 5", "Mia can take it", "Asked Nia and Omar", "Closed days", "Christmas", "How Dispatch works", "Asks you first", "Tells Dana if it’s short", "4 hours before", "Book a visit"],
      crew: ["Dispatch asks Lena and Theo first.", "Regulars", "Backups Mia and Rosa", "Rosa is skipped for now", "Everyone here needs floor care", "Change the crew"],
      work: ["3 tasks tonight.", "They’re closed on Friday, December 25", "“Detail floors” lost its day", "All 6 tasks", "Lobby doors first", "First Friday of each quarter", "Monthly and quarterly work", "Change the tasks"],
      access: ["Sign in at the front desk.", "Codes and keys", "Hidden", "Lena and Theo have it for tonight", "Stay out of the server room", "Behind the building", "Closet by the freight elevator", "Their floor machine, our vacuum"],
      checks: ["Nothing is waiting for a check.", "Fri, Dec 11", "Check it", "Wed, Dec 9 Passed"],
      contract: ["$2,000 a month, until March 31.", "Selestial reminds you and renews nothing.", "Decide about renewing", "Open the contract", "Reminds you until you decide", "3× a week (Mon, Wed, Fri), 6:00 PM", "6 tasks promised"],
      client: ["Call Carla first.", "Facility manager, (312) 555-0148", "Sam Okafor", "Gets the bills", "Dana answers for it", "Told 4 hours before if a shift is short", "Care has nothing open here", "Open the client"],
      details: ["18,500 square feet.", "Office", "Mon, Wed and Fri", "6 PM and 10 PM", "Start on the third floor.", "No scented products.", "Renewal talk in January.", "Floor plans", "Quality here", "Agents on it"],
      history: ["Dispatch picked Mia for Wednesday", "Theo can't come Wednesday", "Dispatch asked Nia and Omar for Friday", "Dana checked Dec 9's visit", "Open it"],
    };
    for (const [part, words] of Object.entries(parts)) {
      const html = text(building(`part=${part}`));
      for (const word of words) expect(html, part).toContain(word);
    }
  });

  it("lists what a check found and who puts it right, and lets the office only read it", () => {
    const found = records.at.yes!.inspections[records.propertyId] as { visits: object[] };
    const due = { ...found, visits: [{ ...found.visits[0]!, due: true, inspection: null }, { jobId: "v2", startsAt: records.at.yes!.now - 9 * 86_400_000, status: "completed", due: false, inspection: { status: "complete", issues: [{ label: "Clean restrooms", note: "Mirror streaked" }], corrective: { owner: "Dana Cruz", dueAt: records.at.yes!.now + 86_400_000, caseId: "case_1", open: true } } }] };
    at("yes", { "commercialInspections:forProperty": due });
    const words = text(building("part=checks"));
    expect(words).toContain("Quality has one visit for you.");
    expect(words).toMatch(/Did Friday, December 11 pass\?.*3\/3 The crew marked done.*Your check.*Closed/);
    expect(words).toContain("1 issue, being put right");
    expect(text(building())).toContain("Fri’s visit is ready to check");
    at("yes", { "commercialInspections:forProperty": { ...due, canManage: false } });
    const read = building("part=checks", "office");
    expect(text(read)).toContain("1 visit to check.");
    expect(read).not.toMatch(/>Pass<|Check it|Finish</);
  });

  it("never shows a code until it is asked for", () => {
    at("yes");
    for (const part of ["access", "details", "shifts"]) expect(building(`part=${part}`)).not.toContain("Code 0000");
    expect(building()).not.toContain("Code 0000");
  });

  it("opens one shift to everything that happened on it, and everyone who could take it", () => {
    at("yes");
    const words = text(building(fill));
    expect(words).toContain("Dispatch picked Mia.");
    expect(words).toMatch(/Theo can’t come Sick today 8:40 AM Checked 10 cleaners 8:40 AM Picked Mia Backup here, free then, \$44 8:40 AM Your yes Decide by 8:40 AM tomorrow Now Text Mia 20 minutes to answer Next/);
    expect(words).toContain("Or ask someone else");
    expect(words).toContain("Omar Diaz Free then, has the skills. $44 Ask");
    expect(words).toContain("Rosa Mendez Needs floor care");
    expect(words).toContain("And 5 more who can’t.");
    expect(words).toContain("Lena can’t come");
    // An address that names no shift here still opens the list.
    expect(text(building("part=shifts&shift=gone"))).toContain("Closed days");
  });

  it("explains the plan where it leaves crews out, and keeps the visits and notes", () => {
    at("yes", { "commercialFacilities:view": { allowed: false, why: "Building crews and shift coverage isn't part of the Launch plan." } });
    const words = text(building());
    expect(words).toContain("isn't part of the Launch plan. The visits below and their crews stay as they are.");
    for (const kept of ["Coming up", "Done", "Codes and keys", "Behind the building", "18,500 sq ft", "Start on the third floor.", "Quality here"]) expect(words).toContain(kept);
  });

  it("gives a Supervisor the running of it, without the client, prices or codes", () => {
    at("supervisor");
    const open = (query = "") => text(page(<SupervisorBuilding customerId={records.customerId} propertyId={records.propertyId as never} />, query, "office", true));
    expect(open()).toContain("Hold to ask Mia");
    expect(open()).not.toContain("Book a visit");
    // Lost monthly work is the office's to decide, so it isn't counted for a Supervisor.
    at("supervisor", { "commercialContracts:forSetup": { ...(records.shared["commercialContracts:forSetup"] as object), role: "office" } });
    expect(open()).not.toMatch(/Tasks \d/);
    at("supervisor");
    expect(open("part=crew")).toContain("Change the crew");
    expect(open("part=access")).toContain("Stay out of the server room");
    for (const part of ["", "part=shifts", "part=access", "part=contract", "part=client", "part=details", fill]) expect(open(part), part).not.toMatch(/\$\d|Codes and keys|Open the client|Open the contract|Open the visit|Renewal talk/);
  });
});

describe("the words for a shift", () => {
  const zone = "America/Chicago";
  const story = (name = "yes") => records.at[name]!.work[records.jobId]!;
  it("reads hours and days as people say them", () => {
    const six = Date.UTC(2026, 11, 15, 0);
    expect(hours({ startsAt: six, endsAt: six + 2 * 3_600_000 }, zone)).toBe("6 to 8 PM");
    expect(hours({ startsAt: six + 3 * 3_600_000, endsAt: six + 6 * 3_600_000 }, zone)).toBe("9 PM to 12 AM");
    expect(night(six, records.at.yes!.now, zone)).toBe("tonight");
    expect(night(six + 2 * 86_400_000, records.at.yes!.now, zone)).toBe("Wednesday");
  });

  it("never says covered while a place is open, or that something happens when it is off", () => {
    const covered = { ...story("covered"), out: [] };
    const labels = (row: Story) => stopsOf(row, { now, mayDecide: true, checked: 10 }).map((stop) => stop.label);
    expect(labels(covered)).toEqual(["Reminds the crew", "They check in", "They finish", "Quality looks"]);
    expect(labels({ ...covered, next: { remindsAt: null, quality: false } })).toEqual(["They check in", "They finish"]);
    expect(shiftSays({ ...covered, next: { remindsAt: null, quality: false } }, now, true).title).toBe("Wednesday is covered");
    // Two places open: one yes leaves one more to fill.
    expect(labels({ ...story(), open: 2, offersOut: 0 }).at(-1)).toBe("1 more to fill");
    expect(stopsOf(story("waiting"), { now, mayDecide: true, checked: 10 }).at(-1)).toMatchObject({ label: "Covered", at: "next" });
    expect(labels(story("covered"))).toEqual(["Theo is out", "Dana asked", "Mia said yes", "Covered"]);
    expect(buildingSays(story("covered"), now, 0)).toBe("Mia said yes.");
    expect(buildingSays(null, now, 0)).toBe("Nothing booked here.");
  });

  it("tells who was asked and what they said, in order", () => {
    now = records.at.nobody!.now;
    expect(trailOf(story("nobody"), { now, mayDecide: true, found: null }).map((item) => item.text)).toEqual(["Theo can’t come", "Asked Mia", "Mia said no", "Asked Omar", "Omar never answered", "Your call"]);
  });

  it("shows the shift that needs a person before one tonight that doesn't, and never one that is over first", () => {
    const row = (state: string, startsAt: number) => ({ state: state as "done", startsAt });
    expect(shiftToShow([row("covered", 1), row("needs_yes", 9)])).toMatchObject({ startsAt: 9 });
    expect(shiftToShow([row("done", 1), row("later", 2), row("covered", 3)])).toMatchObject({ startsAt: 3 });
    expect(shiftToShow([row("waiting", 5), row("under_way", 6)])).toMatchObject({ startsAt: 6 });
    expect(shiftToShow([])).toBeNull();
  });

  it("says why someone fits, or can't go, in a few words", () => {
    const reasons = ["is on this building's regular crew", "is free then", "works in 60602", "has taken 1 visit for this customer before", "has 2 other visits that day"];
    expect(why({ reasons } as never)).toEqual(["Regular here", "Free then", "1 visit for them before", "2 other visits that day", "Works in 60602"]);
    expect(whyNot("does not have a skill the job needs: floor care")).toBe("Needs floor care");
    expect(whyNot("has time off then")).toBe("Has time off then");
  });
});

describe("contracts", () => {
  const list = records.shared["commercialBilling:contracts"] as { rows: { renewal: object }[] };
  it("asks for the one to decide first, and only of someone who may", () => {
    const soon = { ...list, rows: [{ ...list.rows[0]!, renewal: { ...list.rows[0]!.renewal, endsOn: "2027-03-01", daysLeft: 77 } }] };
    at("yes", { "commercialBilling:contracts": soon });
    const words = text(page(<ContractsScreen />));
    expect(words).toContain("Retention needs one answer.");
    expect(words).toContain("Northwind Offices ends March 1. Renew it? $2,000 a month. Nothing renews by itself.");
    expect(page(<ContractsScreen />, "", "office")).not.toContain(">Decide<");
    at("yes");
    expect(text(page(<ContractsScreen />))).toContain("Ends Mar 31 107 days left");
  });
});
