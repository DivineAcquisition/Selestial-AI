/**
 * Platform review (P2-121): staff export and erasure of one person's Growth and Partner data, found by an email address
 * or a phone number. Suppressions are kept so the person is never messaged again, and a partner's money records are
 * kept for accounting. Mock providers, reserved 555 test numbers, example.com addresses and a Stripe stand-in only:
 * nothing reaches a real person or moves real money.
 *
 * @vitest-environment edge-runtime
 */
import type { FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { person, refusal, start, type T, TERMS, readyForGrowthEmail } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import { ERASED, ERASED_NAME, ERASED_PARTNER } from "./lib/growth/dataRights";
import { checkSend } from "./lib/growth/outbound";
import { triggerJourneys } from "./lib/growth/records";
import { growthUnsubscribeToken } from "./lib/growth/unsubscribe";
import { DAY_MS } from "./lib/partners/rules";
import { onRevenueEvent } from "./partners";

// Thursday 3 December 2026, 11:00 in Chicago: inside the default sending window.
const NOW = Date.UTC(2026, 11, 3, 17);
const SECRET = "test-only-public-form-secret-0123456789";

const JANE = { name: "Jane Rivera", email: "jane.rivera@example.com", phone: "+15125550141" };
const OMAR = { name: "Omar Haddad", email: "omar.haddad@example.com", phone: "+15125550199" };
const STAKEHOLDER_PHONE = "+15125550177";
const REASON = "Privacy request by email on 3 December, verified by a reply from the address";

type Staff = { subject: string; role?: "admin" | "support" | "reviewer" | "growth"; capabilities?: string[]; fva?: number[] };

/** A staff member, signed in with a second factor confirmed a minute ago unless `fva` says otherwise. */
async function staff(t: T, who: Staff) {
  const email = `${who.subject}@selestial.test`;
  await t.run(async (ctx) => {
    const row = await ctx.db
      .query("staff")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();
    if (row) await ctx.db.patch(row._id, { capabilities: (who.capabilities ?? []) as never });
    else await ctx.db.insert("staff", { userId: who.subject, email, name: who.subject, role: who.role ?? "admin", status: "active", addedAt: Date.now(), addedBy: "console", capabilities: (who.capabilities ?? []) as never });
  });
  return t.withIdentity(person(who.subject, { email, name: who.subject, ...(who.fva ? { fva: who.fva } : {}) }));
}
type As = Awaited<ReturnType<typeof staff>>;

/** The privacy admin: an admin (Growth export by default) with the per-person Destructive actions capability. */
const privacyAdmin = (t: T, extra: string[] = []) => staff(t, { subject: "privacy-admin", capabilities: ["records.destroy", ...extra] });

async function capture(as: As, who: { name: string; email?: string; phone?: string }, note?: string) {
  const made = await as.mutation(api.growth.create, {
    name: who.name,
    ...(who.email ? { email: who.email } : {}),
    ...(who.phone ? { phone: who.phone } : {}),
    company: `${who.name.split(" ").pop()} Cleaning`,
    source: "direct_outreach",
    ...(note ? { note } : {}),
    consent: { sms: true, email: true, source: "verbal" as const, evidence: "Agreed to texts and email on the founder call." },
  });
  return made.prospectId;
}

let replyKeys = 0;
async function conversationOf(t: T, prospectId: Id<"prospects">) {
  return t.run(async (ctx) => {
    const found = await ctx.db
      .query("growthConversations")
      .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
      .first();
    if (found) return found._id;
    replyKeys += 1;
    return ctx.db.insert("growthConversations", { prospectId, status: "open", unread: 1, needsReply: true, lastMessageAt: NOW, createdAt: NOW, preview: "Latest message", replyKey: replyKeys.toString(16).padStart(32, "0") });
  });
}

async function message(t: T, prospectId: Id<"prospects">, row: { direction: "inbound" | "outbound" | "note"; body: string; to?: string; from?: string; contactId?: Id<"growthContacts">; status?: "received" | "delivered" | "note" | "dry_run" | "queued" }) {
  const conversationId = await conversationOf(t, prospectId);
  return t.run((ctx) =>
    ctx.db.insert("growthMessages", {
      conversationId,
      prospectId,
      direction: row.direction,
      channel: row.direction === "note" ? "internal" : "sms",
      author: row.direction === "inbound" ? { kind: "contact" } : { kind: "system" },
      body: row.body,
      status: row.status ?? (row.direction === "inbound" ? "received" : row.direction === "note" ? "note" : "delivered"),
      attempts: 0,
      idempotencyKey: `growth:${prospectId}:${row.body.length}:${Math.random()}`,
      createdAt: NOW,
      ...(row.to ? { to: row.to } : {}),
      ...(row.from ? { from: row.from } : {}),
      ...(row.contactId ? { contactId: row.contactId } : {}),
    }),
  );
}

async function messagesOf(t: T, prospectId: Id<"prospects">) {
  return t.run((ctx) =>
    ctx.db
      .query("growthMessages")
      .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
      .collect(),
  );
}

/** The whole export, put together page by page as the staff page does. */
async function exportAll(as: As, key: string) {
  const { requestId } = await as.mutation(api.growthDataRights.startExport, { key });
  const tables: Record<string, Record<string, unknown>[]> = {};
  let omitted: readonly { table: string; fields: readonly string[]; why: string }[] = [];
  let pages = 0;
  let next: { unit: number; cursor: string | null } | null = { unit: 0, cursor: null };
  while (next) {
    const page: FunctionReturnType<typeof api.growthDataRights.exportPage> = await as.query(api.growthDataRights.exportPage, { requestId, key, ...next });
    for (const [table, rows] of Object.entries(page.tables)) tables[table] = [...(tables[table] ?? []), ...rows];
    if (page.omitted) omitted = [...page.omitted];
    pages += 1;
    next = page.next;
  }
  return { tables, omitted, pages };
}

const erase = (as: As, key: string) => as.mutation(api.growthDataRights.erase, { key, confirm: "ERASE", reason: REASON });

async function liveSmsJourney(t: T, as: As) {
  const journeyId = await as.mutation(api.growthJourneys.create, { name: "Welcome", trigger: { kind: "captured" } });
  const detail = (await as.query(api.growthJourneys.detail, { journeyId }))!;
  await as.mutation(api.growthJourneys.saveDraft, { journeyId, name: detail.name, description: "", onPublish: "finish_on_old", steps: [{ id: "hello", kind: "message", title: "Hello", channel: "sms", body: "Hi {{first_name}}, it's Malik at Selestial.", delayMinutes: 0, stages: [], conditions: [] }] });
  await as.mutation(api.growthJourneys.publish, { journeyId });
  await readyForGrowthEmail(t);
  await as.mutation(api.growthJourneys.setMode, { journeyId, mode: "live" });
  await as.mutation(api.growthSettings.setAutomation, { mode: "live", confirm: "SEND" });
  return journeyId;
}

function growthEnv() {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.MESSAGING_PROVIDER = "mock";
    process.env.EMAIL_PROVIDER = "mock";
    delete process.env.GROWTH_SMS_FROM;
    delete process.env.GROWTH_SMS_PROFILE_ID;
    delete process.env.ANTHROPIC_API_KEY;
    vi.stubEnv("PUBLIC_FORM_SECRET", SECRET);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    delete process.env.MESSAGING_PROVIDER;
    delete process.env.EMAIL_PROVIDER;
  });
}

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const partnerProfile = { kind: "individual" as const, channels: ["social" as const], country: "US", acceptTerms: 1 };

