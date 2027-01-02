/**
 * Product news from HQ: that nothing goes without an exact approval of words that are live, that the right people get the
 * right part once, on time, and that every stop stops it (docs/releases/00-runbook.md). The clock is a stand-in, and so are
 * the public page and the email service: no test reaches either.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DAY, flush, HOUR, MINUTE, note, releaseEnv, report, rollBack, sent, sentTo, ship, site, TUESDAY_9AM, until, wait, world } from "../tests/releaseHarness";
import { company as signedUp, refusal } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { defaultDefinition, type Definition } from "./lib/booking/definition";
import { defaultSettings } from "./lib/booking/settings";
import { mockEmailOutbox } from "./lib/email/provider";
import { nextMonthly, nextWeekly, sendTimeWords } from "./lib/releases/schedule";

// The first test loads the whole backend, which takes longer than the usual five seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

let undo: () => void;
beforeEach(() => {
  undo = releaseEnv();
});
afterEach(() => undo());

describe("nothing goes", () => {
  it("for a draft, or one waiting for review", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    await w.hq.mutation(api.releases.submit, { editionId: id });
    await wait(w.t, 2 * DAY);
    expect((await w.edition(id)).status).toBe("needs_review");
    expect(mockEmailOutbox).toEqual([]);
  });

  it("for a publication alone, which still says when it is live", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    await w.approve(id, "publish_only");
    await wait(w.t, 3 * DAY);
    expect(await w.edition(id)).toMatchObject({ status: "approved", publication: { state: "live" } });
    expect(await w.rows()).toEqual([]);
    expect(mockEmailOutbox).toEqual([]);
    expect((await w.hq.query(api.releases.get, { editionId: id }))?.can).toMatchObject({ pause: false, withdraw: false, cancel: false });
  });

  it("without the right to approve it", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    for (const [who, role] of [["sam", "support"], ["gil", "growth"]] as const) {
      const as = await w.staff(who, role);
      expect(await refusal(as.query(api.releases.overview, {}))).toMatch(/can.t do|not allowed|isn.t|don.t have/i);
      expect(await refusal(w.approve(id, "send_when_live", undefined, as))).toBeTruthy();
    }
    const stale = await w.staff("zoe", "admin", [60, 60]);
    expect(await refusal(w.approve(id, "send_when_live", undefined, stale))).toMatch(/last confirmed|confirm/i);
    expect(await refusal(w.t.mutation(api.releases.approve, { editionId: id, revision: 1, mode: "send_when_live", eligible: 1 }))).toBeTruthy();
    await wait(w.t, HOUR);
    expect((await w.edition(id)).approval).toBeUndefined();
    expect(mockEmailOutbox).toEqual([]);
  });

  it("after a change to what was approved, however the change was made", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    await w.approve(id, "schedule", Date.now() + DAY);
    const row = await w.edition(id);
    const change = { editionId: id, revision: row.revision, subject: "Other words", preheader: "", intro: "", items: row.items };
    expect(await refusal(w.hq.mutation(api.releases.save, change))).toMatch(/approved/);
    // Taken back first, as HQ asks: the approval is gone with it.
    await w.hq.mutation(api.releases.withdraw, { editionId: id });
    await w.hq.mutation(api.releases.save, change);
    expect((await w.edition(id)).approval).toBeUndefined();
    await wait(w.t, 2 * DAY);
    expect(mockEmailOutbox).toEqual([]);
  });

  it.each([
    ["words", { subject: "Slipped in" }],
    ["a link", { cta: { label: "Go", href: "/pricing" } }],
  ])("when %s differ from the approval on record, even with the approval still there", async (_, patch) => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    await w.approve(id, "schedule", Date.now() + HOUR);
    await w.t.run((ctx) => ctx.db.patch(id, patch));
    await wait(w.t, 3 * HOUR);
    expect(await w.edition(id)).toMatchObject({ status: "needs_review", hold: { reason: expect.stringMatching(/isn.t the version/) } });
    expect(mockEmailOutbox).toEqual([]);
  });

  it("while the note isn't on the public page, isn't in this release, or its link is broken", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a", { links: [{ label: "Open", href: "/using-selestial/sample" }] })], { page: false });
    const id = await w.draft(["a"]);
    await w.approve(id);
    await wait(w.t, 30 * MINUTE);
    expect((await w.edition(id)).publication).toMatchObject({ state: "waiting", words: expect.stringContaining("Not on the public changelog yet") });
    // On the page in other words is not the approved words.
    site.notes.set("a", "0123456789abcdef");
    await wait(w.t, 10 * MINUTE);
    expect((await w.edition(id)).publication.words).toMatch(/other words/);
    // Live, but what it links to isn't.
    ship([note("a", { links: [{ label: "Open", href: "/using-selestial/sample" }] })]);
    site.broken.add("/using-selestial/sample");
    await wait(w.t, 10 * MINUTE);
    expect((await w.edition(id)).publication).toMatchObject({ state: "unreachable", words: expect.stringContaining("404") });
    expect(mockEmailOutbox).toEqual([]);
    // Then it opens, and the wait ends by itself.
    site.broken.clear();
    await wait(w.t, 10 * MINUTE);
    expect(sentTo()).toEqual(["olive@one.test"]);
  });

  it("to anyone who didn't ask for it, or who no company of theirs entitles to it", async () => {
    const w = await world();
    const spruce = await w.company("Spruce");
    await w.member(spruce, "yes@one.test");
    await w.member(spruce, "never-chose@one.test", null);
    await w.member(spruce, "said-no@one.test", { product: false });
    await w.member(spruce, "invited@one.test", {}, { status: "invited" });
    await w.member(await w.company("Gone", "operate", { suspendedAt: 1 }), "suspended@one.test");
    await w.member(await w.company("Closing", "operate", { closingAt: 1 }), "closing@one.test");
    await w.member(await w.company("Test", "operate", { excludeFromCounts: true }), "test@one.test");
    // People in a company's own records are never members of it.
    await w.t.run(async (ctx) => {
      await ctx.db.insert("cleaners", { companyId: spruce, name: "Cleaner", email: "cleaner@one.test", engagement: "employee", status: "ready", skills: [], serviceAreas: [], createdAt: 0 } as never);
      await ctx.db.insert("customers", { companyId: spruce, name: "Client", email: "client@one.test", kind: "home", status: "active", createdAt: 0 } as never);
    });
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    const shown = await w.hq.query(api.releases.audience, { editionId: id });
    expect(shown).toMatchObject({ eligible: 1, excluded: 5 });
    expect(JSON.stringify(shown)).not.toContain("@");
    await w.approve(id);
    await flush(w.t);
    expect(sentTo()).toEqual(["yes@one.test"]);
  });

  it("for a digest with nothing in it", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    await w.hq.mutation(api.releases.saveSettings, { timezone: "America/New_York", weekly: { prepare: true, weekday: 5, minute: 600 }, monthly: { prepare: true, minute: 600 } });
    await wait(w.t, 10 * DAY);
    expect(await w.t.run((ctx) => ctx.db.query("releaseEditions").collect())).toEqual([]);
    expect(mockEmailOutbox).toEqual([]);
  });

  it("once it is canceled, before or during", async () => {
    const w = await world();
    const spruce = await w.company("Spruce");
    for (let i = 0; i < 6; i += 1) await w.member(spruce, `p${i}@one.test`);
    await w.open();
    ship([note("a"), note("b")]);
    const first = await w.draft(["a"]);
    await w.approve(first, "schedule", Date.now() + DAY);
    await w.hq.mutation(api.releases.cancel, { editionId: first });
    await wait(w.t, 2 * DAY);
    expect(mockEmailOutbox).toEqual([]);

    const second = await w.draft(["b"]);
    await w.approve(second);
    for (let i = 0; i < 40 && sent().length < 2; i += 1) {
      vi.advanceTimersByTime(300);
      await w.t.finishInProgressScheduledFunctions();
    }
    const went = sent().length;
    expect(went).toBeLessThan(6);
    await w.hq.mutation(api.releases.cancel, { editionId: second });
    await wait(w.t, DAY);
    expect(sent().length).toBe(went);
    expect((await w.rows()).filter((row) => row.state === "skipped")).toHaveLength(6 - went);
  });

  it("while sending is off, which is how it starts, and it can't be turned on half ready", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    ship([note("a")]);
    const id = await w.draft(["a"]);
    expect(await refusal(w.approve(id))).toMatch(/Sending is off/);
    expect(await refusal(w.hq.mutation(api.releases.setSending, { on: true }))).toMatch(/Type SEND/);
    process.env.RELEASE_EMAILS = "off";
    expect(await refusal(w.open())).toMatch(/Not ready yet.*RELEASE_EMAILS/);
    process.env.RELEASE_EMAILS = "on";
    delete process.env.ACTION_LINK_SECRET;
    expect(await refusal(w.open())).toMatch(/Unsubscribe/);
    expect(mockEmailOutbox).toEqual([]);
  });
});

describe("right away", () => {
  it("goes once, to one person, as soon as the approved words are live, however often it is approved, checked or ticked", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test", { frequency: "major" });
    await w.open();
    const proposed = note("a");
    const id = await w.draft([]);
    const { revision } = await w.edition(id);
    // Written before the release that carries it. Without evidence of its own it can't be approved.
    const items = [{ entry: proposed, rule: { agents: [], fullPlan: false, roles: ["owner" as const] } }];
    await w.hq.mutation(api.releases.save, { editionId: id, revision, subject: "", preheader: "", intro: "", items });
    expect(await refusal(w.approve(id))).toMatch(/record what shows it is live/);
    await w.hq.mutation(api.releases.save, { editionId: id, revision: revision + 1, subject: "", preheader: "", intro: "", items: [{ ...items[0], evidence: { availableOn: "2027-01-05", note: "Opened it in a production workspace", reference: "deploy 12" } }] });
    await w.approve(id);
    await w.approve(id);
    await wait(w.t, HOUR);
    expect(mockEmailOutbox).toEqual([]);

    ship([proposed]);
    await Promise.all([w.t.action(internal.releaseWorker.check, { editionId: id }), w.t.action(internal.releaseWorker.check, { editionId: id })]);
    await wait(w.t, 2 * HOUR);
    expect(sentTo()).toEqual(["olive@one.test"]);
    expect(mockEmailOutbox).toHaveLength(1);
    expect((await w.edition(id)).status).toBe("sent");
    const [mail] = sent();
    expect(mail.from).toMatch(/^"Selestial" </);
    expect(mail.headers).toMatchObject({ "List-Unsubscribe": expect.stringContaining("/notify/unsubscribe?t=rn-"), "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    for (const words of [mail.html, mail.text]) {
      expect(words).toContain("Sample a");
      expect(words).toContain("/n/unsubscribe#rn-");
      expect(words).toContain("Executive Place");
      // What staff know about it stays with staff.
      expect(words).not.toMatch(/production workspace|deploy 12|Spruce/);
    }
  });

  it("an approval that never sees its note go live ends, and says so", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a")], { page: false });
    const id = await w.draft(["a"]);
    await w.approve(id);
    await wait(w.t, 15 * DAY);
    expect(await w.edition(id)).toMatchObject({ status: "needs_review", hold: { reason: expect.stringMatching(/didn.t go live in time/) } });
    ship([note("a")]);
    await wait(w.t, DAY);
    expect(mockEmailOutbox).toEqual([]);
  });

  it("refuses an approval of a count or a revision that isn't the one on screen", async () => {
    const w = await world();
    const spruce = await w.company("Spruce");
    await w.member(spruce, "olive@one.test");
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    await w.member(spruce, "max@one.test");
    expect(await refusal(w.hq.mutation(api.releases.approve, { editionId: id, revision: 1, mode: "send_when_live", eligible: 1 }))).toMatch(/now reaches 2 people, not the 1/);
    expect(await refusal(w.hq.mutation(api.releases.approve, { editionId: id, revision: 9, mode: "send_when_live", eligible: 2 }))).toMatch(/changed since/);
  });
});

describe("on time", () => {
  it("is Friday at 10 and the first Monday at 10 in New York, on both sides of a clock change", () => {
    const zone = "America/New_York";
    const weekly = { weekday: 5, minute: 600 };
    expect(new Date(nextWeekly(TUESDAY_9AM, zone, weekly)).toISOString()).toBe("2027-01-08T15:00:00.000Z");
    // Clocks go forward on 14 March 2027 and back on 7 November 2027.
    expect(new Date(nextWeekly(Date.UTC(2027, 2, 13), zone, weekly)).toISOString()).toBe("2027-03-19T14:00:00.000Z");
    expect(new Date(nextWeekly(Date.UTC(2027, 10, 6), zone, weekly)).toISOString()).toBe("2027-11-12T15:00:00.000Z");
    expect(new Date(nextMonthly(TUESDAY_9AM, zone, { minute: 600 })).toISOString()).toBe("2027-02-01T15:00:00.000Z");
    expect(new Date(nextMonthly(Date.UTC(2027, 10, 1, 16), zone, { minute: 600 })).toISOString()).toBe("2027-12-06T15:00:00.000Z");
    // At the very minute, the next one is a week away. A time the clocks skip still has an answer on that day.
    expect(new Date(nextWeekly(Date.UTC(2027, 0, 8, 15), zone, weekly)).toISOString()).toBe("2027-01-15T15:00:00.000Z");
    expect(new Date(nextWeekly(Date.UTC(2027, 2, 13), zone, { weekday: 0, minute: 150 })).toISOString().slice(0, 10)).toBe("2027-03-14");
    expect(sendTimeWords(Date.UTC(2027, 6, 5, 14), zone)).toBe("Monday, July 5, 2027 at 10:00 AM EDT");
  });

  it("gathers a week's notes two days ahead, goes on Friday only if approved, and carries late ones to the next", async () => {
    const w = await world();
    const spruce = await w.company("Spruce");
    await w.member(spruce, "weekly@one.test", { frequency: "weekly" });
    await w.member(spruce, "major@one.test", { frequency: "major" });
    await w.open();
    await w.hq.mutation(api.releases.saveSettings, { timezone: "America/New_York", weekly: { prepare: true, weekday: 5, minute: 600 }, monthly: { prepare: false, minute: 600 } });
    ship([note("fix", { category: "fixed" }), note("big")]);
    const friday = Date.UTC(2027, 0, 8, 15);
    await until(w.t, friday - DAY);
    const [digest] = await w.t.run((ctx) => ctx.db.query("releaseEditions").collect());
    expect(digest).toMatchObject({ key: "weekly:product:2027-01-08", status: "needs_review", sendAt: friday });
    expect(digest.items.map((item) => item.entry.id)).toEqual(["big", "fix"]);
    // Shipped after the draft: not in it, and not slipped into it.
    ship([note("late")]);
    await w.approve(digest._id, "schedule", friday);
    await until(w.t, friday - 10 * MINUTE);
    expect(mockEmailOutbox).toEqual([]);
    await until(w.t, friday + 5 * MINUTE);
    expect(sentTo()).toEqual(["weekly@one.test"]);
    expect(sent()[0].text).not.toContain("Sample late");

    await until(w.t, friday + 6 * DAY);
    const next = await w.t.run((ctx) => ctx.db.query("releaseEditions").withIndex("by_key", (q) => q.eq("key", "weekly:product:2027-01-15")).unique());
    expect(next?.items.map((item) => item.entry.id)).toEqual(["late"]);
    // Nobody approved this one. Its hour passes, and it says so.
    await until(w.t, friday + 8 * DAY);
    expect((await w.edition(next!._id)).hold?.reason).toMatch(/time passed without an approval/);
    expect(sent()).toHaveLength(1);
  });

  it("a digest leaves out what an announcement already said, and history", async () => {
    const w = await world();
    ship([note("old")]);
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    await w.hq.mutation(api.releases.saveSettings, { timezone: "America/New_York", weekly: { prepare: true, weekday: 5, minute: 600 }, monthly: { prepare: false, minute: 600 } });
    ship([note("big"), note("small")]);
    await w.approve(await w.draft(["big"]));
    await until(w.t, Date.UTC(2027, 0, 7, 15));
    const digest = await w.t.run((ctx) => ctx.db.query("releaseEditions").withIndex("by_key", (q) => q.eq("key", "weekly:product:2027-01-08")).unique());
    expect(digest?.items.map((item) => item.entry.id)).toEqual(["small"]);
  });

  it("recaps on the first Monday, for people who chose monthly, and skips anyone it has nothing new for", async () => {
    const w = await world();
    const spruce = await w.company("Spruce");
    await w.member(spruce, "monthly@one.test", { frequency: "monthly" });
    await w.member(spruce, "weekly@one.test", { frequency: "weekly" });
    await w.open();
    ship([note("one"), note("two")]);
    await w.approve(await w.draft(["one", "two"], "weekly"), "schedule", Date.UTC(2027, 0, 8, 15));
    await w.hq.mutation(api.releases.saveSettings, { timezone: "America/New_York", weekly: { prepare: false, weekday: 5, minute: 600 }, monthly: { prepare: true, minute: 600 } });
    const monday = Date.UTC(2027, 1, 1, 15);
    await until(w.t, monday - DAY);
    expect(sentTo()).toEqual(["weekly@one.test"]);
    const recap = await w.t.run((ctx) => ctx.db.query("releaseEditions").withIndex("by_key", (q) => q.eq("key", "monthly:product:2027-02-01")).unique());
    expect((await w.hq.query(api.releases.audience, { editionId: recap!._id }))?.why).toEqual([expect.objectContaining({ reason: "already_had", count: 1 })]);
    await w.approve(recap!._id, "schedule", monday);
    await until(w.t, monday + 5 * MINUTE);
    expect(sentTo()).toEqual(["monthly@one.test", "weekly@one.test"]);
  });

  it("a missed time needs a new one, and isn't sent late", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    await w.approve(id, "schedule", Date.now() + HOUR);
    await w.hq.mutation(api.releases.pauseAll, { reason: "Looking into something" });
    await wait(w.t, 9 * HOUR);
    await w.hq.mutation(api.releases.resumeAll, {});
    await wait(w.t, HOUR);
    expect(await w.edition(id)).toMatchObject({ status: "needs_review", hold: { reason: expect.stringMatching(/time passed/) } });
    expect(mockEmailOutbox).toEqual([]);
  });
});

describe("the right part, to the right people", () => {
  it("tells each plan only about what it has: in the notes, the subject, the preheader and the button", async () => {
    const w = await world();
    await w.member(await w.company("Full", "operate"), "full@one.test");
    await w.member(await w.company("Launch", "essentials"), "launch@one.test");
    await w.member(await w.company("Hiring", "recruiter"), "recruiter@one.test");
    await w.open();
    ship([note("hiring", { area: "recruiter" }), note("visits", { area: "dispatch" }), note("ads", { area: "marketing", links: [{ label: "Open Marketing", href: "/app/marketing" }] })]);
    const id = await w.draft(["ads", "visits", "hiring"], "weekly");
    const row = await w.edition(id);
    await w.hq.mutation(api.releases.save, { editionId: id, revision: row.revision, subject: "Marketing has news", preheader: "Sample ads and more", intro: "Marketing leads this week.", cta: { label: "Open Marketing", href: "/app/marketing" }, items: row.items });
    const shown = await w.hq.query(api.releases.audience, { editionId: id });
    expect(shown?.versions.map((version) => version.count)).toEqual([1, 1, 1]);
    await w.approve(id, "schedule", Date.now() + HOUR);
    await wait(w.t, 2 * HOUR);
    const mail = Object.fromEntries(sent().map((row) => [row.to, row]));
    expect(Object.keys(mail).sort()).toEqual(["full@one.test", "launch@one.test", "recruiter@one.test"]);
    expect(mail["full@one.test"].subject).toBe("Marketing has news");
    for (const [to, not] of [["launch@one.test", ["ads", "Marketing"]], ["recruiter@one.test", ["ads", "Marketing", "Sample visits"]]] as const)
      for (const word of not) expect(`${mail[to].subject} ${mail[to].html} ${mail[to].text}`, `${to} reads ${word}`).not.toContain(word === "ads" ? "Sample ads" : word);
    expect(mail["recruiter@one.test"].text).toContain("Sample hiring");
    expect(mail["launch@one.test"].text).toContain("Sample visits");
  });

  it("can be kept to plans with a feature no agent owns", async () => {
    const w = await world();
    await w.member(await w.company("Full", "operate"), "operate@one.test");
    await w.member(await w.company("Launch", "essentials"), "launch@one.test");
    await w.open();
    ship([note("flows")]);
    const id = await w.draft(["flows"]);
    const row = await w.edition(id);
    await w.hq.mutation(api.releases.save, { editionId: id, revision: row.revision, subject: "", preheader: "", intro: "", items: [{ entry: row.items[0].entry, rule: { agents: [], fullPlan: false, feature: "advanced_workflows", roles: ["owner"] } }] });
    await w.approve(id);
    await wait(w.t, HOUR);
    expect(sentTo()).toEqual(["operate@one.test"]);
    expect((await w.edition(id)).approval?.audienceWords).toMatch(/^Owners on a plan with Advanced workflow/);
  });

  it("counts only as far as one read can go, and says so", async () => {
    const w = await world();
    const spruce = await w.company("Spruce");
    await w.t.run(async (ctx) => {
      for (let i = 0; i < 2600; i += 1) await ctx.db.insert("members", { companyId: spruce, email: `m${String(i).padStart(4, "0")}@one.test`, name: "m", role: "office", status: "active", createdAt: 0 });
    });
    ship([note("a")]);
    expect(await w.hq.query(api.releases.audience, { editionId: await w.draft(["a"]) })).toMatchObject({ eligible: 0, excluded: 2500, partial: true });
  });

  it("writes once to someone in two companies, about all of it, naming neither", async () => {
    const w = await world();
    await w.member(await w.company("Harbor Pine", "recruiter"), "both@one.test");
    await w.member(await w.company("Cedar Row", "essentials"), "both@one.test");
    await w.open();
    ship([note("hiring", { area: "recruiter" }), note("visits", { area: "dispatch" })]);
    await w.approve(await w.draft(["hiring", "visits"]));
    await wait(w.t, HOUR);
    expect(sentTo()).toEqual(["both@one.test"]);
    expect(sent()[0].text).toContain("Sample hiring");
    expect(sent()[0].text).toContain("Sample visits");
    expect(sent()[0].html).not.toMatch(/Harbor Pine|Cedar Row/);
  });

  it("sends developer changes to Owners with access who asked for them, and to nobody else", async () => {
    const w = await world();
    const access = await w.company("With access");
    await w.t.run((ctx) => ctx.db.insert("developerAccess", { companyId: access, status: "granted", history: [], updatedAt: 0 }));
    await w.member(access, "dev@one.test", { developers: true });
    await w.member(access, "manager@one.test", { developers: true }, { role: "manager" });
    await w.member(access, "not-asked@one.test");
    await w.member(await w.company("Without"), "no-access@one.test", { developers: true });
    await w.open();
    ship([note("api", { audience: "developers", area: "api" }), note("a")]);
    const id = await w.draft(["api"], "announcement", "developers");
    await w.approve(id);
    await wait(w.t, HOUR);
    expect(sentTo()).toEqual(["dev@one.test"]);
    // The two never share an email.
    const mixed = await w.draft(["a"]);
    const row = await w.edition(mixed);
    await w.hq.mutation(api.releases.save, { editionId: mixed, revision: row.revision, subject: "", preheader: "", intro: "", items: [...row.items, { entry: note("api", { audience: "developers", area: "api" }), rule: { agents: [], fullPlan: false, roles: ["owner"] } }] });
    expect(await refusal(w.approve(mixed))).toMatch(/for developers/);
  });

  it("reads what is true when it goes: an opt-out, a changed plan or a blocked address after scheduling", async () => {
    const w = await world();
    const spruce = await w.company("Spruce");
    const birch = await w.company("Birch");
    await w.member(spruce, "stays@one.test");
    const left = await w.member(spruce, "left@one.test");
    await w.member(birch, "downgraded@one.test");
    await w.member(spruce, "blocked@one.test");
    await w.member(spruce, "on-the-list@one.test");
    await w.open();
    ship([note("ads", { area: "marketing" })]);
    await w.approve(await w.draft(["ads"]), "schedule", Date.now() + DAY);
    await wait(w.t, HOUR);
    await w.t.run(async (ctx) => {
      const prefs = (await ctx.db.query("notificationPreferences").collect()).find((row) => row.memberId === left)!;
      await ctx.db.patch(prefs._id, { email: [{ category: "product", on: false, at: Date.now(), via: "settings" }] });
      await ctx.db.patch(birch, { plan: "essentials" });
      await ctx.db.insert("noticeSuppressions", { address: "blocked@one.test", reason: "bounce", at: Date.now() });
      await ctx.db.insert("growthSuppressions", { address: "on-the-list@one.test", channel: "email", reason: "Asked to stop", at: Date.now() });
    });
    await wait(w.t, DAY);
    expect(sentTo()).toEqual(["stays@one.test"]);
  });

  it("a corrected note is not sent again to anyone who had it", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a")]);
    await w.approve(await w.draft(["a"]));
    await wait(w.t, HOUR);
    ship([note("a", { body: "Better words." })]);
    const again = await w.draft(["a"]);
    expect(await refusal(w.approve(again))).toMatch(/Nobody would get this email/);
    expect(sent()).toHaveLength(1);
  });
});

describe("stopping", () => {
  async function going(people = 8) {
    const w = await world();
    const spruce = await w.company("Spruce");
    for (let i = 0; i < people; i += 1) await w.member(spruce, `p${i}@one.test`);
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    await w.approve(id);
    for (let i = 0; i < 60 && sent().length < 2; i += 1) {
      vi.advanceTimersByTime(300);
      await w.t.finishInProgressScheduledFunctions();
    }
    expect(sent().length).toBeGreaterThan(0);
    expect(sent().length).toBeLessThan(people);
    return { w, id, went: sent().length };
  }

  it("a pause holds the rest, and going on sends each of them once", async () => {
    const { w, id, went } = await going();
    await w.hq.mutation(api.releases.pause, { editionId: id, reason: "A typo" });
    await wait(w.t, HOUR);
    expect(sent()).toHaveLength(went);
    await w.hq.mutation(api.releases.resume, { editionId: id });
    await wait(w.t, HOUR);
    expect(sentTo()).toEqual(Array.from({ length: 8 }, (_, i) => `p${i}@one.test`));
    expect(mockEmailOutbox).toHaveLength(8);
    expect((await w.edition(id)).status).toBe("sent");
  });

  it("the stop for everything holds it too, and only someone who may approve lifts it", async () => {
    const { w, went } = await going();
    await w.hq.mutation(api.releases.pauseAll, { reason: "Checking" });
    await wait(w.t, HOUR);
    expect(sent()).toHaveLength(went);
    const stale = await w.staff("zoe", "admin", [60, 60]);
    expect(await refusal(stale.mutation(api.releases.resumeAll, {}))).toBeTruthy();
    await w.hq.mutation(api.releases.resumeAll, {});
    await wait(w.t, HOUR);
    expect(mockEmailOutbox).toHaveLength(8);
  });

  it("a rollback part way stops the rest for a person; a page that can't be read is waited for", async () => {
    const { w, id, went } = await going();
    site.down = true;
    // The next tick's reading of the page.
    await w.t.action(internal.releaseWorker.check, { editionId: id });
    await wait(w.t, 20 * MINUTE);
    const held = sent().length;
    expect((await w.edition(id)).status).toBe("sending");
    site.down = false;
    rollBack("a");
    await wait(w.t, 20 * MINUTE);
    expect(await w.edition(id)).toMatchObject({ status: "paused", hold: { reason: expect.stringMatching(/Stopped/) } });
    expect(sent().length).toBe(held);
    expect(held).toBeGreaterThanOrEqual(went);
  });
});

describe("delivery", () => {
  async function one(address: string) {
    const w = await world();
    await w.member(await w.company("Spruce"), address);
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    await w.approve(id);
    const row = async () => (await w.rows())[0];
    return { w, id, row };
  }

  it("tries again after a busy answer, under the same key, with a longer wait each time", async () => {
    const { w, id, row } = await one("x@busy.test");
    await wait(w.t, HOUR);
    expect(mockEmailOutbox.map((mail) => mail.result)).toEqual(["failed", "failed", "accepted"]);
    expect(new Set(mockEmailOutbox.map((mail) => `${mail.idempotencyKey}${mail.html}`)).size).toBe(1);
    expect(await row()).toMatchObject({ state: "accepted", attempts: 3 });
    expect((await w.edition(id)).status).toBe("sent");
  });

  it("doesn't try again after a refusal", async () => {
    const { w, id, row } = await one("x@fail.test");
    await wait(w.t, DAY);
    expect(mockEmailOutbox).toHaveLength(1);
    expect((await row()).state).toBe("failed");
    expect((await w.edition(id)).status).toBe("failed");
  });

  it("asks once more about a send with no answer, then leaves it to a person", async () => {
    const { w, row } = await one("x@throw.test");
    await wait(w.t, 3 * DAY);
    expect(mockEmailOutbox).toHaveLength(2);
    expect(new Set(mockEmailOutbox.map((mail) => mail.idempotencyKey)).size).toBe(1);
    expect((await row()).state).toBe("unconfirmed");
  });

  it("a worker that dies after the service took the email doesn't make a second one", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    await w.approve(id);
    await w.t.action(internal.releaseWorker.check, { editionId: id });
    await w.t.mutation(internal.releaseWorker.list, { editionId: id });
    const [row] = await w.rows();
    // The worker claims it and hands it over. Then it is gone, before it could write down the answer.
    const claimed = (await w.t.mutation(internal.releaseWorker.claim, { deliveryId: row._id }))!;
    const { mockEmailProvider } = await import("./lib/email/provider");
    await mockEmailProvider.send({ to: claimed.to, ...claimed.message, idempotencyKey: claimed.key });
    expect((await w.rows())[0].state).toBe("sending");
    await wait(w.t, HOUR);
    expect(sent()).toHaveLength(1);
    expect(new Set(mockEmailOutbox.map((mail) => mail.idempotencyKey)).size).toBe(1);
    expect((await w.rows())[0]).toMatchObject({ state: "accepted", reconciled: true });
    expect((await w.edition(id)).status).toBe("sent");
  });

  it("never repeats a try the service may have forgotten", async () => {
    const { w, id, row } = await one("x@busy.test");
    await flush(w.t);
    expect(mockEmailOutbox).toHaveLength(1);
    await w.hq.mutation(api.releases.pause, { editionId: id, reason: "Overnight" });
    await wait(w.t, 2 * DAY);
    await w.hq.mutation(api.releases.resume, { editionId: id });
    await wait(w.t, HOUR);
    expect(mockEmailOutbox).toHaveLength(1);
    expect((await row()).state).toBe("unconfirmed");
  });

  it("two workers can't both take one", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    await w.approve(id);
    await w.t.action(internal.releaseWorker.check, { editionId: id });
    await w.t.mutation(internal.releaseWorker.list, { editionId: id });
    const [row] = await w.rows();
    const took = await Promise.all([1, 2, 3].map(() => w.t.action(internal.releaseWorker.deliver, { deliveryId: row._id })));
    expect(took.filter((answer) => answer === "accepted")).toHaveLength(1);
    expect(mockEmailOutbox).toHaveLength(1);
  });

  it("tells accepted from delivered, and takes reports twice and out of order", async () => {
    const { w, id, row } = await one("olive@one.test");
    await wait(w.t, 10 * MINUTE);
    const results = async () => (await w.hq.query(api.releases.get, { editionId: id }))!.results!;
    expect(await results()).toMatchObject({ accepted: 1, delivered: 0 });
    await report(w, "olive@one.test", "delivered", "evt-1");
    await report(w, "olive@one.test", "delivered", "evt-1");
    expect(await results()).toMatchObject({ accepted: 1, delivered: 1 });
    await report(w, "olive@one.test", "complained", "evt-2");
    // A late "delivered" doesn't undo a spam report.
    await report(w, "olive@one.test", "delivered", "evt-3");
    expect((await row()).state).toBe("complained");
    expect(await results()).toMatchObject({ complained: 1, delivered: 1 });
    expect(JSON.stringify(await results())).not.toContain("@");
  });

  it("applies a report that came before the service's own answer", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    await w.approve(id);
    await w.t.action(internal.releaseWorker.check, { editionId: id });
    await w.t.mutation(internal.releaseWorker.list, { editionId: id });
    const [row] = await w.rows();
    await w.t.mutation(internal.releaseWorker.claim, { deliveryId: row._id });
    await report(w, "olive@one.test", "delivered");
    await w.t.mutation(internal.releaseWorker.settle, { deliveryId: row._id, outcome: "accepted", provider: "mock", providerMessageId: `mock-${row.idempotencyKey}` });
    expect((await w.rows())[0].state).toBe("delivered");
  });

  it("a bounce blocks the address; a spam report stops news everywhere but not the notices they need", async () => {
    const w = await world();
    const spruce = await w.company("Spruce");
    const birch = await w.company("Birch");
    await w.member(spruce, "bounces@one.test");
    await w.member(spruce, "spam@one.test");
    await w.member(birch, "spam@one.test");
    await w.open();
    ship([note("a"), note("b")]);
    await w.approve(await w.draft(["a"]));
    await wait(w.t, 10 * MINUTE);
    await report(w, "bounces@one.test", "bounced");
    await report(w, "spam@one.test", "complained");
    const blocks = await w.t.run((ctx) => ctx.db.query("noticeSuppressions").collect());
    expect(blocks.map((row) => row.address)).toEqual(["bounces@one.test"]);
    const prefs = await w.t.run((ctx) => ctx.db.query("notificationPreferences").collect());
    expect(prefs.filter((row) => row.email.some((entry) => !entry.on && entry.via === "complaint"))).toHaveLength(2);
    expect(await refusal(w.approve(await w.draft(["b"])))).toMatch(/Nobody would get/);
  });

  it("refuses a webhook with a wrong signature, and counts a click once", async () => {
    const { w, row } = await one("olive@one.test");
    await wait(w.t, 10 * MINUTE);
    process.env.RESEND_WEBHOOK_SECRET = `whsec_${btoa("test-only-webhook-secret-0123456789")}`;
    try {
      const { _id, idempotencyKey } = await row();
      await w.t.run((ctx) => ctx.db.patch(_id, { provider: "resend" }));
      const send = async (event: object, good = true, id = "msg_1") => {
        const body = JSON.stringify(event);
        const stamp = String(Math.floor(Date.now() / 1000));
        const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("test-only-webhook-secret-0123456789"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
        const signature = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${stamp}.${body}`)))));
        return w.t.fetch("/webhooks/resend", { method: "POST", headers: { "svix-id": id, "svix-timestamp": stamp, "svix-signature": `v1,${good ? signature : btoa("no")}` }, body });
      };
      const data = { email_id: `mock-${idempotencyKey}`, click: { link: "https://docs.example.test/changelog", ipAddress: "203.0.113.9", userAgent: "x" } };
      expect((await send({ type: "email.bounced", data }, false)).status).toBeGreaterThanOrEqual(400);
      expect((await row()).state).toBe("accepted");
      expect((await send({ type: "email.clicked", data })).status).toBe(200);
      const at = (await row()).clickedAt;
      expect(at).toBeDefined();
      vi.advanceTimersByTime(MINUTE);
      await send({ type: "email.clicked", data }, true, "msg_2");
      expect((await row()).clickedAt).toBe(at);
      expect(JSON.stringify(await row())).not.toMatch(/203\.0\.113|docs\.example\.test/);
      expect((await send({ type: "email.delivered", data }, true, "msg_3")).status).toBe(200);
      expect((await row()).state).toBe("delivered");
    } finally {
      delete process.env.RESEND_WEBHOOK_SECRET;
    }
  });
});

describe("choosing", () => {
  it("how often is the person's own, needs Product news to be on, and never turns it on", async () => {
    const w = await world();
    const { as, companyId } = await signedUp(w.t, "olive", "Spruce Cleaning");
    const choose = () => as.mutation(api.notifications.setProductNews, { companyId, frequency: "weekly", developers: false });
    expect(await refusal(choose())).toMatch(/Turn on Product news first/);
    ship([note("a")]);
    const id = await w.draft(["a"], "weekly");
    const reached = async () => (await w.hq.query(api.releases.audience, { editionId: id }))!;
    expect(await reached()).toMatchObject({ eligible: 0, why: [{ reason: "no_choice" }] });
    await as.mutation(api.notifications.setEmail, { companyId, category: "product", on: true });
    // On, and nothing more said: big changes only, as the setting always promised.
    expect((await as.query(api.notifications.mine, { companyId })).productNews).toEqual({ frequency: "major", developers: false, developersOffered: false });
    expect(await reached()).toMatchObject({ eligible: 0, why: [{ reason: "frequency" }] });
    await choose();
    expect(await reached()).toMatchObject({ eligible: 1 });
    const { as: other, companyId: second } = await signedUp(w.t, "ben", "Birch Cleaning");
    expect(await refusal(other.mutation(api.notifications.setProductNews, { companyId, frequency: "major", developers: false }))).toMatch(/not found/i);
    expect((await other.query(api.notifications.mine, { companyId: second })).productNews.frequency).toBe("major");
  });
});

describe("leaving", () => {
  async function arrived() {
    const w = await world();
    const spruce = await w.company("Spruce");
    const birch = await w.company("Birch");
    await w.member(spruce, "olive@one.test");
    await w.member(birch, "olive@one.test");
    await w.open();
    ship([note("a"), note("b")]);
    await w.approve(await w.draft(["a"]));
    await wait(w.t, 10 * MINUTE);
    return { w, token: /\/n\/unsubscribe#(\S+)/.exec(sent()[0].text)![1] };
  }

  it("the page asks first, then stops it in every company at once", async () => {
    const { w, token } = await arrived();
    expect(await w.t.query(api.notifications.unsubscribeInfo, { token })).toMatchObject({ company: "Selestial", label: "Product news", off: false, everywhere: true });
    expect(await w.t.mutation(api.notifications.unsubscribe, { secret: "test-form-secret", token })).toEqual({ ok: true });
    expect(await w.t.query(api.notifications.unsubscribeInfo, { token })).toMatchObject({ off: true });
    expect((await w.rows())[0].unsubscribedAt).toBeDefined();
    expect(await refusal(w.approve(await w.draft(["b"])))).toMatch(/Nobody would get/);
  });

  it("the mail program's own button works with one POST, and opening its address changes nothing", async () => {
    const { w, token } = await arrived();
    await w.t.fetch(`/notify/unsubscribe?t=${encodeURIComponent(token)}`, { method: "GET", redirect: "manual" } as RequestInit);
    expect((await w.t.query(api.notifications.unsubscribeInfo, { token }))?.off).toBe(false);
    const answer = await w.t.fetch(`/notify/unsubscribe?t=${encodeURIComponent(token)}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
    expect(answer.status).toBeLessThan(300);
    expect((await w.t.query(api.notifications.unsubscribeInfo, { token }))?.off).toBe(true);
  });

  it("a token that was changed does nothing", async () => {
    const { w, token } = await arrived();
    const wrong = `${token.slice(0, -2)}xx`;
    expect(await w.t.query(api.notifications.unsubscribeInfo, { token: wrong })).toBeNull();
    expect(await w.t.mutation(api.notifications.unsubscribe, { secret: "test-form-secret", token: wrong })).toMatchObject({ ok: false });
  });
});

describe("what HQ shows", () => {
  it("keeps the public changelog's words for a note that is public, whatever is typed over them", async () => {
    const w = await world();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    const row = await w.edition(id);
    await w.hq.mutation(api.releases.save, { editionId: id, revision: row.revision, subject: "", preheader: "", intro: "", items: [{ ...row.items[0], entry: { ...row.items[0].entry, body: "A second version." } }] });
    expect((await w.edition(id)).items[0].entry.body).toBe(note("a").body);
  });

  it("refuses private words, and records who approved what", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a")]);
    const id = await w.draft(["a"]);
    const row = await w.edition(id);
    await w.hq.mutation(api.releases.save, { editionId: id, revision: row.revision, subject: "Fixed in #552", preheader: "", intro: "", items: row.items });
    expect(await refusal(w.approve(id))).toMatch(/pull request/);
    await w.hq.mutation(api.releases.save, { editionId: id, revision: row.revision + 1, subject: "Good words", preheader: "", intro: "", items: row.items });
    await w.approve(id);
    const log = await w.t.run((ctx) => ctx.db.query("growthAudit").collect());
    expect(log.find((entry) => entry.kind === "release_approved_email")?.detail).toMatch(/Good words \(revision 3\), 1 person/);
    expect((await w.edition(id)).approval).toMatchObject({ revision: 3, mode: "send_when_live", eligible: 1, audienceWords: expect.stringContaining("Owners") });
  });

  it("refuses to announce a limited release, on the page or by email", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    for (const [id, extra] of [["a", { who: "Companies in the pilot" }], ["b", { title: "Launch ads, now in beta" }], ["c", { body: "Try it by invitation." }]] as const) {
      ship([note(id, extra)]);
      const edition = await w.draft([id]);
      expect(await refusal(w.approve(edition)), id).toMatch(/limited release/);
      expect(await refusal(w.approve(edition, "publish_only")), id).toMatch(/limited release/);
    }
    // Everyday words that only look like one.
    ship([note("d", { body: "Accept an invitation from your team’s settings." })]);
    await w.approve(await w.draft(["d"]), "publish_only");
  });

  it("emails only major updates: the rest is on the updates page", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("small", { major: undefined })]);
    expect(await refusal(w.approve(await w.draft(["small"])))).toMatch(/only major updates are emailed/);
    expect(mockEmailOutbox).toEqual([]);
  });

  it("previews the same edition for a Dispatch-only and a full-platform reader, with made-up people only", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    ship([note("hiring", { area: "recruiter" }), note("visits", { area: "dispatch" })]);
    const shown = (await w.hq.query(api.releases.preview, { editionId: await w.draft(["hiring", "visits"], "weekly") }))!;
    const of = (id: string) => shown.find((row) => row.id === id)?.email;
    expect(of("full")?.titles).toEqual(["Sample visits", "Sample hiring"]);
    expect(of("dispatch")?.titles).toEqual(["Sample visits"]);
    expect(of("dispatch")?.html).not.toContain("Sample hiring");
    expect(JSON.stringify(shown)).not.toContain("olive@one.test");
    expect(mockEmailOutbox).toEqual([]);
  });

  it("deletes addresses after 180 days", async () => {
    const w = await world();
    await w.member(await w.company("Spruce"), "olive@one.test");
    await w.open();
    ship([note("a")]);
    await w.approve(await w.draft(["a"]));
    await wait(w.t, HOUR);
    vi.setSystemTime(Date.now() + 181 * DAY);
    await w.t.mutation(internal.releaseWorker.purge, {});
    expect(await w.rows()).toEqual([]);
  });
});

describe("a service notice", () => {
  const act = (id: string, extra = {}) => note(id, { category: "action_required", area: "booking", title: "Check what customers pay", body: "Forms that book instantly now take a payment.", steps: ["Open Booking rules.", "Choose what customers pay."], links: [{ label: "Open Booking rules", href: "/app/agents/sales/booking-forms?panel=rules" }], ...extra });
  type W = Awaited<ReturnType<typeof world>>;
  /** A published booking form, as the public page would read it. */
  const form = (w: W, companyId: Id<"companies">, by: Id<"members">, behavior: Partial<Definition["behavior"]> = {}, extra: { status?: "published" | "draft"; own?: string | null; services?: Partial<Definition["services"]> } = {}) =>
    w.t.run(async (ctx) => {
      const base = defaultDefinition("residential");
      const definition = { ...base, services: { ...base.services, offered: [{ serviceKey: "home", displayName: "", blurb: "", benefits: [], badge: "", hidden: false, ...(extra.own === undefined ? {} : { paymentPolicyId: extra.own }) }], ...extra.services }, behavior: { ...base.behavior, ...behavior } } as Definition;
      const experienceId = await ctx.db.insert("bookingExperiences", { companyId, name: "Home cleaning", slug: `home-${Math.random()}`, kind: "residential", status: extra.status ?? "published", draft: definition, draftRevision: 1, draftSavedAt: 0, draftSavedBy: "Olive", publishedVersion: 1, publishedAt: 0, draftDiffers: false, createdBy: by, createdAt: 0, updatedAt: 0 });
      await ctx.db.insert("bookingExperienceVersions", { companyId, experienceId, version: 1, definition, hash: "x", publishedBy: by, publishedAt: 0 });
      return experienceId;
    });

  it("reaches only Owners whose live form changed, wanted news or not, and says why it came", async () => {
    const w = await world();
    const affected = await w.company("Affected");
    const owner = await w.member(affected, "owner@affected.test", null);
    await w.member(affected, "manager@affected.test", { product: true }, { role: "manager" });
    await form(w, affected, owner);
    // Off is a choice about news. This isn't news.
    const second = await w.company("Said no to news");
    await form(w, second, await w.member(second, "off@second.test", { product: false }));
    // Nothing to act on: payment chosen, chosen on the service, requests only, not live, no form, or not on a full plan.
    const chose = await w.company("Chose");
    await form(w, chose, await w.member(chose, "chose@x.test"), { paymentPolicyId: "deposit" });
    const own = await w.company("Chose on the service");
    await form(w, own, await w.member(own, "own@x.test"), {}, { own: "deposit" });
    const asks = await w.company("Requests");
    await form(w, asks, await w.member(asks, "asks@x.test"), { mode: "estimate_request" });
    const hidden = await w.company("Draft");
    await form(w, hidden, await w.member(hidden, "draft@x.test"), {}, { status: "draft" });
    await w.member(await w.company("No form"), "none@x.test");
    const hiring = await w.company("Hiring", "recruiter");
    await form(w, hiring, await w.member(hiring, "hiring@x.test"));
    await w.open();
    ship([act("pay")]);
    const id = await w.service("pay");
    const count = await w.hq.query(api.releases.audience, { editionId: id });
    expect(count).toMatchObject({ eligible: 2 });
    expect(count!.why.find((row) => row.reason === "not_affected")?.count).toBe(5);
    expect((await w.hq.query(api.releases.get, { editionId: id }))!.items[0].ruleWords).toContain("with a live form that books instantly and no payment chosen");
    await w.approve(id);
    await wait(w.t, HOUR);
    expect(sentTo()).toEqual(["off@second.test", "owner@affected.test"]);
    const mail = sent()[0];
    expect(mail.text).toContain("What to do:\n1. Open Booking rules.\n2. Choose what customers pay.");
    expect(mail.text).toContain("because it changes how your account works. It isn’t product news.");
    expect(mail.text).not.toMatch(/unsubscribe/i);
    expect(Object.keys(mail.headers ?? {})).not.toContain("List-Unsubscribe");
  });

  it("counts what customers can book: not a hidden service, and two-visit offers while they are on sale", async () => {
    const w = await world();
    const service = (serviceKey: string, extra: { hidden?: boolean; paymentPolicyId?: string | null } = {}) => ({ serviceKey, displayName: "", blurb: "", benefits: [], badge: "", hidden: false, ...extra });
    const offer = (extra: { hidden?: boolean; paymentPolicyId?: string | null } = {}) => ({ id: "two", name: "Deep clean, then a regular one", blurb: "", badge: "", hidden: false, first: { serviceKey: "deep" }, second: { serviceKey: "home" }, minDays: 7, maxDays: 14, ...extra });
    const paid = service("home", { paymentPolicyId: "deposit" });
    const settings = (over: { mode?: "capacity" | "request"; pairs?: boolean }) => ({ scheduling: { mode: over.mode ?? ("capacity" as const), noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 }, ...(over.pairs ? { capabilities: { pairs: true } } : {}) });
    const add = async (name: string, services: Partial<Definition["services"]>, over: { mode?: "capacity" | "request"; pairs?: boolean } = {}) => {
      const companyId = await w.company(name);
      await form(w, companyId, await w.member(companyId, `${name}@x.test`, null), {}, { services });
      await w.t.run(async (ctx) => ctx.db.insert("bookingSettings", { ...defaultSettings((await ctx.db.get(companyId))!), companyId, ...settings(over) } as never));
    };
    // Told: a service, or a two-visit offer on sale, that nobody chose a payment for.
    await add("service", { offered: [paid, service("deep")] });
    await add("offer", { offered: [paid], pairs: [offer()] }, { pairs: true });
    await add("offer-own", { offered: [paid, service("deep", { paymentPolicyId: "deposit" })], pairs: [offer({ paymentPolicyId: null })] }, { pairs: true });
    // Not told: nothing a customer sees is on the default, or nothing is ever charged.
    await add("hidden-service", { offered: [paid, service("deep", { hidden: true })] });
    await add("hidden-offer", { offered: [paid], pairs: [offer({ hidden: true })] }, { pairs: true });
    await add("offers-off", { offered: [paid], pairs: [offer()] });
    await add("offer-paid", { offered: [paid], pairs: [offer({ paymentPolicyId: "deposit" })] }, { pairs: true });
    await add("all-hidden", { offered: [service("home", { hidden: true })] });
    await add("preferred-times", { offered: [service("home")] }, { mode: "request" });
    await w.open();
    ship([act("pay")]);
    const id = await w.service("pay");
    expect(await w.hq.query(api.releases.audience, { editionId: id })).toMatchObject({ eligible: 3, excluded: 6 });
    await w.approve(id);
    await wait(w.t, HOUR);
    expect(sentTo()).toEqual(["offer-own@x.test", "offer@x.test", "service@x.test"]);
  });

  it("isn't sent to an Owner who chose a payment, or whose address bounced, before it went", async () => {
    const w = await world();
    const companies = await Promise.all(["One", "Two", "Three"].map((name) => w.company(name)));
    const forms: Id<"bookingExperiences">[] = [];
    for (const [i, companyId] of companies.entries()) forms.push(await form(w, companyId, await w.member(companyId, `owner${i}@x.test`, null)));
    await w.open();
    ship([act("pay")]);
    const id = await w.service("pay");
    await w.approve(id, "schedule", TUESDAY_9AM + DAY);
    await w.t.run(async (ctx) => {
      const version = (await ctx.db.query("bookingExperienceVersions").collect()).find((row) => row.experienceId === forms[0])!;
      await ctx.db.patch(version._id, { definition: { ...version.definition, behavior: { ...version.definition.behavior, paymentPolicyId: "deposit" } } });
      await ctx.db.insert("noticeSuppressions", { address: "owner1@x.test", reason: "bounce", at: 0 });
    });
    await wait(w.t, DAY + HOUR);
    expect(sentTo()).toEqual(["owner2@x.test"]);
  });

  it("can't carry news, and can't go without saying who is affected", async () => {
    const w = await world();
    const companyId = await w.company("Spruce");
    await form(w, companyId, await w.member(companyId, "olive@one.test"));
    await w.open();
    ship([act("pay"), note("shiny")]);
    expect(await refusal(w.approve(await w.service("shiny")))).toMatch(/isn’t Action required/);
    expect(await refusal(w.approve(await w.service("pay", null)))).toMatch(/what makes a company affected/);
    expect(mockEmailOutbox).toEqual([]);
  });

  it("stops with everything else, and never goes twice", async () => {
    const w = await world();
    const companyId = await w.company("Spruce");
    await form(w, companyId, await w.member(companyId, "olive@one.test", null));
    await w.open();
    ship([act("pay")]);
    const id = await w.service("pay");
    await w.approve(id);
    await w.hq.mutation(api.releases.pauseAll, { reason: "Hold on" });
    await wait(w.t, HOUR);
    expect(sentTo()).toEqual([]);
    await w.hq.mutation(api.releases.resumeAll, {});
    await wait(w.t, HOUR);
    expect(sentTo()).toEqual(["olive@one.test"]);
    expect(await refusal(w.approve(await w.service("pay")))).toMatch(/Nobody would get this email/);
  });
});
