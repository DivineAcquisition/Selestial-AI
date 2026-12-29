/**
 * @vitest-environment edge-runtime
 *
 * Finding applicants: every page and count against the same answer worked out from the records by hand, at sizes past
 * every old cut-off, while people are being added and changed, and for one company at a time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refusal } from "../tests/harness";
import { DAY, emailsTo } from "../tests/recruiterHarness";
import { buildSearch, FITS, hiring, hiringCompany, screened, screeningTestEnv, seed, type Hiring } from "../tests/screeningHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { NOT_ALLOWED, NOT_FOUND } from "./lib/errors";
import type { ApplicantFilter, Sort } from "./lib/recruiter/match/schema";
import type { Answers } from "./lib/recruiter/schema";

// The first test in a file also loads every backend module.
vi.setConfig({ testTimeout: 30_000 });

let undo: () => void;
beforeEach(() => { undo = screeningTestEnv(); });
afterEach(() => undo());

type AppId = Id<"applications">;
/** Reads every page, as a person clicking Next to the end would. */
async function all(s: Hiring, filter: ApplicantFilter, sort: Sort = "newest", limit = 50) {
  const rows: { applicationId: AppId; match: { low: number } | null }[] = [];
  let after: string | null = null;
  let unresolved = 0;
  for (let page = 0; page < 500; page += 1) {
    const got: { rows: typeof rows; next: string | null; done: boolean; unresolved: number } = await s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter, sort, after, limit });
    rows.push(...got.rows);
    unresolved += got.unresolved;
    if (got.done) return { rows, ids: rows.map((row) => row.applicationId), pages: page + 1, unresolved };
    after = got.next;
  }
  throw new Error("the pages never ended");
}
async function total(s: Hiring, filter: ApplicantFilter) {
  let after: string | null = null;
  const sum = { matched: 0, unresolved: 0, looked: 0, parts: 0 };
  for (;;) {
    const got: { matched: number; unresolved: number; looked: number; next: string | null; done: boolean } = await s.as.query(api.applicantSearch.count, { companyId: s.companyId, filter, after });
    sum.matched += got.matched; sum.unresolved += got.unresolved; sum.looked += got.looked; sum.parts += 1;
    if (got.done) return sum;
    after = got.next;
  }
}

/** A spread of applicants: who covers what repeats on different cycles, so every combination appears. */
const spread = (index: number): Answers => {
  const hours = [...(index % 2 === 0 ? ["Saturday 09:00-16:00"] : []), ...(index % 3 === 0 ? ["Sunday 09:00-16:00"] : []), ...(index % 6 === 1 ? ["Monday 09:00-16:00"] : [])];
  const out: Answers = { ...FITS, email: `p${index}@seed.test`, availableHours: hours.length ? hours : ["Friday 09:00-16:00"], jobsPerWeek: 1 + (index % 5), "f.turnover_tasks": index % 4 === 0 ? ["None of these yet"] : ["Short-term rental or hotel turnovers"] };
  if (index % 7 === 0) delete out.availableHours;
  if (index % 11 === 0) delete out.jobsPerWeek;
  return out;
};
/** The worked-out answer: both weekend days 10 to 3, at least three jobs a week, everything known and at least 80 points. */
const wanted = (index: number) => {
  const known = index % 7 !== 0 && index % 11 !== 0;
  const both = index % 2 === 0 && index % 3 === 0;
  const jobs = 1 + (index % 5);
  const points = 40 + (index % 4 === 0 ? 0 : 30) + (jobs >= 3 ? 20 : 0) + 10;
  return known && both && jobs >= 3 && points >= 80;
};
const both = { days: ["Saturday", "Sunday"], match: "all" as const, from: 600, to: 900 };