// ── Export ────────────────────────────────────────────────────────────────────────────────────────

describe("growth data rights: export", () => {
  growthEnv();

  // P2-121. Before the repair: nothing let staff export one person's Growth and Partner data; their prospect, messages,
  // notes, merged records, imports and partner profile could only be copied out by hand, table by table.
  it("finds every row for the person, a page at a time, and nothing for anyone else", async () => {
    const t = start();
    const as = await privacyAdmin(t);
    const jane = await capture(as, JANE, "Met at the Austin meetup; wants to see the hiring agent");
    const omar = await capture(as, OMAR, "Omar prefers calls after 4pm");
    // A second record for Jane, on another number, merged into hers.
    const second = await capture(as, { name: "J. Rivera", phone: "+15125550142" });
    await as.mutation(api.growth.merge, { survivorId: jane, mergedId: second, reason: "Same person, second number" });
    // A colleague on Jane's record, whose messages are theirs, not Jane's.
    await as.mutation(api.growth.addStakeholder, { prospectId: jane, name: "Ops Manager", phone: STAKEHOLDER_PHONE, role: "Operations" });
    const colleague = (await t.run((ctx) => ctx.db.query("growthContacts").first()))!;
    await message(t, jane, { direction: "inbound", body: "Can we move the demo to Friday?", from: JANE.phone });
    await message(t, jane, { direction: "outbound", body: "Friday works. See you at 10.", to: JANE.phone });
    await message(t, jane, { direction: "note", body: "Jane asked for pricing in writing." });
    await message(t, jane, { direction: "inbound", body: "Ops here: our invoices go out on Fridays.", from: STAKEHOLDER_PHONE, contactId: colleague._id });
    // Enough of Jane's messages that the export has to page through them.
    for (let i = 0; i < 120; i += 1) await message(t, jane, { direction: "outbound", body: `Checking in, note ${i}`, status: "dry_run" });
    await message(t, omar, { direction: "inbound", body: "Omar here, call me back.", from: OMAR.phone });
    await t.run(async (ctx) => {
      const staffId = (await ctx.db.query("staff").first())!._id;
      const importId = await ctx.db.insert("growthImports", { name: "Meetup list", state: "committed", headers: ["name", "email"], mapping: {}, source: { channel: "import", at: NOW }, counts: { rows: 2, valid: 2, invalid: 0, duplicates: 2, created: 0, updated: 0, skipped: 2 }, duplicatePolicy: "skip", createdBy: staffId, createdAt: NOW });
      await ctx.db.insert("growthImportRows", { importId, index: 0, values: { name: JANE.name, email: JANE.email }, status: "skipped", issues: [], matchProspectId: jane });
      await ctx.db.insert("growthImportRows", { importId, index: 1, values: { name: OMAR.name, email: OMAR.email }, status: "skipped", issues: [], matchProspectId: omar });
      await ctx.db.insert("growthSuppressions", { address: JANE.email, channel: "email", reason: "Unsubscribed from the link in a Growth email", prospectId: jane, at: NOW });
    });
    // Jane is also a partner; so is Omar.
    await t.withIdentity(person("jane-signin", { email: JANE.email })).mutation(api.partners.join, { ...partnerProfile, name: JANE.name });
    await t.withIdentity(person("omar-signin", { email: OMAR.email })).mutation(api.partners.join, { ...partnerProfile, name: OMAR.name });

    const { tables, omitted, pages } = await exportAll(as, JANE.email);

    expect(new Set(tables.prospects.map((row) => row._id))).toEqual(new Set([jane, second]));
    expect(tables.partners).toHaveLength(1);
    expect(tables.partners[0]).toMatchObject({ email: JANE.email, name: JANE.name });
    const bodies = tables.growthMessages.map((row) => row.body);
    expect(tables.growthMessages).toHaveLength(123);
    expect(bodies).toEqual(expect.arrayContaining(["Can we move the demo to Friday?", "Friday works. See you at 10.", "Jane asked for pricing in writing.", "Checking in, note 119"]));
    expect(tables.growthMessages.every((row) => row.contactId === undefined && row.idempotencyKey === undefined)).toBe(true);
    expect(tables.prospectNotes.map((row) => row.body)).toContain("Met at the Austin meetup; wants to see the hiring agent");
    expect(tables.growthImportRows.map((row) => row.matchProspectId)).toEqual([jane]);
    expect(tables.growthConsentEvents.length).toBeGreaterThanOrEqual(2);
    expect(tables.growthSuppressions).toEqual([expect.objectContaining({ address: JANE.email, channel: "email" })]);
    expect(tables.growthConversations.every((row) => !("replyKey" in row))).toBe(true);
    expect(omitted).toEqual(expect.arrayContaining([expect.objectContaining({ table: "growthConversations", fields: ["replyKey"] })]));
    expect(pages).toBeGreaterThan(2);
    // Nothing of Omar's, and nothing of the colleague's.
    const file = JSON.stringify(tables);
    for (const other of [OMAR.email, OMAR.phone, "Omar prefers calls", "Omar here", STAKEHOLDER_PHONE, "invoices go out on Fridays"]) expect(file).not.toContain(other);

    // The same person by phone, written any way.
    const byPhone = await exportAll(as, "(512) 555-0141");
    expect(byPhone.tables.prospects.map((row) => row._id)).toContain(jane);
    expect(byPhone.tables.partners).toEqual([]);
    // The export is recorded, with the address masked.
    const recorded = await t.run((ctx) => ctx.db.query("growthDataRights").collect());
    expect(recorded.map((row) => row.kind)).toEqual(["export", "export"]);
    expect(JSON.stringify(recorded)).not.toContain(JANE.email);
    const notes = (await t.run((ctx) => ctx.db.query("growthAudit").collect())).filter((row) => row.kind === "data_export");
    expect(notes).toHaveLength(2);
    expect(JSON.stringify(notes)).not.toContain(JANE.email);
    await settle(t);
  });
});

