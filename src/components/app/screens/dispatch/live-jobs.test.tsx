/**
 * Live Jobs rendered over what the real queries returned for a sample day (tests/fixtures/fieldScreens.json,
 * written by convex/fieldScreens.test.ts with FIELD_SCREENS_OUT). The list, the board and the drawer read the
 * same visits; without a map the list carries on; the drawer keeps the way in and time records from the
 * office role.
 *
 * What a person does with it (choosing, moving on, closing, the keyboard, the phone's sheet) is pressed in a real browser
 * over the real functions in tests/journey/live-jobs.journey.ts.
 *
 * With VISUAL_OUT set, each screen is also written as HTML there, to be looked at with the built styles.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";
import type { MapsStatus } from "@/lib/app/maps";

type Sample = { now: number; day: { visits: { jobId: string; customer: string | null }[] }; visit: Record<string, unknown> };
const sample = JSON.parse(readFileSync(path.resolve(__dirname, "../../../../../tests/fixtures/fieldScreens.json"), "utf8")) as Sample;
const inProgress = sample.day.visits.find((v) => v.customer === "Dana Whitfield")!;

const answers: Record<string, unknown> = {
  "fieldOps:day": sample.day,
  "fieldOps:visit": sample.visit,
  "compliance:readiness": { operations: [{ key: "sms", state: "ready", blockers: [] }] },
};
let search = "";
let maps: MapsStatus = { state: "loading" };
let desktop = true;
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : answers[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/dispatch/live-jobs", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => sample.now }));
vi.mock("./live/map", async (original) => ({ ...(await original<typeof import("./live/map")>()), useMaps: () => maps, useMediaQuery: () => desktop }));

const { LiveJobsScreen } = await import("./live-jobs");

const html = (role: "owner" | "manager" | "office" = "owner") =>
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Brightside Cleaning Co.", timezone: "America/Chicago", role }}>
      <LiveJobsScreen />
    </CompanyProvider>,
  );

function keep(name: string, markup: string) {
  const out = process.env.VISUAL_OUT;
  if (out) writeFileSync(`${out}/${name}.html`, markup);
}

const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&#x27;|&rsquo;|’/g, "'").replace(/\s+/g, " ");

/** The open visit's own part of the page: the panel, from its label to its end. */
const panel = (markup: string) => markup.slice(markup.indexOf('aria-label="Visit details"'), markup.indexOf("</aside>", markup.indexOf('aria-label="Visit details"')));
/** What the first screen says before any section is chosen. */
const first = (markup: string) => text(panel(markup).slice(0, panel(markup).indexOf('role="tablist"')));

