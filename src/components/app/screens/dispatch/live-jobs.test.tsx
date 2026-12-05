/**
 * Live Jobs rendered over what the real queries returned for a sample day (tests/fixtures/fieldScreens.json,
 * written by convex/fieldScreens.test.ts with FIELD_SCREENS_OUT). The list, the board and the drawer read the
 * same visits; without a map the list carries on; the drawer keeps the way in and time records from the
 * office role.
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
    for (const words of ["Progress", "Activity", "Respond to the crew's issue.", "Lena", "Office only", "Get the customer's visit link", "Each is its own record"]) expect(page, words).toContain(words);
    search = `view=board&visit=${inProgress.jobId}`;
    expect(text(html())).toContain("Respond to the crew's issue.");
  });

  it("keeps the way in from the office role", () => {
    search = `view=list&visit=${inProgress.jobId}`;
    answers["fieldOps:visit"] = { ...sample.visit, visit: { ...(sample.visit.visit as object), accessInstructions: null, instructions: null, customerAccess: null } };
    const page = text(html("office"));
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