// ── Erasure ───────────────────────────────────────────────────────────────────────────────────────

describe("growth data rights: erasure", () => {
  growthEnv();

  // P2-121. Before the repair: staff could not erase a person's Growth data at all, and deleting rows by hand would
  // have taken the suppression with them, so the next capture of the same number could text them again.
  it("blanks the person, keeps the suppression, and the suppression still stops a send and a journey", async () => {
    const t = start();
    const as = await privacyAdmin(t);
    const jane = await capture(as, JANE, "Met at the Austin meetup; wants to see the hiring agent");
    const omar = await capture(as, OMAR, "Omar prefers calls after 4pm");
    await message(t, jane, { direction: "inbound", body: "Can we move the demo to Friday?", from: JANE.phone });
    await message(t, jane, { direction: "outbound", body: "Friday works. See you at 10.", to: JANE.phone });
    const omarsMessage = await message(t, omar, { direction: "inbound", body: "Omar here, call me back.", from: OMAR.phone });
    // Jane is also the bookkeeper on Omar's record, named in its activity, with a message of her own on his thread.
    const contactId = await t.run((ctx) => ctx.db.insert("growthContacts", { prospectId: omar, name: JANE.name, email: JANE.email, role: "Bookkeeper", consent: { email: "unknown", sms: "unknown" }, createdAt: NOW, updatedAt: NOW }));
    await t.run((ctx) => ctx.db.insert("prospectActivities", { prospectId: omar, at: NOW, kind: "stakeholder", words: `Added ${JANE.name} as a contact (Bookkeeper)`, actor: { kind: "system" } }));
    await message(t, omar, { direction: "inbound", body: "Jane from accounts: the invoice is attached.", contactId });

    expect(await erase(as, JANE.email)).toMatchObject({ status: "started" });
    await settle(t);

    await t.run(async (ctx) => {
      const p = (await ctx.db.get(jane))!;
      expect(p).toMatchObject({ name: ERASED_NAME, consent: { email: "revoked", sms: "revoked" } });
      for (const field of ["email", "phone", "phoneKey", "company"] as const) expect(p[field]).toBeUndefined();
      expect(
        await ctx.db
          .query("prospectNotes")
          .withIndex("by_prospect", (q) => q.eq("prospectId", jane))
          .collect(),
      ).toEqual([]);
      expect(await ctx.db.get(contactId)).toBeNull();
      // Omar's record is his: only Jane's words leave it.
      expect((await ctx.db.get(omar))!.email).toBe(OMAR.email);
      expect((await ctx.db.get(omarsMessage))!.body).toBe("Omar here, call me back.");
      const activity = await ctx.db
        .query("prospectActivities")
        .withIndex("by_prospect", (q) => q.eq("prospectId", omar))
        .collect();
      expect(activity.map((row) => row.words)).toContain("Added [erased] as a contact (Bookkeeper)");
      expect(JSON.stringify(activity)).not.toContain(JANE.name);
      // Kept: the addresses, suppressed, with nothing else about her.
      const kept = await ctx.db.query("growthSuppressions").collect();
      expect(kept.map((row) => [row.address, row.channel]).sort()).toEqual([
        [JANE.phone, "sms"],
        [JANE.email, "email"],
      ]);
      expect(kept.every((row) => row.prospectId === undefined)).toBe(true);
      // The request keeps no address once it is done.
      const [request] = await ctx.db.query("growthDataRights").collect();
      expect(request).toMatchObject({ kind: "erasure", state: "completed" });
      expect(request.scrub).toBeUndefined();
      expect(JSON.stringify(request)).not.toContain("jane");
      const notes = (await ctx.db.query("growthAudit").collect()).filter((row) => row.kind.startsWith("data_erasure"));
      expect(notes.map((row) => row.kind)).toEqual(["data_erasure_started", "data_erasure_completed"]);
      expect(JSON.stringify(notes)).not.toContain(JANE.email);
    });
    for (const m of await messagesOf(t, jane)) expect(m).toMatchObject({ body: ERASED });
    for (const m of await messagesOf(t, jane)) expect(m.to ?? m.from).toBeUndefined();
    const onOmar = await messagesOf(t, omar);
    expect(onOmar.find((m) => m.contactId === contactId)).toMatchObject({ body: ERASED });

    // She is captured again later, with consent claimed: the suppression still stops every message.
    const again = await capture(as, JANE);
    expect(again).not.toBe(jane);
    await t.run(async (ctx) => {
      const p = (await ctx.db.get(again))!;
      expect(await checkSend(ctx, p, "sms", { automated: false })).toMatchObject({ kind: "block", why: "The address is on the suppression list" });
      expect(await checkSend(ctx, p, "email", { automated: false })).toMatchObject({ kind: "block", why: "The address is on the suppression list" });
    });
    expect(await refusal(as.mutation(api.growthInbox.send, { prospectId: again, channel: "sms", body: "Hi Jane, following up." }))).toBe("The address is on the suppression list");
    await liveSmsJourney(t, as);
    await t.run((ctx) => triggerJourneys(ctx, again, "captured", "captured:again"));
    const enrollment = (await t.run((ctx) =>
      ctx.db
        .query("growthEnrollments")
        .withIndex("by_prospect", (q) => q.eq("prospectId", again))
        .first(),
    ))!;
    expect(await t.mutation(internal.growthJourneys.runStep, { enrollmentId: enrollment._id })).toBe("blocked");
    expect((await messagesOf(t, again)).filter((m) => m.direction === "outbound")).toEqual([]);
    await settle(t);
  });

  // P2-121. Before the repair: there was no erasure to run twice; a bulk change half done by hand could not be
  // continued or repeated safely.
  it("is safe to run again, resumes a stopped run, and works through many small batches", async () => {
    const t = start();
    const as = await privacyAdmin(t);
    const jane = await capture(as, JANE, "Met at the Austin meetup");
    for (let i = 0; i < 7; i += 1) await message(t, jane, { direction: "outbound", body: `Checking in, note ${i}`, to: JANE.phone });

    const first = await erase(as, JANE.email);
    expect(first.status).toBe("started");
    // Two rows a transaction, so the messages alone take four.
    await t.run((ctx) => ctx.db.patch(first.requestId!, { batchSize: 2 }));
    const stale = (await t.run((ctx) => ctx.db.get(first.requestId!)))!.token!;
    // Run again before the first run's batches: it takes the work over; the first chain stops.
    expect(await erase(as, JANE.email)).toEqual({ status: "resumed", requestId: first.requestId });
    await settle(t);
    expect(await t.mutation(internal.growthDataRights.step, { requestId: first.requestId!, token: stale })).toBe("stopped");

    const done = (await t.run((ctx) => ctx.db.get(first.requestId!)))!;
    expect(done.state).toBe("completed");
    expect(done.counts.growthMessages).toBe(7);
    const steps = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(steps.filter((row) => row.name.includes("growthDataRights")).length).toBeGreaterThan(20);
    for (const m of await messagesOf(t, jane)) expect(m.body).toBe(ERASED);

    // Once more, after it finished: nothing found, nothing written.
    const before = await t.run(async (ctx) => ({ requests: (await ctx.db.query("growthDataRights").collect()).length, notes: (await ctx.db.query("growthAudit").collect()).length, suppressions: (await ctx.db.query("growthSuppressions").collect()).length }));
    expect(await erase(as, JANE.email)).toEqual({ status: "already_erased", requestId: first.requestId });
    // Her number is no longer on any record (only on the suppression list), so there is nothing to erase by it either.
    expect(await erase(as, JANE.phone)).toEqual({ status: "nothing_found", requestId: null });
    const after = await t.run(async (ctx) => ({ requests: (await ctx.db.query("growthDataRights").collect()).length, notes: (await ctx.db.query("growthAudit").collect()).length, suppressions: (await ctx.db.query("growthSuppressions").collect()).length }));
    expect(after).toEqual(before);
    // An address Growth never held is said so, and nothing is kept about it.
    expect(await erase(as, "nobody@example.com")).toEqual({ status: "nothing_found", requestId: null });
    expect((await t.run((ctx) => ctx.db.query("growthSuppressions").collect())).map((row) => row.address)).not.toContain("nobody@example.com");
    await settle(t);
  });
});