describe.each([201, 501, 2_501])("with %i applicants", (count) => {
  it("finds exactly the ones the records say, in order, each once", async () => {
    const s = await hiring();
    await screened(s);
    const ids = await seed(s, count, (index) => ({ answers: spread(index) }));
    await buildSearch(s);
    const filter: ApplicantFilter = { needId: s.needId, open: true, shift: both, jobsMin: 3, scoreMin: 80 };
    const expected = ids.filter((_, index) => wanted(index)).reverse();
    expect(expected.length).toBeGreaterThan(0);
    const found = await all(s, filter, "newest", 25);
    expect(found.ids).toEqual(expected);
    const counted = await total(s, filter);
    expect(counted).toMatchObject({ matched: expected.length, looked: count });
    // Those who left something out match everything known about them. They are counted apart, never as a no.
    expect(counted.unresolved).toBeGreaterThan(0);
    expect(found.unresolved).toBe(counted.unresolved);
    // Oldest first is the same people backwards, and everyone is reachable with no filter.
    expect((await all(s, filter, "oldest", 25)).ids).toEqual([...expected].reverse());
    expect(new Set((await all(s, { open: true }, "newest", 100)).ids).size).toBe(count);
    // The largest takes about 47 seconds by itself, and longer beside other files: this only stops one that hangs.
  }, 180_000);
});

describe("one filter, everywhere", () => {
  it("orders by score within one role and version only, with equal scores in one steady order", async () => {
    const s = await hiring();
    await screened(s);
    await seed(s, 120, (index) => ({ answers: spread(index) }));
    await buildSearch(s);
    expect(await refusal(s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter: { open: true }, sort: "score" }))).toContain("Choose the role first");
    expect(await refusal(s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter: { scoreMin: 80 }, sort: "newest" }))).toContain("Choose the role first");
    const first = await all(s, { needId: s.needId, open: true }, "score", 7);
    const lows = first.rows.map((row) => row.match!.low);
    expect(lows).toEqual([...lows].sort((a, b) => b - a));
    expect(new Set(first.ids).size).toBe(first.ids.length);
    expect((await all(s, { needId: s.needId, open: true }, "score", 50)).ids).toEqual(first.ids);
  });

  it("keeps an exact 80 in, 79.6 out, and a range that only might reach it apart", async () => {
    const s = await hiring();
    await screened(s);
    // Points of 199 in 250 shared out are whole again, so 79.6 comes from a rule that doesn't apply: written straight to the copy.
    const ids = await seed(s, 4, (index) => ({ answers: index === 3 ? Object.fromEntries(Object.entries(FITS).filter(([key]) => key !== "jobsPerWeek")) : { ...FITS } }));
    await buildSearch(s);
    await s.t.run(async (ctx) => {
      for (const [index, score] of [80, 79.6, 79.999].entries()) {
        const row = (await ctx.db.query("applicationSearch").withIndex("by_application", (q) => q.eq("applicationId", ids[index])).first())!;
        await ctx.db.patch(row._id, { score, low: score, high: score });
      }
    });
    const found = await all(s, { needId: s.needId, scoreMin: 80 });
    expect(found.ids).toEqual([ids[0]]);
    expect(found.unresolved).toBe(1);
    const page = await s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter: { needId: s.needId }, sort: "newest" });
    expect(page.rows.map((row) => row.match!.words)).toEqual(["80–100 possible", "79.9/100", "79.6/100", "80/100"]);
  });

  it("shows nobody twice and loses nobody while people apply and change between pages", async () => {
    const s = await hiring();
    await screened(s);
    const ids = await seed(s, 90, () => ({ answers: { ...FITS } }));
    await buildSearch(s);
    const filter: ApplicantFilter = { needId: s.needId, open: true };
    const first = await s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter, sort: "newest", limit: 30 });
    // New people arrive at the top, and one on the first page is withdrawn.
    for (let index = 0; index < 3; index += 1) await s.apply(`new${index}@example.test`, {}, { name: `New ${index}` });
    await s.settle();
    await s.as.mutation(api.applications.close, { companyId: s.companyId, applicationId: ids[80], reason: "no_response" });
    await s.settle();
    const second = await s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter, sort: "newest", limit: 30, after: first.next });
    const third = await s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter, sort: "newest", limit: 30, after: second.next });
    const seen = [...first.rows, ...second.rows, ...third.rows].map((row) => row.applicationId);
    expect(new Set(seen).size).toBe(seen.length);
    expect(new Set(seen)).toEqual(new Set(ids));
    // The first page again, held to its own edges: the new people aren't squeezed into it, and page two still starts where it did.
    const again = await s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter, sort: "newest", through: first.next });
    expect(again.rows.map((row) => row.applicationId).filter((id) => ids.includes(id))).toEqual(first.rows.map((row) => row.applicationId).filter((id) => id !== ids[80]));
  });

  it("refuses a filter it can't honor instead of dropping part of it", async () => {
    const s = await hiring();
    const ask = (filter: ApplicantFilter, after?: string) => refusal(s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter, sort: "newest", after }));
    expect(await ask({ shift: { days: ["Someday"], match: "all" } })).toContain("days of the week");
    expect(await ask({ shift: { days: ["Saturday"], match: "all", from: 600 } })).toContain("both a start and a finish");
    expect(await ask({ needId: s.needId, scoreMin: 90, scoreMax: 10 })).toContain("above the highest");
    expect(await ask({ jobsMin: -1 })).toContain("from 0");
    expect(await ask({}, "nonsense")).toContain("isn't valid");
    expect(await ask({}, "1~2~3")).toContain("isn't valid");
  });

  it("gives the ready-made views the numbers their lists have", async () => {
    const s = await hiring();
    await screened(s);
    await seed(s, 60, (index) => ({ answers: spread(index) }));
    await buildSearch(s);
    const views = await s.as.query(api.applicantSearch.views, { companyId: s.companyId, needId: s.needId });
    expect(views.done).toBe(true);
    for (const preset of views.presets) {
      if (preset.count === null) continue;
      expect([preset.key, (await all(s, { ...preset.filter, needId: s.needId }, "newest")).ids.length]).toEqual([preset.key, preset.count]);
    }
    expect(views.ready).toMatchObject({ name: "Ready to interview", threshold: 80, sort: "score" });
    const ready = await all(s, views.ready!.filter, views.ready!.sort);
    expect(ready.rows.every((row) => row.match!.low >= 80)).toBe(true);
  });
});

