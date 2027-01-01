/** The changelog: its rules, its order, its filter, and that every note already published still reads and links as it did. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { ChangelogList, filterFor, filterFrom, type ChangelogItem } from "@/components/docs/changelog-list";

import { CHANGELOG, type ChangelogEntry } from "../../../convex/lib/docs/changelog";
import { changelogProblems, entryProblems, entryRevision, isCalendarDate, newestFirst, privateWordsIn, RELEASE_AREAS } from "../../../convex/lib/docs/releaseNotes";
import { AGENT_IDS } from "../../../convex/lib/billing/publicCatalog";

// A made-up note, for the rules only. Nothing here is ever published.
const note = (extra: Partial<ChangelogEntry> = {}): ChangelogEntry => ({ id: "2030-01-02-sample", date: "2030-01-02", audience: "product", title: "A sample note", body: "What a person can now do, and where.", links: [], ...extra });

describe("published notes", () => {
  test("every one passes the rules, with an id of its own", () => {
    expect(changelogProblems(CHANGELOG)).toEqual([]);
  });

  test("the first notes keep their ids, dates and audiences: they are addresses people have", () => {
    const first = CHANGELOG.map((entry) => `${entry.id} ${entry.date} ${entry.audience}`);
    for (const row of ["2026-12-06-docs 2026-12-06 product", "2026-12-06-developers 2026-12-06 developers", "2026-12-05-marketing 2026-12-05 product", "2026-11-25-care 2026-11-25 product"]) expect(first).toContain(row);
  });

  test("older notes stay as written: nothing was guessed onto them", () => {
    for (const entry of CHANGELOG.filter((row) => row.date <= "2026-12-06")) expect([entry.category, entry.area, entry.who]).toEqual([undefined, undefined, undefined]);
  });
});

describe("the rules", () => {
  test("a date is a real day, whatever the reader's clock", () => {
    for (const good of ["2028-02-29", "2026-12-31"]) expect(isCalendarDate(good), good).toBe(true);
    for (const bad of ["2026-02-29", "2026-13-01", "2026-04-31", "2026-4-3", "2026-12-06T00:00:00Z", "", "soon"]) expect(isCalendarDate(bad), bad).toBe(false);
  });

  test("an unknown audience, category, area or field is refused", () => {
    expect(entryProblems(note({ audience: "staff" as never }))).toHaveLength(1);
    expect(entryProblems(note({ category: "beta" as never }))).toHaveLength(1);
    expect(entryProblems(note({ area: "secret-agent" as never }))).toHaveLength(1);
    expect(entryProblems({ ...note(), evidence: "deploy 12" } as never).join(" ")).toContain("evidence");
  });

  test("links go to a guide or a page of Selestial's own", () => {
    for (const href of ["doc:docs-agent-care", "/developers", "/app/settings/notifications?x=1"]) expect(entryProblems(note({ links: [{ label: "Open", href }] })), href).toEqual([]);
    for (const href of ["https://example.com", "//example.com", "javascript:alert(1)", "#top", "mailto:a@b.co"]) expect(entryProblems(note({ links: [{ label: "Open", href }] })), href).toHaveLength(1);
  });

  test("Action required says what to do next", () => {
    expect(entryProblems(note({ category: "action_required" }))).toHaveLength(2);
    expect(entryProblems(note({ category: "action_required", steps: ["Open Settings, then Integrations, and reconnect."], links: [{ label: "Reconnect", href: "/app/settings/connected-apps" }] }))).toEqual([]);
  });

  test("private details never pass as public words", () => {
    for (const text of ["Fixed in #552", "See PR 552", "Shipped in a9418c4", "Set PUBLIC_FORM_SECRET first", "in convex/messaging.ts", "Ask maya@example.com", "Call (512) 555-0188", "terrific-avocet.convex.cloud", "TypeError in the form", "after the incident"]) expect(privateWordsIn(text), text).not.toEqual([]);
    for (const text of ["Write to support@selestial.io", "Visits from 2026-12-06 on", "Up to 1,500 credits", "A 90-day guarantee", "Dispatch proposes; a Manager approves."]) expect(privateWordsIn(text), text).toEqual([]);
  });

  test("an id used twice is caught", () => {
    expect(changelogProblems([note(), note()])).toEqual(["2030-01-02-sample: this id is used twice."]);
  });

  test("every agent has an area", () => {
    for (const agent of AGENT_IDS) expect(RELEASE_AREAS).toContain(agent);
  });
});

test("newest first, and notes of one day keep the order they are written in", () => {
  const rows = [note({ id: "b", date: "2030-01-01" }), note({ id: "c", date: "2030-01-03" }), note({ id: "a", date: "2030-01-01" }), note({ id: "d", date: "2029-12-31" })];
  expect(newestFirst(rows).map((row) => row.id)).toEqual(["c", "b", "a", "d"]);
  expect(newestFirst(newestFirst(rows))).toEqual(newestFirst(rows));
});

test("the fingerprint follows the public words and nothing else", () => {
  const one = entryRevision(note());
  expect(one).toMatch(/^[0-9a-f]{16}$/);
  expect(entryRevision({ links: [], body: note().body, title: note().title, audience: "product", date: "2030-01-02", id: note().id })).toBe(one);
  expect(entryRevision({ ...note(), evidence: "private" } as never)).toBe(one);
  expect(entryRevision(note({ body: "Different." }))).not.toBe(one);
});

describe("the filter", () => {
  const item = (id: string, audience: ChangelogItem["audience"], extra: Partial<ChangelogItem> = {}): ChangelogItem => ({ id, revision: "0".repeat(16), date: "2030-01-02", day: "January 2, 2030", audience, category: null, area: null, title: id, body: "Words.", who: null, how: null, links: [], ...extra });
  const items = [item("for-people", "product", { category: { id: "new", label: "New" }, area: "Dispatch", who: "Owners." }), item("for-developers", "developers")];

  test("reads the address, and anything it doesn't know shows everything", () => {
    expect(filterFrom("?audience=developers")).toBe("developers");
    expect(filterFrom("?audience=staff")).toBe("all");
    expect(filterFrom("")).toBe("all");
  });

  test("never hides the note a link names", () => {
    expect(filterFor("product", "for-developers", items)).toBe("all");
    expect(filterFor("product", "for-people", items)).toBe("product");
    expect(filterFor("developers", "gone", items)).toBe("developers");
  });

  test("the page is served with every note, its anchor and its fingerprint", () => {
    const html = renderToStaticMarkup(<ChangelogList items={items} />);
    for (const id of ["for-people", "for-developers"]) expect(html).toContain(`<li id="${id}" data-revision="0000000000000000"`);
    expect(html).not.toMatch(/ hidden(=|>)/);
    expect(html).toContain("Who it’s for:");
    expect(html).toContain('aria-pressed="true"');
  });

  test("with nothing shipped it says so", () => {
    expect(renderToStaticMarkup(<ChangelogList items={[]} />)).toContain("Nothing has shipped here yet");
  });
});