describe("growth data rights: merged addresses, whole words and the unsubscribe link", () => {
  growthEnv();

  // P2-121. Before the repair: asked by the email of a record merged into another (a merge keeps it as a contact on the
  // survivor and clears it from the merged record), the merged record with the person's name and number was not found,
  // and the messages the merge moved onto the survivor, sent to that address, were left as they were.
  it("finds a merged record by its old address and erases the messages the merge moved, leaving the survivor's own", async () => {
    const t = start();
    const as = await privacyAdmin(t);
    const PERSONAL = { name: "Jane R", email: "jane.personal@example.com", phone: "+15125550142" };
    const jane = await capture(as, JANE);
    const second = await capture(as, PERSONAL);
    const quote = await message(t, second, { direction: "outbound", body: "Your quote, sent to your personal address", to: PERSONAL.email });
    const own = await message(t, jane, { direction: "outbound", body: "Survivor's own text", to: JANE.phone });
    await as.mutation(api.growth.merge, { survivorId: jane, mergedId: second, reason: "Same person, personal email" });

    const { tables } = await exportAll(as, PERSONAL.email);
    expect(tables.prospects.map((row) => row._id)).toEqual([second]);
    expect(tables.growthMessages.map((row) => row.body)).toEqual(["Your quote, sent to your personal address"]);

    expect(await erase(as, PERSONAL.email)).toMatchObject({ status: "started" });
    await settle(t);
    await t.run(async (ctx) => {
      const shell = (await ctx.db.get(second))!;
      expect(shell).toMatchObject({ name: ERASED_NAME, mergedInto: jane });
      expect(shell.phone).toBeUndefined();
      expect((await ctx.db.get(quote))!).toMatchObject({ body: ERASED, prospectId: jane });
      expect((await ctx.db.get(quote))!.to).toBeUndefined();
      // The survivor is someone Jane-by-this-address never named: their own message and address stay.
      expect((await ctx.db.get(own))!).toMatchObject({ body: "Survivor's own text", to: JANE.phone });
      expect((await ctx.db.get(jane))!.email).toBe(JANE.email);
      expect(
        await ctx.db
          .query("growthContacts")
          .withIndex("by_prospect", (q) => q.eq("prospectId", jane))
          .collect(),
      ).toEqual([]);
    });
  });

  // P2-121. Before the repair: a short name was taken out wherever its letters appeared, so erasing a stakeholder
  // called Ana turned someone else's "Banana Supply" into "B[erased]na Supply".
  it("takes a stakeholder's name out of someone else's record as a whole word only", async () => {
    const t = start();
    const as = await privacyAdmin(t);
    const omar = await capture(as, OMAR);
    await t.run((ctx) => ctx.db.insert("growthContacts", { prospectId: omar, name: "Ana", email: "ana@example.com", role: "Bookkeeper", consent: { email: "unknown", sms: "unknown" }, createdAt: NOW, updatedAt: NOW }));
    const words = "Ana from accounts called; Anabelle at Banana Supply too, on 512 555 01410.";
    const activityId = await t.run((ctx) => ctx.db.insert("prospectActivities", { prospectId: omar, at: NOW, kind: "note", words, actor: { kind: "system" } }));

    expect(await erase(as, "ana@example.com")).toMatchObject({ status: "started" });
    await settle(t);
    expect((await t.run((ctx) => ctx.db.get(activityId)))!.words).toBe("[erased] from accounts called; Anabelle at Banana Supply too, on 512 555 01410.");
  });

  // P2-121. Before the repair: the unsubscribe link in an email sent before the erasure said the link was not valid,
  // because the message no longer had an address, though every address the person had was suppressed.
  it("says email is already off on the unsubscribe link of an erased message", async () => {
    const t = start();
    vi.stubEnv("ACTION_LINK_SECRET", "test-only-action-link-secret-0123456789");
    const as = await privacyAdmin(t);
    const jane = await capture(as, JANE);
    const conversationId = await conversationOf(t, jane);
    const sent = await t.run((ctx) => ctx.db.insert("growthMessages", { conversationId, prospectId: jane, direction: "outbound", channel: "email", author: { kind: "system" }, subject: "Hello", body: "Welcome to Selestial", to: JANE.email, status: "delivered", attempts: 1, idempotencyKey: "growth:welcome", createdAt: NOW }));
    const token = (await growthUnsubscribeToken(sent))!;
    expect(await t.query(api.growthUnsubscribe.info, { token })).toEqual({ off: false });

    await erase(as, JANE.email);
    await settle(t);
    expect((await t.run((ctx) => ctx.db.get(sent)))!.to).toBeUndefined();
    expect(await t.query(api.growthUnsubscribe.info, { token })).toEqual({ off: true });
    expect(await t.mutation(api.growthUnsubscribe.unsubscribe, { secret: SECRET, token })).toEqual({ ok: true });
    // Pressing it wrote nothing about her back.
    expect((await t.run((ctx) => ctx.db.query("growthSuppressions").collect())).map((row) => row.address).sort()).toEqual([JANE.phone, JANE.email].sort());
  });
});