describe("views people keep", () => {
  it("are private until a Manager or the Owner shares them, and never keep typed words", async () => {
    const s = await hiring();
    const office = await s.office();
    const manager = await s.manager();
    const filter: ApplicantFilter = { needId: s.needId, open: true, jobsMin: 3, text: "dana" };
    const viewId = await office.mutation(api.applicantSearch.saveView, { companyId: s.companyId, name: "Three a week", filter, sort: "newest" });
    const seen = async (who: typeof office) => (await who.query(api.applicantSearch.views, { companyId: s.companyId })).saved;
    expect(await seen(office)).toMatchObject([{ viewId, mine: true, shared: false, filter: { jobsMin: 3 } }]);
    expect((await seen(office))[0].filter).not.toHaveProperty("text");
    expect(await seen(manager)).toEqual([]);
    expect(await refusal(manager.mutation(api.applicantSearch.changeView, { companyId: s.companyId, viewId, shared: true }))).toBe("Not found.");
    expect(await refusal(office.mutation(api.applicantSearch.changeView, { companyId: s.companyId, viewId, shared: true }))).toContain("Only the Owner or a Manager");
    const shared = await manager.mutation(api.applicantSearch.saveView, { companyId: s.companyId, name: "Team", filter: { open: true }, sort: "newest", shared: true });
    expect(await seen(office)).toHaveLength(2);
    expect(await refusal(office.mutation(api.applicantSearch.changeView, { companyId: s.companyId, viewId: shared, remove: true }))).toContain("Only the person who made this view");
  });
});

