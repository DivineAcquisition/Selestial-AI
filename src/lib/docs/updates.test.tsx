/** The weekly updates page: which week a note is in, what it shows, and that a week's address never changes. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { WeekSection, type UpdateWeek } from "@/components/updates/week";

import { CHANGELOG, type ChangelogEntry } from "../../../convex/lib/docs/changelog";
import { entryProblems, entryRevision, publicEntry, saysLimited } from "../../../convex/lib/docs/releaseNotes";
import { isWeek, updateHref, weekOf, weeksOf, weekSummary, weekWords } from "../../../convex/lib/docs/weeks";

// Made-up notes. Nothing here is ever published.
const note = (id: string, date: string, extra: Partial<ChangelogEntry> = {}): ChangelogEntry => ({ id, date, audience: "product", title: `Note ${id}`, body: "What a person can now do.", links: [], ...extra });

describe("weeks", () => {
  test("run Monday to Sunday, across a month, a year and a leap day", () => {
    for (const [day, week] of [["2026-12-28", "2026-12-28"], ["2027-01-03", "2026-12-28"], ["2027-01-04", "2027-01-04"], ["2028-02-29", "2028-02-28"], ["2026-12-27", "2026-12-21"]]) expect(weekOf(day), day).toBe(week);
    expect([isWeek("2026-12-28"), isWeek("2026-12-29"), isWeek("2026-02-30"), isWeek("latest")]).toEqual([true, false, false, false]);
  });

  test("are named in words", () => {
    expect(["2026-12-28", "2026-12-07", "2026-11-30"].map(weekWords)).toEqual(["December 28, 2026 – January 3, 2027", "December 7–13, 2026", "November 30 – December 6, 2026"]);
  });

  test("newest first, what needs doing at the top, and no week without an update", () => {
    const weeks = weeksOf([note("old", "2026-12-01"), note("fix", "2026-12-29", { category: "fixed" }), note("act", "2026-12-28", { category: "action_required" }), note("new", "2026-12-29", { category: "new" }), note("api", "2026-12-16", { audience: "developers" })]);
    expect(weeks.map((week) => [week.week, week.entries.map((entry) => entry.id)])).toEqual([["2026-12-28", ["act", "new", "fix"]], ["2026-11-30", ["old"]]]);
    expect(weeks.map(weekSummary)).toEqual(["1 action required, 1 new, 1 fixed", "1 update"]);
  });
});

describe("a note's steps", () => {
  test("are part of its public words: changing one changes what was approved", () => {
    const plain = note("a", "2026-12-28");
    expect(entryRevision({ ...plain, steps: ["Open Sales."] })).not.toBe(entryRevision(plain));
    expect(publicEntry({ ...plain, steps: [], major: undefined })).toEqual(publicEntry(plain));
  });

  test("hold to the same rules as the rest", () => {
    expect(entryProblems(note("a", "2026-12-28", { steps: [] }))).toHaveLength(1);
    expect(entryProblems(note("a", "2026-12-28", { steps: ["Set PUBLIC_FORM_SECRET first"] }))).toHaveLength(1);
    expect(entryProblems(note("a", "2026-12-28", { category: "action_required", links: [{ label: "Open", href: "/app" }] })).join()).toContain("steps");
    expect(saysLimited(note("a", "2026-12-28", { steps: ["Join the beta."] }))).toBe(true);
  });
});

describe("the page", () => {
  const week: UpdateWeek = { week: "2026-12-28", words: weekWords("2026-12-28"), summary: "1 action required", items: [{ id: "act", revision: "0123456789abcdef", date: "2026-12-28", category: { id: "action_required", label: "Action required" }, area: "Booking", title: "Check <what> customers pay", body: "Forms take a payment.", steps: ["Open Sales.", "Publish."], who: "Owners", links: [{ label: "Open Booking rules", to: "/app/agents/sales/booking-forms?panel=rules" }] }] };

  test("shows the steps in order, who it is for and the way there, without a script", () => {
    const html = renderToStaticMarkup(<WeekSection week={week} level={1} />);
    expect(html).toMatch(/<h1[^>]*id="week-2026-12-28"/);
    expect(html).toContain('id="act" data-revision="0123456789abcdef"');
    expect(html.indexOf("What to do")).toBeLessThan(html.indexOf("Open Sales."));
    expect(html.indexOf("Open Sales.")).toBeLessThan(html.indexOf("Publish."));
    expect(html).toContain("Check &lt;what&gt; customers pay");
    expect(html).toContain('href="/app/agents/sales/booking-forms?panel=rules"');
  });

  test("every published note has an address in a week that exists", () => {
    const weeks = new Map(weeksOf(CHANGELOG).map((row) => [row.week, row.entries.map((entry) => entry.id)]));
    for (const entry of CHANGELOG.filter((row) => row.audience === "product")) {
      const [, week, id] = /^\/updates\/([\d-]+)#(.+)$/.exec(updateHref(entry))!;
      expect(weeks.get(week)).toContain(id);
    }
  });
});