// ── Who may ───────────────────────────────────────────────────────────────────────────────────────

describe("growth data rights: who may export and erase", () => {
  growthEnv();

  // P2-121. Before the repair: with no erasure at all there was no rule for who may run one; it now needs staff, the
  // Destructive actions capability, Growth export, and a second factor in the last ten minutes, like a company deletion.
  it("is staff only, needs the capability, and needs a recent second factor", async () => {
    const t = start();
    const as = await privacyAdmin(t);
    await capture(as, JANE, "Met at the Austin meetup");
    const args = { key: JANE.email, confirm: "ERASE", reason: REASON };

    // Not staff: as if the functions did not exist.
    const outsider = t.withIdentity(person("someone"));
    expect(await refusal(outsider.mutation(api.growthDataRights.erase, args))).toBe("Not found.");
    expect(await refusal(outsider.mutation(api.growthDataRights.startExport, { key: JANE.email }))).toBe("Not found.");
    expect(await refusal(outsider.query(api.growthDataRights.find, { key: JANE.email }))).toBe("Not found.");
    // An admin without Destructive actions.
    const admin = await staff(t, { subject: "plain-admin" });
    expect(await refusal(admin.mutation(api.growthDataRights.erase, args))).toBe("Not allowed.");
    // Growth personnel never hold it, even when granted.
    const growth = await staff(t, { subject: "growth-rep", role: "growth", capabilities: ["growth.export", "records.destroy"] });
    expect(await refusal(growth.mutation(api.growthDataRights.erase, args))).toBe("Not allowed.");
    // Destructive actions without Growth export.
    const support = await staff(t, { subject: "support-lead", role: "support", capabilities: ["records.destroy"] });
    expect(await refusal(support.mutation(api.growthDataRights.erase, args))).toBe("Not allowed.");
    // The capability, but the second factor was confirmed eleven minutes ago, or never.
    const stale = await staff(t, { subject: "privacy-admin", capabilities: ["records.destroy"], fva: [60, 11] });
    expect(await refusal(stale.mutation(api.growthDataRights.erase, args))).toBe("Confirm it's you with your second factor (last confirmed 11 minutes ago).");
    expect(await refusal(stale.mutation(api.growthDataRights.startExport, { key: JANE.email }))).toBe("Confirm it's you with your second factor (last confirmed 11 minutes ago).");
    const noFactor = t.withIdentity(person("privacy-admin", { email: "privacy-admin@selestial.test", name: "privacy-admin", fva: [1, -1] }));
    expect(await refusal(noFactor.mutation(api.growthDataRights.erase, args))).toMatch(/two-step verification/);
    // Typed confirmation and a reason.
    expect(await refusal(as.mutation(api.growthDataRights.erase, { ...args, confirm: "erase it" }))).toBe("Type ERASE to confirm.");
    expect(await refusal(as.mutation(api.growthDataRights.erase, { ...args, reason: "asked" }))).toMatch(/^Say why/);

    // None of that changed anything.
    await t.run(async (ctx) => {
      expect((await ctx.db.query("prospects").first())!.email).toBe(JANE.email);
      expect(await ctx.db.query("growthDataRights").collect()).toEqual([]);
      expect(await ctx.db.query("growthSuppressions").collect()).toEqual([]);
    });
    // Another staff member's export can't be read with the address.
    const { requestId } = await as.mutation(api.growthDataRights.startExport, { key: JANE.email });
    const reader = await staff(t, { subject: "second-admin" });
    expect(await refusal(reader.query(api.growthDataRights.exportPage, { requestId, key: JANE.email, unit: 0, cursor: null }))).toBe("Not found.");
    // The right person, verified a minute ago.
    expect(await as.mutation(api.growthDataRights.erase, args)).toMatchObject({ status: "started" });
    await settle(t);
  });
});