describe("acting on several people", () => {
  const pick = async (s: Hiring, filter: ApplicantFilter = { open: true }) => (await s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter, sort: "newest", limit: 50 })).rows.map((row) => ({ applicationId: row.applicationId, rev: row.rev }));

  it("asks everyone missing an answer once, after showing who is left out and why", async () => {
    const s = await hiring();
    await screened(s);
    const missing: { applicationId: AppId }[] = [];
    for (let index = 0; index < 3; index += 1) missing.push(await s.apply(`gap${index}@example.test`, {}, { name: `Gap ${index}`, without: ["jobsPerWeek"] }));
    const whole = await s.apply("whole@example.test", {}, { name: "Whole Person" });
    await s.settle();
    await s.t.run(async (ctx) => { const row = (await ctx.db.get(missing[2].applicationId))!; await ctx.db.patch(row.applicantId, { doNotContact: { at: Date.now(), reason: "Asked on the phone" } as never }); });
    const picked = await pick(s);
    const preview = await s.as.query(api.applicantSearch.bulkPreview, { companyId: s.companyId, action: "ask", picked });
    expect(preview.included.map((row) => row.name).sort()).toEqual(["Gap 0", "Gap 1"]);
    expect(preview.included[0].question).toContain("How many jobs");
    expect(Object.fromEntries(preview.excluded.map((row) => [row.name, row.why]))).toEqual({ "Gap 2": "They asked not to be contacted.", "Whole Person": "Nothing is missing." });
    // One of them changes between the preview and the click.
    await s.as.mutation(api.screeningRules.record, { companyId: s.companyId, applicationId: missing[1].applicationId, key: "jobsPerWeek", value: 4, source: "phone" });
    const done = await s.as.mutation(api.applicantSearch.bulkRun, { companyId: s.companyId, action: "ask", picked });
    expect(done.done).toBe(1);
    expect(done.skipped.find((row) => row.applicationId === missing[1].applicationId)!.why).toContain("changed after you looked");
    // Pressed again: they have changed since, so nobody is asked twice.
    expect((await s.as.mutation(api.applicantSearch.bulkRun, { companyId: s.companyId, action: "ask", picked })).done).toBe(0);
    await s.settle();
    expect(emailsTo("gap0@example.test").filter((row) => row.text.includes("/c/clarify/"))).toHaveLength(1);
    expect(emailsTo("gap1@example.test").filter((row) => row.text.includes("/c/clarify/"))).toHaveLength(0);
    expect(whole.applicationId).toBeTruthy();
  });

  it("holds and releases several with a reason, a day and what is missing, and can turn nobody down", async () => {
    const s = await hiring();
    await screened(s);
    for (let index = 0; index < 2; index += 1) await s.apply(`hold${index}@example.test`, {}, { name: `Hold ${index}` });
    await s.settle();
    const dueAt = Date.now() + 3 * DAY;
    expect(await refusal(s.as.mutation(api.applicantSearch.bulkRun, { companyId: s.companyId, action: "hold", picked: await pick(s) }))).toContain("short reason");
    expect(await s.as.mutation(api.applicantSearch.bulkRun, { companyId: s.companyId, action: "hold", picked: await pick(s), reason: "Waiting on the lease", dueAt, missing: "Start date" })).toEqual({ done: 2, skipped: [] });
    const held = await s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter: { hold: ["hold"], open: true }, sort: "due" });
    expect(held.rows.map((row) => row.hold)).toEqual([expect.objectContaining({ kind: "hold", dueAt, missing: "Start date", assignee: "owner-a" }), expect.anything()]);
    vi.advanceTimersByTime(4 * DAY);
    const views = await s.as.query(api.applicantSearch.views, { companyId: s.companyId });
    expect(views.presets.find((row) => row.key === "hold_due")!.count).toBe(2);
    expect(await s.as.mutation(api.applicantSearch.bulkRun, { companyId: s.companyId, action: "release", picked: await pick(s) })).toMatchObject({ done: 2 });
    // There is no such action, whatever is sent.
    await expect(s.as.mutation(api.applicantSearch.bulkRun, { companyId: s.companyId, action: "reject" as never, picked: await pick(s) })).rejects.toThrow();
    expect((await s.t.run((ctx) => ctx.db.query("applications").collect())).every((row) => row.stage !== "closed")).toBe(true);
  });
});

