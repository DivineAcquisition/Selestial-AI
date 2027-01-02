/**
 * @vitest-environment edge-runtime
 *
 * The Inbox end to end (docs/inbox/00-architecture.md), against the mock texting provider: unread and views, notes
 * that tell the person named, snooze and done coming back on a new text, saved replies, a photo sent as MMS, a
 * picture received and kept, and the metered writing help. Nothing is sent to a real provider.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import { addMember, loseJob, refusal, sweepAfter } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { CREDIT_SOURCES, netPerCreditCentiCents, rateCostUsd, taskCost } from "./lib/billing/creditEconomics";
import { rateCard } from "./lib/billing/rateCards";
import { mockWriter } from "./lib/inbox/assist";
import { mockOutbox } from "./lib/messaging/provider";

type S = Awaited<ReturnType<typeof setup>>;

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

async function text(s: S, from: string, body: string, extra: Record<string, unknown> = {}) {
  await s.t.mutation(internal.inbound.telnyx, { eventId: `in-${Math.random()}`, to: s.smsNumber, from, body, receivedAt: Date.now(), ...extra });
}

async function conversationAt(s: S, address: string): Promise<Id<"smsConversations">> {
  return s.t.run(async (ctx) => (await ctx.db.query("smsConversations").withIndex("by_company_address", (q) => q.eq("companyId", s.companyId).eq("address", address)).first())!._id);
}

const overview = (s: S, as = s.as) => as.query(api.inbox.overview, { companyId: s.companyId });
const rowOf = async (s: S, id: Id<"smsConversations">, as = s.as) => (await overview(s, as)).rows.find((r) => r.conversationId === id)!;

describe("Inbox", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    undo();
    delete process.env.INBOX_AI_MODEL;
    mockWriter.answer = null;
    mockWriter.seen.length = 0;
  });

  it("lists a new text as unread until the person opens it, by name", async () => {
    const s = await setup(["Lena"]);
    await text(s, s.phone.Lena, "Running 10 min late");
    await flush(s.t);
    const id = await conversationAt(s, s.phone.Lena);
    const row = await rowOf(s, id);
    expect(row).toMatchObject({ name: "Lena", unread: true, preview: { direction: "in", text: "Running 10 min late" } });
    await s.as.mutation(api.inbox.markRead, { companyId: s.companyId, conversationId: id });
    expect((await rowOf(s, id)).unread).toBe(false);
  });

  it("a note naming a teammate tells them, puts it in their Needs you, and is never texted", async () => {
    const s = await setup(["Lena"]);
    const dana = await addMember(s.t, s.as, s.companyId, "dana", "manager");
    await text(s, s.phone.Lena, "Can I swap Friday?");
    await flush(s.t);
    const id = await conversationAt(s, s.phone.Lena);
    const sentBefore = mockOutbox.length;
    const result = await s.as.mutation(api.inbox.addNote, { companyId: s.companyId, conversationId: id, body: "@dana can you call her about Friday?" });
    expect(result.mentioned).toBe(1);
    const notices = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.notice?.event === "inbox_mention"));
    expect(notices).toHaveLength(1);
    const forDana = await rowOf(s, id, dana);
    expect(forDana.mentionsMe).toBe(true);
    expect(forDana.views).toContain("needs_you");
    // Opening it clears the mention for her.
    await dana.mutation(api.inbox.markRead, { companyId: s.companyId, conversationId: id });
    expect((await rowOf(s, id, dana)).mentionsMe).toBe(false);
    // A later mention, with no new text since she read it, also clears when she opens it.
    vi.advanceTimersByTime(60_000);
    await s.as.mutation(api.inbox.addNote, { companyId: s.companyId, conversationId: id, body: "@dana one more thing" });
    expect((await rowOf(s, id, dana)).mentionsMe).toBe(true);
    await dana.mutation(api.inbox.markRead, { companyId: s.companyId, conversationId: id });
    expect((await rowOf(s, id, dana)).mentionsMe).toBe(false);
    const thread = await s.as.query(api.inbox.thread, { companyId: s.companyId, conversationId: id });
    expect(thread?.items.find((i) => i.kind === "note")).toMatchObject({ body: "@dana can you call her about Friday?", mentions: ["dana"] });
    await flush(s.t);
    expect(mockOutbox.slice(sentBefore).filter((m) => m.to === s.phone.Lena)).toHaveLength(0);
  });

  it("done and snoozed conversations come back when the person texts again", async () => {
    const s = await setup(["Lena"]);
    await text(s, s.phone.Lena, "Thanks!");
    await flush(s.t);
    const id = await conversationAt(s, s.phone.Lena);
    await s.as.mutation(api.inbox.markDone, { companyId: s.companyId, conversationId: id });
    expect((await rowOf(s, id)).views).toEqual(["done"]);
    const threadOf = () => s.as.query(api.inbox.thread, { companyId: s.companyId, conversationId: id });
    expect((await threadOf())?.doneAt).not.toBeNull();
    vi.advanceTimersByTime(60_000);
    await text(s, s.phone.Lena, "Actually, one more thing");
    expect((await rowOf(s, id)).done).toBe(false);
    // The open conversation agrees with the list: no "Marked done" once they wrote again.
    expect((await threadOf())?.doneAt).toBeNull();

    expect(await refusal(s.as.mutation(api.inbox.snooze, { companyId: s.companyId, conversationId: id, until: Date.now() - 1 }))).toMatch(/future/);
    await s.as.mutation(api.inbox.snooze, { companyId: s.companyId, conversationId: id, until: Date.now() + 3 * 3600_000 });
    expect((await rowOf(s, id)).views).toContain("snoozed");
    vi.advanceTimersByTime(60_000);
    await text(s, s.phone.Lena, "Hello?");
    expect((await rowOf(s, id)).views).not.toContain("snoozed");
    expect((await threadOf())?.snoozedUntil).toBeNull();
  });

  it("saved replies fill in the person's first name and the company", async () => {
    const s = await setup(["Lena"]);
    await text(s, s.phone.Lena, "Hi");
    await flush(s.t);
    const id = await conversationAt(s, s.phone.Lena);
    const replyId = await s.as.mutation(api.inbox.saveReply, { companyId: s.companyId, title: "On our way", body: "Hi {first}, {company} is on the way!" });
    expect(await s.as.query(api.inbox.fillSavedReply, { companyId: s.companyId, replyId, conversationId: id })).toBe("Hi Lena, Alpha Cleaning is on the way!");
    expect((await overview(s)).replies).toEqual([expect.objectContaining({ title: "On our way", mine: true })]);
  });

  it("sends a photo as MMS from the Selestial number, and keeps it with the conversation", async () => {
    const s = await setup(["Lena"]);
    await text(s, s.phone.Lena, "Where's the key?");
    await flush(s.t);
    const id = await conversationAt(s, s.phone.Lena);
    const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob([JPEG], { type: "image/jpeg" })));
    const sent = await s.as.mutation(api.inbox.send, { companyId: s.companyId, conversationId: id, body: "It's in the lockbox here.", clientKey: "photo-key-1", photo: storageId });
    await flush(s.t);
    const out = mockOutbox.filter((m) => m.to === s.phone.Lena && m.result === "accepted");
    expect(out.at(-1)).toMatchObject({ body: "It's in the lockbox here.", mediaUrls: [expect.any(String)] });
    const message = await s.t.run(async (ctx) => ctx.db.get(sent.messageId));
    expect(message).toMatchObject({ hasMedia: true });
    const thread = await s.as.query(api.inbox.thread, { companyId: s.companyId, conversationId: id });
    const mine = thread!.items.find((i) => i.kind === "text" && i.id === sent.messageId);
    expect(mine).toMatchObject({ by: "You", photos: [expect.objectContaining({ state: "stored", url: expect.any(String) })] });
    // A photo nobody uploaded just now is refused.
    expect(await refusal(s.as.mutation(api.inbox.send, { companyId: s.companyId, conversationId: id, body: "Again", clientKey: "photo-key-2", photo: storageId }))).toMatch(/expired/);
  });

  it("keeps a picture a customer texted, fetched from the carrier at once", async () => {
    const s = await setup(["Lena"]);
    vi.stubGlobal("fetch", async (url: string) => {
      expect(url).toBe("https://media.telnyx.example/pic.jpg");
      return new Response(JPEG, { status: 200, headers: { "content-type": "image/jpeg", "content-length": String(JPEG.byteLength) } });
    });
    await text(s, s.phone.Lena, "", { media: 2, mediaItems: [{ url: "https://media.telnyx.example/pic.jpg", contentType: "image/jpeg", size: JPEG.byteLength }, { url: "https://media.telnyx.example/card.vcf", contentType: "text/vcard", size: 300 }] });
    await flush(s.t);
    const id = await conversationAt(s, s.phone.Lena);
    const thread = await s.as.query(api.inbox.thread, { companyId: s.companyId, conversationId: id });
    const received = thread!.items.find((i) => i.kind === "text" && i.direction === "in");
    expect(received && received.kind === "text" ? received.photos.map((p) => p.state).sort() : []).toEqual(["refused", "stored"]);
  });

  it.each([["soon", 25, "stored"], ["a day later", 25 * 60, "failed"]] as const)("a picture nobody fetched, found %s (%i minutes), ends as %s", async (_name, minutes, state) => {
    const s = await setup(["Lena"]);
    vi.stubGlobal("fetch", async () => new Response(JPEG, { status: 200, headers: { "content-type": "image/jpeg", "content-length": String(JPEG.byteLength) } }));
    await text(s, s.phone.Lena, "", { media: 1, mediaItems: [{ url: "https://media.telnyx.example/pic.jpg", contentType: "image/jpeg", size: JPEG.byteLength }] });
    await loseJob(s.t, "inboxMedia:fetchInbound");
    await sweepAfter(s.t, minutes * 60_000);
    const [picture] = await s.t.run((ctx) => ctx.db.query("inboxMedia").collect());
    expect(picture.state).toBe(state);
    if (state === "failed") expect(picture.reason).toContain("Ask them to send it again");
  });

  it("writing help is metered, goes only into the composer, and never brings in a price", async () => {
    const s = await setup(["Lena"]);
    process.env.INBOX_AI_MODEL = "mock";
    await text(s, s.phone.Lena, "Can you come Friday instead?");
    await flush(s.t);
    const id = await conversationAt(s, s.phone.Lena);
    mockWriter.answer = () => ({ ok: true, text: "Friday works! We'll confirm the time shortly." });
    const sentBefore = mockOutbox.length;
    await s.as.mutation(api.inbox.assist, { companyId: s.companyId, conversationId: id, kind: "suggest" });
    await flush(s.t);
    let thread = await s.as.query(api.inbox.thread, { companyId: s.companyId, conversationId: id });
    expect(thread!.assists[0]).toMatchObject({ kind: "suggest", state: "done", text: "Friday works! We'll confirm the time shortly." });
    expect(mockWriter.seen[0].lines.at(-1)).toEqual({ from: "customer", text: "Can you come Friday instead?" });
    const charged = await s.t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).filter((e) => e.task === "inbox_reply_assist"));
    expect(charged).toEqual([expect.objectContaining({ state: "completed", completedUnits: 1 })]);
    expect(mockOutbox.length).toBe(sentBefore);

    // A price that isn't in the conversation is never offered, and isn't charged.
    mockWriter.answer = () => ({ ok: true, text: "Sure, Friday is $90." });
    await s.as.mutation(api.inbox.assist, { companyId: s.companyId, conversationId: id, kind: "suggest" });
    await flush(s.t);
    thread = await s.as.query(api.inbox.thread, { companyId: s.companyId, conversationId: id });
    expect(thread!.assists[0]).toMatchObject({ state: "failed", problem: expect.stringMatching(/\$90/) });
    const all = await s.t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).filter((e) => e.task === "inbox_reply_assist"));
    expect(all.filter((e) => e.state === "completed")).toHaveLength(1);

    // Rewriting needs words to rewrite.
    expect(await refusal(s.as.mutation(api.inbox.assist, { companyId: s.companyId, conversationId: id, kind: "shorter" }))).toMatch(/Write something first/);
  });

  it("says plainly when writing help isn't priced", async () => {
    const s = await setup(["Lena"]);
    process.env.INBOX_AI_MODEL = "mock";
    process.env.BILLING_RATE_CARD = "2026-11";
    await text(s, s.phone.Lena, "Hi");
    await flush(s.t);
    const id = await conversationAt(s, s.phone.Lena);
    expect((await overview(s)).ai).toEqual({ available: false, why: expect.stringMatching(/isn't priced yet/) });
    await s.as.mutation(api.inbox.assist, { companyId: s.companyId, conversationId: id, kind: "summary" });
    const thread = await s.as.query(api.inbox.thread, { companyId: s.companyId, conversationId: id });
    expect(thread!.assists[0]).toMatchObject({ state: "unavailable" });
  });

  it("costs 1 credit on the card the Owner approved, which changes no other price and keeps the margin", () => {
    const { inbox_reply_assist: now, ...rest } = rateCard("2027-01a")!.rates;
    const { inbox_reply_assist: before, ...was } = rateCard("2026-12y")!.rates;
    expect([now, before]).toEqual([1, null]);
    expect(rest).toEqual(was);
    const cost = rateCostUsd(taskCost("inbox_reply_assist", "legacy"))!;
    for (const source of CREDIT_SOURCES) expect((netPerCreditCentiCents(source) / 10_000 - cost) / (source.revenueCents / 100 / source.credits)).toBeGreaterThanOrEqual(0.65);
  });

  it("shows who else has the conversation open", async () => {
    const s = await setup(["Lena"]);
    const dana = await addMember(s.t, s.as, s.companyId, "dana", "office");
    await text(s, s.phone.Lena, "Hi");
    await flush(s.t);
    const id = await conversationAt(s, s.phone.Lena);
    await dana.mutation(api.inbox.heartbeat, { companyId: s.companyId, conversationId: id, typing: true });
    expect((await s.as.query(api.inbox.thread, { companyId: s.companyId, conversationId: id }))!.here).toEqual([{ name: "dana", typing: true }]);
    vi.advanceTimersByTime(2 * 60_000);
    expect((await s.as.query(api.inbox.thread, { companyId: s.companyId, conversationId: id }))!.here).toEqual([]);
  });

  // Last: the accepted visit leaves reminders scheduled on the shared fake clock, which would text Lena in later tests.
  it("the details say a cleaner's next visit in words on the company's clock, ready to put into a reply", async () => {
    const s = await setup(["Lena"]);
    await accepted(s);
    await text(s, s.phone.Lena, "What time do I start?");
    await flush(s.t);
    const id = await conversationAt(s, s.phone.Lena);
    const thread = (await s.as.query(api.inbox.thread, { companyId: s.companyId, conversationId: id }))!;
    const company = await s.t.run(async (ctx) => ctx.db.get(s.companyId));
    expect(thread.timezone).toBe(company!.timezone);
    const record = thread.context.find((r) => r.kind === "cleaner")!;
    expect(record.upcoming).not.toBeNull();
    expect(record.upcoming!.words).toMatch(/^[A-Z][a-z]+day, [A-Z][a-z]+ \d{1,2}, between \d{1,2}:\d{2} [AP]M and \d{1,2}:\d{2} [AP]M$/);
    expect(record.upcoming!.when).toContain(" · ");
    // Nothing that belongs to another kind of record.
    expect(record).toMatchObject({ quote: null, booking: null, stage: null, offers: null, open: `/app/cleaners/${s.cleaners.Lena}` });
  });
});
