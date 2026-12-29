/**
 * What's new in Help & Support: what counts as new, for whom, and that it stays one person's own in one company.
 * The notes here are made up, put in the list for a test and taken out again; none is ever published.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { company, person, refusal, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { CHANGELOG, type ChangelogEntry } from "./lib/docs/changelog";

// The first test loads the whole backend, which takes longer than the usual five seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const real = [...CHANGELOG];
afterEach(() => {
  CHANGELOG.splice(0, CHANGELOG.length, ...real);
});

const note = (id: string, extra: Partial<ChangelogEntry> = {}): ChangelogEntry => ({ id, date: "2030-01-10", audience: "product", title: id, body: "Words.", links: [], ...extra });
const publish = (...entries: ChangelogEntry[]) => CHANGELOG.unshift(...entries);

async function world() {
  const t = start();
  const a = await company(t, "olive", "Spruce Cleaning");
  return { t, ...a, feed: () => a.as.query(api.releaseFeed.feed, { companyId: a.companyId }), begin: () => a.as.mutation(api.releaseFeed.begin, { companyId: a.companyId }), seen: (...ids: string[]) => a.as.mutation(api.releaseFeed.seen, { companyId: a.companyId, ids }) };
}

async function teammate(t: T, companyId: Id<"companies">, subject: string, extra: Record<string, unknown> = {}) {
  await t.run((ctx) => ctx.db.insert("members", { companyId, userId: subject, email: `${subject}@example.com`, name: subject, role: "manager", status: "active", createdAt: 0, ...extra } as never));
  return t.withIdentity(person(subject));
}

describe("what is new", () => {
  it("shows the archive to someone here for the first time, and calls none of it new", async () => {
    const w = await world();
    const first = await w.feed();
    expect(first).toMatchObject({ reading: "not_started", unread: 0 });
    expect(first.items.length).toBeGreaterThan(0);
    expect(first.items.every((item) => !item.isNew)).toBe(true);
    await w.begin();
    expect(await w.feed()).toMatchObject({ reading: "on", unread: 0 });
  });

  it("marks only what was shown as seen, and shows three at most", async () => {
    const w = await world();
    await w.begin();
    publish(note("n4"), note("n3"), note("n2"), note("n1"));
    const opened = await w.feed();
    expect(opened.unread).toBe(4);
    expect(opened.items.map((item) => item.id)).toEqual(["n4", "n3", "n2"]);
    await w.seen(...opened.items.map((item) => item.id));
    const again = await w.feed();
    expect(again.unread).toBe(1);
    expect(again.items.find((item) => item.isNew)?.id).toBe("n1");
  });

  it("tells two notes from one day apart, and finds one added late with an older date", async () => {
    const w = await world();
    await w.begin();
    publish(note("morning"), note("evening"));
    await w.seen("morning");
    expect((await w.feed()).items.filter((item) => item.isNew).map((item) => item.id)).toEqual(["evening"]);
    await w.seen("evening");
    CHANGELOG.push(note("late", { date: "2025-01-01" }));
    const late = await w.feed();
    expect(late.unread).toBe(1);
    expect(late.items.map((item) => item.id)).toContain("late");
  });

  it("doesn't bring back a corrected note", async () => {
    const w = await world();
    await w.begin();
    publish(note("n1", { body: "Teh words." }));
    await w.seen("n1");
    CHANGELOG[0] = note("n1", { body: "The words." });
    expect((await w.feed()).unread).toBe(0);
  });

  it("ignores ids that aren't notes, and beginning twice changes nothing", async () => {
    const w = await world();
    await w.begin();
    publish(note("n1"));
    await w.begin();
    await w.seen("made-up");
    expect((await w.feed()).unread).toBe(1);
    const rows = await w.t.run((ctx) => ctx.db.query("notificationPreferences").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].releaseNotesSeen).not.toContain("made-up");
  });
});

describe("whose it is", () => {
  it("never marks a note seen for a teammate", async () => {
    const w = await world();
    const other = await teammate(w.t, w.companyId, "max");
    await w.begin();
    await other.mutation(api.releaseFeed.begin, { companyId: w.companyId });
    publish(note("n1"));
    await w.seen("n1");
    expect((await w.feed()).unread).toBe(0);
    expect((await other.query(api.releaseFeed.feed, { companyId: w.companyId })).unread).toBe(1);
  });

  it("keeps one person's two companies apart, and refuses a company they aren't in", async () => {
    const w = await world();
    const { companyId: second } = await company(w.t, "ben", "Birch Cleaning");
    expect(await refusal(w.as.query(api.releaseFeed.feed, { companyId: second }))).toMatch(/not found/i);
    expect(await refusal(w.as.mutation(api.releaseFeed.seen, { companyId: second, ids: [] }))).toMatch(/not found/i);
    await teammate(w.t, second, "olive");
    await w.begin();
    await w.as.mutation(api.releaseFeed.begin, { companyId: second });
    publish(note("n1"));
    await w.seen("n1");
    expect((await w.as.query(api.releaseFeed.feed, { companyId: second })).unread).toBe(1);
  });
});

describe("what is relevant", () => {
  it("leaves developer notes out", async () => {
    const w = await world();
    await w.begin();
    publish(note("api", { audience: "developers", area: "api" }));
    const feed = await w.feed();
    expect(feed.unread).toBe(0);
    expect(feed.items.map((item) => item.id)).not.toContain("api");
  });

  it("shows an agent's note only where the plan has that agent", async () => {
    const w = await world();
    await w.begin();
    publish(note("hiring", { area: "recruiter" }), note("visits", { area: "dispatch" }), note("account", { area: "account" }));
    const plan = (name: "recruiter" | "essentials") => w.t.run((ctx) => ctx.db.patch(w.companyId, { plan: name }));
    await plan("recruiter");
    expect((await w.feed()).items.filter((item) => item.isNew).map((item) => item.id)).toEqual(["hiring", "account"]);
    await plan("essentials");
    expect((await w.feed()).items.map((item) => item.id)).toEqual(["hiring", "visits", "account"]);
  });

  it("carries public words only", async () => {
    const w = await world();
    publish({ ...note("n1"), evidence: "deploy 12" } as never);
    expect(Object.keys((await w.feed()).items[0]).sort()).toEqual(["area", "body", "category", "date", "id", "isNew", "steps", "title", "who"]);
  });
});