// ── Partners ──────────────────────────────────────────────────────────────────────────────────────

type Transfer = { id: string; amount: number; transfer_group: string; key: string };
let transfers: Transfer[] = [];
function stripe(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  if (url.pathname === "/v1/transfers" && init?.method === "POST") {
    const body = new URLSearchParams(String(init.body));
    const key = new Headers(init.headers).get("Idempotency-Key") ?? "";
    const row = transfers.find((x) => x.key === key) ?? { id: `tr_${transfers.length + 1}`, amount: Number(body.get("amount")), transfer_group: body.get("transfer_group") ?? "", key };
    if (!transfers.includes(row)) transfers.push(row);
    return Promise.resolve(new Response(JSON.stringify(row), { status: 200 }));
  }
  return Promise.resolve(new Response(JSON.stringify({ error: { message: "unknown" } }), { status: 404 }));
}

function partnersEnv() {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2027, 0, 5, 12));
    vi.stubEnv("PUBLIC_FORM_SECRET", SECRET);
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_only_0123456789");
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    transfers = [];
    setStripeTransportForTests(stripe as typeof fetch);
  });
  afterEach(() => {
    setStripeTransportForTests(null);
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });
}

const MONEY = ["records.destroy", "growth.partners", "growth.partnerReview", "growth.partnerLedger", "growth.partnerRules", "growth.partnerPayouts"];

