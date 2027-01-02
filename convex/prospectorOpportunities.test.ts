/**
 * Opportunities (docs/prospector/08-five-views.md): what may be called a bid, one request shown once, and what a company decides
 * staying its own. SAM.gov is a stand-in: no test reaches it, and every notice is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NOW, refusal, start, type T } from "../tests/harness";
import { cleaner, load, places, record, samRow, type Cleaner } from "../tests/directoryHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { deadlineOf, newestByKey, noticeOf, requestUrl, samStatus, solicitationKey } from "./lib/directory/samGov";
import { setProspectorTransportForTests } from "./lib/prospector/providers/transport";

const DAY = 24 * 60 * 60 * 1000;
const list = (c: Cleaner, args: Record<string, unknown> = {}) => c.as.query(api.prospectorDiscover.opportunities, { companyId: c.companyId, ...args });
const titles = (answer: { rows: { title: string }[] }) => answer.rows.map((row) => row.title);

describe("reading a public notice", () => {
  const read = (change: Record<string, unknown>) => noticeOf(samRow({ noticeId: "n1", ...change }), NOW);

  it("calls it open only when it takes bids and its deadline is an instant that hasn't passed", () => {
    expect(read({})).toMatchObject({ state: "open", deadlineAt: Date.parse("2027-03-20T19:00:00Z"), deadlineText: "2027-03-20T14:00:00-05:00", region: "TX", postalCode: "78701", city: "Austin", issuer: "R7 Test Office" });
    expect(read({ title: "JANITORIAL SERVICES FOR THE VA CLINIC" })!.title).toBe("Janitorial Services for the VA Clinic");
    expect(read({ responseDeadLine: null })).toMatchObject({ state: "review" });
    // A day, or an hour with no time zone, isn't a deadline anyone can be held to.
    expect(read({ responseDeadLine: "2027-03-20" })).toMatchObject({ state: "review", deadlineText: "2027-03-20" });
    expect(read({ responseDeadLine: "2027-03-20T14:00:00" })).toMatchObject({ state: "review" });
    expect(read({ responseDeadLine: "2027-02-20T14:00:00-05:00" })).toMatchObject({ state: "closed" });
    expect(read({ active: "No" })).toMatchObject({ state: "closed" });
    expect(read({ type: "Award Notice" })).toMatchObject({ state: "awarded" });
    expect(read({ type: "Sources Sought" })).toMatchObject({ state: "planned" });
    expect(read({ title: "CANCELLED: Janitorial services" })).toMatchObject({ state: "cancelled" });
    expect(deadlineOf("2027-07-20T14:00:00-04:00").at).toBe(Date.parse("2027-07-20T18:00:00Z"));
  });

  it("keeps only the cleaning of buildings, with somewhere official to read it", () => {
    for (const title of ["Hood and duct cleaning", "Dry cleaning of uniforms", "Hazardous waste cleanup"]) expect(read({ title }), title).toBeNull();
    expect(read({ uiLink: "https://sam.gov.evil.example/opp/n1" })).toBeNull();
    // No address, the word "null" (both in the feed's own examples) or the old beta site: the same page, by its number.
    for (const uiLink of [undefined, "null", "https://beta.sam.gov/opp/n1/view"]) expect(read({ noticeId: "5b345bbb7127b91a", uiLink })?.url).toBe("https://sam.gov/opp/5b345bbb7127b91a/view");
    expect(read({ noticeId: "../../evil", uiLink: undefined })).toBeNull();
    // As its documentation writes them: no place, a number with spaces around it, and a type with one in it.
    expect(read({ placeOfPerformance: null, solicitationNumber: " 47PF0018R0023 ", type: "Pre solicitation", responseDeadLine: null })).toMatchObject({ solicitation: "47PF0018R0023", state: "planned" });
    expect(read({ title: "Custodial services", naicsCode: "238220", classificationCode: "Z1AA" })).not.toBeNull();
  });

  it("folds amendments and copies of one request into its newest notice", () => {
    const first = read({ noticeId: "n1", solicitationNumber: "47-PK 0927", postedDate: "2027-02-01" })!;
    const amended = read({ noticeId: "n2", solicitationNumber: "47PK0927", postedDate: "2027-02-20", responseDeadLine: "2027-04-02T14:00:00-05:00" })!;
    expect(solicitationKey("47-PK 0927")).toBe(solicitationKey("47pk0927"));
    expect(newestByKey([amended, first])).toEqual([amended]);
  });

  it("asks for a year less a day, and calls nothing until the feed was checked", () => {
    const url = new URL(requestUrl({ ncode: "561720" }, 0, NOW, "KEY"));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ postedFrom: "03/02/2026", postedTo: "03/01/2027", ncode: "561720", limit: "1000", offset: "0" });
    expect(samStatus({}).state).toBe("not_configured");
    expect(samStatus({ SAM_GOV_API_KEY: "k" }).state).toBe("awaiting_access");
    expect(samStatus({ SAM_GOV_API_KEY: "k", SAM_GOV_USE: "approved" }).state).toBe("available");
  });
});

describe("Opportunities", () => {
  let t: T;
  let rows: Record<string, unknown>[];
  let respond: ((url: URL) => Response) | null;
  let asked: URL[];
  const refresh = () => t.action(internal.directory.refreshNotices, {});
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries({ PROSPECTOR_VIEWS: "on", PROSPECTOR_DIRECTORY: "on", PROSPECTOR_BIDS: "on", SAM_GOV_API_KEY: "test-key", SAM_GOV_USE: "approved" })) vi.stubEnv(name, value);
    t = start();
    rows = [];
    respond = null;
    asked = [];
    setProspectorTransportForTests(async (input) => {
      const url = new URL(input);
      expect(url.hostname).toBe("api.sam.gov");
      asked.push(url);
      if (respond) return respond(url);
      const mine = url.searchParams.has("ncode") ? rows : [];
      return new Response(JSON.stringify({ totalRecords: mine.length, limit: 1000, offset: 0, opportunitiesData: url.searchParams.get("offset") === "0" ? mine : [] }), { status: 200 });
    });
  });
  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    setProspectorTransportForTests(null);
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });
  /** Something one of the company's watches found, as it files it. */
  const spotted = (c: Cleaner, change: Record<string, unknown>) =>
    t.run(async (ctx) => {
      const researchId = await ctx.db.insert("publicResearchRuns", { companyId: c.companyId, agent: "prospector", provider: "claude", question: "Test", location: "Austin, TX", cacheKey: "test", state: "done", findings: [], options: { domains: [], excludeDomains: [], includeX: false }, attempts: 1, createdAt: NOW } as never);
      await ctx.db.insert("prospectorSpotted", { companyId: c.companyId, kind: "openings", key: String(change.sourceUrl ?? change.name), name: "Linden Dental Studio", fact: "A second clinic opens in February.", place: "Austin, TX 78701", sourceUrl: "https://news.example/linden", sourceName: "news.example", researchId, status: "new", at: NOW - DAY, ...change } as never);
    });

  it("takes its \"No Data found\" as an answer to one question, and never as a reason to take anything down", async () => {
    const c = await cleaner(t);
    rows = [samRow({ noticeId: "here" })];
    await refresh();
    respond = (url) => (url.searchParams.has("ncode") ? new Response("No Data found", { status: 404 }) : new Response(JSON.stringify({ totalRecords: 1, opportunitiesData: [samRow({ noticeId: "other", title: "Custodial services, Annex", classificationCode: "S201" })] }), { status: 200 }));
    expect(await refresh()).toMatchObject({ ran: true });
    expect(titles(await list(c)).sort()).toEqual(["Custodial services, Annex", "Janitorial services, Federal Building"]);
    // Nothing at all for either question is an address that moved. What is here stays, and the feed says it couldn't be read.
    respond = () => new Response("No Data found", { status: 404 });
    await refresh();
    expect(titles(await list(c))).toHaveLength(2);
    expect(await t.run(async (ctx) => (await ctx.db.query("directoryLoads").order("desc").first())!)).toMatchObject({ state: "failed" });
  });

  it("puts open bids first, soonest to close first, and never calls anything else a bid", async () => {
    const c = await cleaner(t);
    rows = [
      samRow({ noticeId: "later", title: "Custodial services, Library", responseDeadLine: "2027-04-01T14:00:00-05:00" }),
      samRow({ noticeId: "soon", title: "Janitorial services, Courthouse", responseDeadLine: "2027-03-05T14:00:00-06:00" }),
      samRow({ noticeId: "vague", title: "Janitorial services, Annex", responseDeadLine: "2027-03-10" }),
      samRow({ noticeId: "planned", title: "Janitorial services, New Building", type: "Presolicitation", responseDeadLine: null }),
      samRow({ noticeId: "past", title: "Janitorial services, Old", responseDeadLine: "2027-02-05T14:00:00-06:00" }),
      samRow({ noticeId: "ohio", title: "Janitorial services, Ohio", placeOfPerformance: { state: { code: "OH" }, zip: "43085" } }),
    ];
    await refresh();
    const answer = await list(c);
    expect(titles(answer)).toEqual(["Janitorial services, Courthouse", "Custodial services, Library", "Janitorial services, Annex", "Janitorial services, New Building"]);
    expect(answer.rows.map((row) => row.label)).toEqual(["Open bid", "Open bid", "Check the deadline", "Planned"]);
    expect(titles(await list(c, { view: "bids" }))).toEqual(["Janitorial services, Courthouse", "Custodial services, Library"]);
    expect(answer.counts).toEqual({ all: 4, bids: 2, signals: 1 });
    // The clock closes a bid, without anything being read again.
    vi.setSystemTime(Date.parse("2027-03-05T20:00:01Z"));
    expect(titles(await list(c, { view: "bids" }))).toEqual(["Custodial services, Library"]);
  });

  it("places a bid by its ZIP code, about, and leaves out one outside the area", async () => {
    const c = await cleaner(t);
    await load(t, places([record({ name: "Near", zip: "78751", lat: 30.31 }), record({ name: "Far", zip: "76701", lat: 31.55, lng: -97.15, city: "Waco" })]));
    rows = [samRow({ noticeId: "near", title: "Janitorial, near", placeOfPerformance: { state: { code: "TX" }, zip: "78751" } }), samRow({ noticeId: "far", title: "Janitorial, far", placeOfPerformance: { state: { code: "TX" }, zip: "76701" } }), samRow({ noticeId: "nozip", title: "Janitorial, somewhere", placeOfPerformance: { state: { code: "TX" } } })];
    await refresh();
    const answer = await list(c);
    expect(titles(answer).sort()).toEqual(["Janitorial, near", "Janitorial, somewhere"]);
    expect(answer.rows.find((row) => row.title === "Janitorial, near")!.aboutMiles).toBe(3);
    const open = await c.as.query(api.prospectorDiscover.opportunity, { companyId: c.companyId, id: answer.rows.find((row) => row.title === "Janitorial, somewhere")!.id });
    expect(open!.conflict).toMatch(/doesn’t say exactly where/);
    expect(open!.facts.find((fact) => fact.label === "Walkthrough")).toEqual({ label: "Walkthrough", value: null });
    expect(open!.url).toBe("https://sam.gov/opp/nozip/view");
  });

  it("follows a request through its amendments, says what changed, and drops it from open bids the moment it is cancelled", async () => {
    const c = await cleaner(t);
    rows = [samRow({ noticeId: "v1", solicitationNumber: "47PK0927", title: "Janitorial, Courthouse" })];
    await refresh();
    const noticeId = (await list(c)).rows[0]!.id as Id<"publicNotices">;
    await c.as.mutation(api.prospectorDiscover.markNotice, { companyId: c.companyId, noticeId, status: "tracked" });
    vi.setSystemTime(NOW + DAY);
    rows = [samRow({ noticeId: "v1", solicitationNumber: "47PK0927", title: "Janitorial, Courthouse" }), samRow({ noticeId: "v2", solicitationNumber: "47-PK-0927", title: "Janitorial, Courthouse", postedDate: "2027-03-01", responseDeadLine: "2027-03-04T14:00:00-06:00" })];
    await refresh();
    const after = await list(c);
    expect(after.rows).toHaveLength(1);
    expect(after.rows[0]).toMatchObject({ id: noticeId, tracked: true, changed: "The deadline is now 2027-03-04T14:00:00-06:00.", deadlineAt: Date.parse("2027-03-04T20:00:00Z") });
    // Closing in under three days, it is what the strip above every view says.
    expect((await c.as.query(api.prospectorDiscover.shell, { companyId: c.companyId })).strip).toMatchObject({ tone: "bid", words: "Janitorial, Courthouse" });
    await c.as.mutation(api.prospectorDiscover.markNotice, { companyId: c.companyId, noticeId, status: "seen" });
    expect((await list(c)).rows[0]!.changed).toBeNull();
    vi.setSystemTime(NOW + 2 * DAY);
    rows = [samRow({ noticeId: "v3", solicitationNumber: "47PK0927", title: "CANCELED - Janitorial, Courthouse", postedDate: "2027-03-02" })];
    await refresh();
    expect((await list(c, { view: "bids" })).rows).toEqual([]);
    expect((await list(c, { show: "tracked" })).rows[0]).toMatchObject({ label: "Cancelled", evidence: "over", changed: expect.any(String) });
    expect((await c.as.query(api.prospectorDiscover.shell, { companyId: c.companyId })).strip).toBeNull();
  });

  it("takes down what the whole feed no longer lists, and nothing when the feed was cut short or failed", async () => {
    const c = await cleaner(t);
    rows = [samRow({ noticeId: "a", title: "Janitorial, A" }), samRow({ noticeId: "b", title: "Janitorial, B" })];
    await refresh();
    const later = () => vi.setSystemTime(Date.now() + DAY);
    for (const [name, answer] of Object.entries({
      down: () => new Response("", { status: 503 }),
      limited: () => new Response("", { status: 429, headers: { "retry-after": "3600" } }),
      refused: () => new Response("", { status: 403 }),
      unreadable: () => new Response(JSON.stringify({ message: "ok" }), { status: 200 }),
      // It says there are two more, and then has nothing to give.
      short: () => new Response(JSON.stringify({ totalRecords: 3, opportunitiesData: [] }), { status: 200 }),
    })) {
      later();
      respond = answer;
      await refresh();
      expect(titles(await list(c)).sort(), name).toEqual(["Janitorial, A", "Janitorial, B"]);
    }
    later();
    respond = () => new Response("", { status: 503 });
    await refresh();
    expect((await list(c)).checked).toMatchObject({ ok: false, problem: expect.stringMatching(/isn't answering/) });
    later();
    respond = null;
    rows = [samRow({ noticeId: "a", title: "Janitorial, A" })];
    await refresh();
    expect(titles(await list(c))).toEqual(["Janitorial, A"]);
  });

  it("asks the feed once for everyone, and not at all while it is off, stopped or unchecked", async () => {
    await cleaner(t, "owner-a", "Alpha Cleaning");
    await cleaner(t, "owner-b", "Beta Cleaning");
    await refresh();
    expect(asked).toHaveLength(2);
    expect(asked.every((url) => ![...url.searchParams.values()].some((value) => /Alpha|Beta|787/.test(value)))).toBe(true);
    asked = [];
    vi.stubEnv("PROSPECTOR_STOP", "bids");
    expect(await refresh()).toEqual({ ran: false, kept: 0 });
    vi.stubEnv("PROSPECTOR_STOP", "");
    vi.stubEnv("SAM_GOV_USE", "");
    await refresh();
    vi.stubEnv("PROSPECTOR_BIDS", "");
    await refresh();
    expect(asked).toEqual([]);
  });

  it("keeps one company's follows and dismissals from every other, and brings a dismissed one back", async () => {
    const a = await cleaner(t, "owner-a", "Alpha Cleaning");
    const b = await cleaner(t, "owner-b", "Beta Cleaning");
    rows = [samRow({ noticeId: "a", title: "Janitorial, A" })];
    await refresh();
    const noticeId = (await list(a)).rows[0]!.id as Id<"publicNotices">;
    await a.as.mutation(api.prospectorDiscover.markNotice, { companyId: a.companyId, noticeId, status: "dismissed" });
    expect((await list(a)).rows).toEqual([]);
    expect((await list(a, { show: "dismissed" })).rows).toHaveLength(1);
    expect((await list(b)).rows[0]).toMatchObject({ tracked: false, dismissed: false });
    await a.as.mutation(api.prospectorDiscover.markNotice, { companyId: a.companyId, noticeId, status: "new" });
    expect((await list(a)).rows).toHaveLength(1);
    vi.stubEnv("PROSPECTOR_BIDS", a.companyId);
    expect((await list(b)).feed).toBe("off");
    expect(await b.as.query(api.prospectorDiscover.opportunity, { companyId: b.companyId, id: noticeId })).toBeNull();
    expect(await refusal(b.as.mutation(api.prospectorDiscover.markNotice, { companyId: b.companyId, noticeId, status: "tracked" }))).toMatch(/isn't here/);
  });

  it("shows a watch's signals beside bids, a copy of a listed request once, and keeps a bid with only a day for checking", async () => {
    const c = await cleaner(t);
    rows = [samRow({ noticeId: "abc123", solicitationNumber: "47PK0927", title: "Janitorial, Courthouse" })];
    await refresh();
    await spotted(c, { name: "Linden Dental Studio" });
    await spotted(c, { kind: "bids", name: "Test Office", fact: "Janitorial services for the courthouse, solicitation 47PK-0927.", sourceUrl: "https://bids.example/1", deadline: "2027-03-20" });
    await spotted(c, { kind: "bids", name: "City of Testville", fact: "Custodial services for the library.", sourceUrl: "https://testville.example/bid", deadline: "2027-03-12" });
    await spotted(c, { kind: "bids", name: "Old City", fact: "Custodial services, closed.", sourceUrl: "https://old.example/bid", deadline: "2027-02-12" });
    const answer = await list(c);
    expect(answer.rows.map((row) => [row.label, row.title])).toEqual([["Open bid", "Janitorial, Courthouse"], ["Check the deadline", "Custodial services for the library."], ["Just opened", "Linden Dental Studio"]]);
    expect(titles(await list(c, { view: "signals" }))).toEqual(["Linden Dental Studio"]);
    const id = answer.rows[2]!.id as Id<"prospectorSpotted">;
    await c.as.mutation(api.prospectorWatches.dismiss, { companyId: c.companyId, spottedId: id });
    expect(titles(await list(c, { view: "signals" }))).toEqual([]);
    await c.as.mutation(api.prospectorDiscover.reopenSpotted, { companyId: c.companyId, spottedId: id });
    expect(titles(await list(c, { view: "signals" }))).toEqual(["Linden Dental Studio"]);
  });

  it("says why there are no bids: off, failing, or truly none", async () => {
    const c = await cleaner(t);
    respond = () => new Response("", { status: 503 });
    await refresh();
    expect((await list(c, { view: "bids" })).empty).toMatchObject({ title: "The bid feed didn’t answer" });
    respond = null;
    vi.setSystemTime(NOW + DAY);
    await refresh();
    expect((await list(c, { view: "bids" })).empty).toMatchObject({ title: "Nothing new right now" });
    vi.stubEnv("PROSPECTOR_BIDS", "");
    expect((await list(c, { view: "bids" })).empty).toMatchObject({ title: "No source of bids is on", remedies: ["watches", "sources"] });
  });
});