describe("the search copy", () => {
  it("can be deleted and built again to the same thing, and a missed change is found, put right and counted", async () => {
    const s = await hiring();
    await screened(s);
    const ids = await seed(s, 130, (index) => ({ answers: spread(index) }));
    await buildSearch(s);
    const strip = async () => (await s.t.run((ctx) => ctx.db.query("applicationSearch").collect())).map(({ _id, _creationTime, builtAt, rev, ...row }) => (void _id, void _creationTime, void builtAt, void rev, row)).sort((a, b) => a.appliedAt - b.appliedAt);
    const before = await strip();
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("applicationSearch").collect()) await ctx.db.delete(row._id);
      await ctx.db.delete((await ctx.db.query("applicationSearchState").first())!._id);
    });
    // Until it's whole, the page says so instead of looking empty.
    expect(await s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter: { open: true }, sort: "newest" })).toMatchObject({ rows: [], search: { ready: false } });
    await s.as.mutation(api.applicantSearch.ensure, { companyId: s.companyId });
    await s.settle();
    expect(await strip()).toEqual(before);
    // A change that missed the copy.
    await s.t.run((ctx) => ctx.db.patch(ids[3], { questionSince: Date.now() }));
    for (let index = 0; index < 3; index += 1) { await s.t.mutation(internal.applicantSearch.sweep, {}); await s.settle(); }
    expect((await s.t.run((ctx) => ctx.db.query("applicationSearchState").first()))!.repaired).toBe(1);
    expect((await all(s, { pending: { values: ["reply_waiting"], match: "any" } })).ids).toEqual([ids[3]]);
  });

  it("holds no contact details, answers in their words, or anything of someone whose details were removed", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("private@example.test", { experienceSummary: "I used to live at 12 Hidden Road" });
    await s.settle();
    const copy = JSON.stringify(await s.t.run((ctx) => ctx.db.query("applicationSearch").collect()));
    for (const secret of ["private@example.test", "Hidden Road", "512555"]) expect(copy).not.toContain(secret);
    await s.as.mutation(api.applications.close, { companyId: s.companyId, applicationId, reason: "no_response" });
    vi.advanceTimersByTime(800 * DAY);
    await s.t.mutation(internal.recruiter.retention, {});
    await s.settle();
    const after = await s.t.run(async (ctx) => ({ search: await ctx.db.query("applicationSearch").collect(), evidence: await ctx.db.query("matchEvidence").collect(), evaluations: await ctx.db.query("matchEvaluations").collect() }));
    expect(JSON.stringify(after)).not.toContain("dana");
    expect(after.evaluations).toEqual([]);
  });
});

describe("one company at a time", () => {
  it("another company's people never appear, and its roles, views and applicants are not found", async () => {
    const s = await hiring();
    await screened(s);
    const mine = await s.apply("mine@example.test");
    await s.settle();
    const b = await hiringCompany(s.t, { subject: "owner-b", name: "Beta Cleaning", handle: "beta" });
    expect((await b.as.query(api.applicantSearch.page, { companyId: b.companyId, filter: {}, sort: "newest" })).rows).toEqual([]);
    expect(await refusal(b.as.query(api.applicantSearch.page, { companyId: b.companyId, filter: { needId: s.needId }, sort: "newest" }))).toBe(NOT_FOUND);
    expect(await refusal(b.as.query(api.applicantSearch.bulkPreview, { companyId: b.companyId, action: "ask", picked: [{ applicationId: mine.applicationId, rev: 1 }] }))).toBe(NOT_FOUND);
    expect(await refusal(b.as.mutation(api.applicantSearch.bulkRun, { companyId: b.companyId, action: "hold", reason: "x", picked: [{ applicationId: mine.applicationId, rev: 1 }] }))).toBe(NOT_FOUND);
    expect(await refusal(b.as.query(api.applicantSearch.page, { companyId: s.companyId, filter: {}, sort: "newest" }))).toBeTruthy();
    const office = await s.office();
    expect(await refusal(office.mutation(api.applicantSearch.bulkRun, { companyId: s.companyId, action: "hold", reason: "x", picked: [{ applicationId: mine.applicationId, rev: 1 }] }))).toBe(NOT_ALLOWED);
  });
});