/** An approved partner with one earned commission ($74.75 on a $299 first payment), still in its hold period. */
async function earningPartner(t: T) {
  const as = t.withIdentity(person("alice"));
  await as.mutation(api.partners.join, { ...partnerProfile, name: "Alice Promoter" });
  const money = await staff(t, { subject: "partner-admin", capabilities: MONEY });
  const me = await as.query(api.partners.me, {});
  if (me.partner?.status === "applied") await money.mutation(api.partners.review, { partnerId: me.partner.id, decision: "approve", reason: "Looks good" });
  const { partner } = await as.query(api.partners.me, {});
  const owner = t.withIdentity(person("newco"));
  const companyId = await owner.mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code: partner!.code } });
  const earned = await t.run(async (ctx) => {
    const id = await ctx.db.insert("revenueEvents", { companyId, env: "sandbox", kind: "first_payment", product: "platform", ref: "in_1", amountCents: 29900, valueCents: 29900, taxCents: 0, currency: "usd", occurredAt: Date.now(), reason: "first plan invoice", createdAt: Date.now() });
    return onRevenueEvent(ctx, id);
  });
  expect(earned).toBe("earned");
  return { as, money, partnerId: partner!.id as Id<"partners">, email: "alice@example.com" };
}

describe("partners data rights: money first", () => {
  partnersEnv();

  // P2-121. Before the repair: nothing could erase a partner's personal details, and nothing would have stopped an
  // erasure that left an unpaid commission with no one to pay it to.
  it("refuses a partner with an unpaid balance, changing nothing, and erases once it is settled, keeping the money records", async () => {
    const t = start();
    const { as, money, partnerId, email } = await earningPartner(t);

    const refused = await refusal(erase(money, email));
    expect(refused).toMatch(/^Alice Promoter's partner record can't be erased yet: \$74\.75 earned and not yet paid \(\$74\.75 still in its hold period\)/);
    expect(refused).toMatch(/Nothing was changed\.$/);
    await t.run(async (ctx) => {
      expect(await ctx.db.get(partnerId)).toMatchObject({ email, name: "Alice Promoter", status: "active" });
      expect(await ctx.db.query("growthDataRights").collect()).toEqual([]);
      expect(await ctx.db.query("growthSuppressions").collect()).toEqual([]);
    });

    // Settled: the partner gave up the unpaid commission when asking to be erased.
    await money.mutation(api.partners.adjust, { partnerId, kind: "manual", cents: -7475, reason: "Partner gave up the unpaid commission with their erasure request", requestId: "erasure-alice" });
    expect(await erase(money, email)).toMatchObject({ status: "started" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    await t.run(async (ctx) => {
      const row = (await ctx.db.get(partnerId))!;
      expect(row).toMatchObject({ email: "", name: ERASED_PARTNER, issuer: "erased", status: "suspended", payoutsEnabled: false, emailOptOut: true, hold: expect.objectContaining({ reason: "Erased at the person's request" }) });
      expect(row.userId.startsWith("erased:")).toBe(true);
      expect(row.stripeAccountId).toBeUndefined();
      // The money records stay as they were.
      const commissions = await ctx.db
        .query("partnerCommissions")
        .withIndex("by_partner", (q) => q.eq("partnerId", partnerId))
        .collect();
      expect(commissions).toEqual([expect.objectContaining({ cents: 7475, reversedCents: 0 })]);
      const adjustments = await ctx.db
        .query("partnerAdjustments")
        .withIndex("by_partner", (q) => q.eq("partnerId", partnerId))
        .collect();
      expect(adjustments).toEqual([expect.objectContaining({ cents: -7475, kind: "manual" })]);
      expect(await ctx.db.query("partnerReferrals").collect()).toHaveLength(1);
      const trail = await ctx.db
        .query("partnerAudit")
        .withIndex("by_partner", (q) => q.eq("partnerId", partnerId))
        .collect();
      expect(trail.map((row) => row.kind)).toContain("data_erased");
      expect(JSON.stringify(trail)).not.toContain("Alice Promoter");
      expect((await ctx.db.query("growthSuppressions").collect()).map((row) => row.address)).toEqual([email]);
    });
    // Her sign-in no longer opens the record.
    expect((await as.query(api.partners.me, {})).partner).toBeNull();
  });

  // P2-121. Before the repair: as above, for a payout already being prepared: erasing the payout account under it
  // would leave the payout with nowhere to go.
  it("refuses while a payout is being prepared", async () => {
    const t = start();
    const { money, partnerId, email } = await earningPartner(t);
    await money.mutation(api.partners.setProgram, { published: true, reason: "Legal reviewed" });
    await money.mutation(api.partners.approveForPayout, { partnerId, reason: "Reviewed" });
    await t.run(async (ctx) => ctx.db.patch(partnerId, { stripeAccountId: "acct_partner", payoutsEnabled: true }));
    vi.advanceTimersByTime(31 * DAY_MS);
    const batch = await money.mutation(api.partners.prepareBatch, { period: "2027-02" });
    expect(batch.payouts).toBe(1);

    expect(await refusal(erase(money, email))).toMatch(/a payout still being prepared or sent \(\$74\.75\)/);
    expect((await t.run((ctx) => ctx.db.get(partnerId)))!).toMatchObject({ email, stripeAccountId: "acct_partner" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  // P2-121. Before the repair: as above; erasing a partner needs Partners review access as well as Destructive actions.
  it("needs Partners review access when the person is a partner", async () => {
    const t = start();
    const { money, partnerId, email } = await earningPartner(t);
    await money.mutation(api.partners.adjust, { partnerId, kind: "manual", cents: -7475, reason: "Partner gave up the unpaid commission", requestId: "erasure-alice" });
    const destroyOnly = await staff(t, { subject: "partner-admin", capabilities: ["records.destroy"] });
    expect(await refusal(erase(destroyOnly, email))).toBe("This person also has a partner record. Erasing it needs Partners review access.");
    expect((await t.run((ctx) => ctx.db.get(partnerId)))!.email).toBe(email);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });
});