describe("Live Jobs", () => {
  it("lists every visit with its state, Quality, next step and owner, and a separate list of addresses not on the map", () => {
    search = "view=list";
    const page = text(html());
    keep("live-jobs-list", html());
    for (const words of ["Live Jobs", "Dana Whitfield", "Marcus Lee", "Priya Shah", "Sam Ortiz", "Needs attention", "Quality: Not submitted yet", "Respond to the crew's issue.", "Waiting for the offered cleaner to answer.", "Address needs attention · 1", "Not looked up yet", "What these count"]) expect(page, words).toContain(words);
    // Counts overlap and say so.
    expect(page).toContain("never added up");
  });

  it("puts each visit in the board column of its stage", () => {
    search = "view=board";
    const markup = html();
    keep("live-jobs-board", markup);
    const column = (label: string) => markup.slice(markup.indexOf(`aria-label="${label}"`), markup.indexOf("</section>", markup.indexOf(`aria-label="${label}"`)));
    expect(column("In progress")).toContain("Dana Whitfield");
    expect(column("Confirmed")).toContain("Marcus Lee");
    expect(column("Not confirmed")).toContain("Priya Shah");
  });

  it("keeps working without a map: it says why and shows the list", () => {
    search = "";
    maps = { state: "unavailable", why: "no_key" };
    const markup = html();
    keep("live-jobs-no-map", markup);
    const page = text(markup);
    expect(page).toContain("The map is not set up on this site");
    expect(page).toContain("Every visit is in the list");
    expect(page).toContain("Set NEXT_PUBLIC_GOOGLE_MAPS_API_KEY");
    expect(page).toContain("Priya Shah");
    maps = { state: "loading" };
  });

  it("opens the selected visit's drawer in any view, with the crew's issue, time and the next owner", () => {
    search = `view=list&visit=${inProgress.jobId}`;
    const markup = html();
    keep("live-jobs-drawer", markup);
    const page = text(markup);
    expect(markup).toContain('aria-label="Visit details"');
    for (const words of ["Progress", "Activity", "Respond to the crew's issue", "Lena", "Office only", "Get the customer's visit link", "Each is its own record"]) expect(page, words).toContain(words);
    search = `view=board&visit=${inProgress.jobId}`;
    expect(first(html())).toContain("Respond to the crew's issue");
  });

  it("answers the first questions before any section is chosen: who, where, when, how it stands, what is next and who is there", () => {
    search = `visit=${inProgress.jobId}`;
    const said = first(html());
    for (const words of ["Dana Whitfield", "standard, 10:00 AM to 12:00 PM", "arrive", "Crew needs an answer", "1 of 1 on site", "1 of 3 tasks", "Next action · Dispatch", "Lena reported an issue at 10:20 AM", "The back bedroom is locked", "Answer the issue", "Open the full visit", "1 of 1 accepted", "On site", "Checked in 10:05 AM", "1 of 3 tasks done"]) expect(said, words).toContain(words);
    // The way in, the customer's link and time records stay in their own sections, never on the first screen or a card.
    expect(said).not.toMatch(/Access|Instructions|Phone:|Time records|visit link/);
    expect(text(html().replace(panel(html()), ""))).not.toMatch(/Access:|Phone:/);
    // No internal id is shown as if it were a booking number.
    expect(text(panel(html()))).not.toContain(inProgress.jobId);
  });

  it("draws what was recorded and what is expected apart, with the messages under them", () => {
    search = `visit=${inProgress.jobId}`;
    const markup = panel(html());
    const line = text(markup.slice(markup.indexOf('aria-label="Timeline"')));
    const [before, after] = [line.slice(0, line.indexOf("Now")), line.slice(line.indexOf("Now"))];
    expect(before).toMatch(/Lena checked in/);
    expect(before).toMatch(/Lena reported an issue/);
    expect(before).not.toContain("by link");
    expect(after).toContain("Expected next. None of this has happened yet.");
    expect(after).toMatch(/The crew finishes and submits the visit/);
    expect(after).toMatch(/Quality reviews the work After they submit/);
    expect(after).toContain("Messages, word for word");
  });

  it("says when the open visit is hidden by a filter, or is on another day, and keeps showing it", () => {
    search = `visit=${inProgress.jobId}&status=completed`;
    expect(first(html())).toMatch(/Outside current filters\. Clear filters/);
    expect(first(html())).toContain("Dana Whitfield");
    search = `visit=${inProgress.jobId}&day=2027-03-09`;
    expect(first(html())).toMatch(/This visit is on Tue, Mar 2\. Show that day/);
  });

  it("opens an address that names no visit as unavailable, with a way out, and carries on beside it", () => {
    search = "view=list&visit=not a visit";
    const page = html();
    expect(first(page.replace("</aside>", ' role="tablist"</aside>'))).toMatch(/This visit isn't available .*may have been removed.* Close/);
    expect(text(page)).toContain("Marcus Lee");
  });

  it("keeps the way in from the office role", () => {
    search = `view=list&visit=${inProgress.jobId}`;
    answers["fieldOps:visit"] = { ...sample.visit, visit: { ...(sample.visit.visit as object), accessInstructions: null, instructions: null, customerAccess: null } };
    const page = text(html("office"));
    expect(first(html("office"))).toContain("Read the issue");
    expect(page).not.toContain("Office only");
    expect(page).not.toContain("Get the customer's visit link");
    answers["fieldOps:visit"] = sample.visit;
  });

  it("on a phone, shows the map full width and the visit as a sheet", () => {
    desktop = false;
    search = "view=list";
    const markup = html();
    keep("live-jobs-mobile-list", markup);
    expect(text(markup)).toContain("Dana Whitfield");
    expect(markup).not.toContain('aria-label="Visits"');
    desktop = true;
  });
});
