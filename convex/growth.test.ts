/**
 * @vitest-environment edge-runtime
 *
 * HQ › Sales acceptance (docs/growth/00-architecture.md). Every send here goes to the mock providers and to
 * reserved test numbers and example.com addresses: nothing reaches a real prospect.
 *
 * Covered: growth personnel are confined to Growth; manual capture and exact-identity duplicates; imports never opt
 * anyone in or start a journey; audited merges; billing alone makes a customer; a reply pauses and cancels planned
 * automation; takeover holds automation; STOP revokes and suppresses; a dry run never blocks a live enrollment; the
 * emergency stop holds every send; an unconfirmed send is never re-sent by itself; retiring GoHighLevel settles legacy
 * messages; Selestial's acquisition texts never touch a company's messaging balance; revenue keeps MRR, cash and
 * refunds apart and separates production from sandbox.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, loseJob, person, refusal, start, sweepAfter, type T, readyForGrowthEmail } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mapRow, suggestMapping, validateRow } from "./lib/growth/importer";
import { channelOf } from "./growthCampaigns";
import { checkSend } from "./lib/growth/outbound";
import { receiveGrowthEmail } from "./lib/growth/inbound";
import { ensureConversation, triggerJourneys } from "./lib/growth/records";
import { upsertProspect } from "./lib/prospects/records";
import { cac, classifyChange, summarizeCash } from "./lib/growth/revenue";

// Thursday 3 December 2026, 11:00 in Chicago: inside the default sending window.
const NOW = Date.UTC(2026, 11, 3, 17);
const GROWTH_NUMBER = "+15550109000"; // the mock acquisition sender (lib/growth/senders.ts)
const ADMIN = { subject: "growth-admin", email: "admin@selestial.test", name: "Ada Admin" };
const REP = { subject: "growth-rep", email: "rep@selestial.test", name: "Rex Rep" };
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function staffMember(t: T, who: { subject: string; email: string; name: string }, role: "admin" | "growth") {
  await t.run((ctx) => ctx.db.insert("staff", { userId: who.subject, email: who.email, name: who.name, role, status: "active", addedAt: Date.now(), addedBy: "console", capabilities: [] }));
  await readyForGrowthEmail(t);
  return t.withIdentity(person(who.subject, { email: who.email, name: who.name }));
}

type As = Awaited<ReturnType<typeof staffMember>>;

async function contact(as: As, fields: { name?: string; email?: string; phone?: string; company?: string; consentSms?: boolean }) {
  const made = await as.mutation(api.growth.create, {
    name: fields.name ?? "Lena Ortiz",
    ...(fields.email ? { email: fields.email } : {}),
    ...(fields.phone ? { phone: fields.phone } : {}),
    ...(fields.company ? { company: fields.company } : {}),
    source: "direct_outreach",
    ...(fields.consentSms ? { consent: { sms: true, email: false, source: "verbal" as const, evidence: "Agreed to texts on the founder call." } } : {}),
  });
  return made.prospectId;
}

async function messages(t: T, prospectId: Id<"prospects">) {
  return t.run((ctx) =>
    ctx.db
      .query("growthMessages")
      .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
      .collect(),
  );
}

async function auditKinds(t: T) {
  return (await t.run((ctx) => ctx.db.query("growthAudit").collect())).map((a) => a.kind);
}

describe("growth", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.MESSAGING_PROVIDER = "mock";
    process.env.EMAIL_PROVIDER = "mock";
    delete process.env.GROWTH_SMS_FROM;
    delete process.env.GROWTH_SMS_PROFILE_ID;
    delete process.env.ANTHROPIC_API_KEY;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.MESSAGING_PROVIDER;
    delete process.env.EMAIL_PROVIDER;
  });

  it("confines growth personnel to Growth, and keeps publish, export, senders and revenue with admins", async () => {
    const t = start();
    const rep = await staffMember(t, REP, "growth");
    const admin = await staffMember(t, ADMIN, "admin");
    const { as: owner } = await company(t, "owner-1", "Juniper Cleaning");

    // A company's own members never see Growth.
    expect(await refusal(owner.query(api.growth.summary, {}))).toMatch(/not found/i);
    // Growth personnel work Growth...
    const prospectId = await contact(rep, { email: "lena@example.com" });
    expect((await rep.query(api.growth.workspace, { prospectId }))!.title).toBe("Lena Ortiz");
    // ...and nothing else on the staff console, even functions with no capability of their own.
    expect(await refusal(rep.query(api.economics.overview, { month: "2026-12" }))).toMatch(/not (found|allowed)/i);
    // Within Growth, the sensitive powers stay with admins.
    expect(await refusal(rep.mutation(api.growthSettings.setAutomation, { mode: "live", confirm: "SEND" }))).toMatch(/not (found|allowed)/i);
    expect(await refusal(rep.mutation(api.growth.exportCsv, { view: "all" }))).toMatch(/not (found|allowed)/i);
    expect(await refusal(rep.mutation(api.growthSettings.retireGhl, { confirm: "RETIRE" }))).toMatch(/not (found|allowed)/i);
    expect(await refusal(rep.query(api.growthRevenue.summary, { env: "production", from: NOW - 86_400_000, to: NOW }))).toMatch(/not (found|allowed)/i);
    expect(await refusal(rep.mutation(api.growthSettings.resumeAll, {}))).toMatch(/not (found|allowed)/i);
    // The emergency stop is for anyone who can edit; lifting it is not.
    await rep.mutation(api.growthSettings.stopAll, { reason: "Wrong link in a template" });
    expect((await rep.query(api.growthSettings.status, {})).stopped).toMatchObject({ reason: "Wrong link in a template" });
    // Admins export, and the export is audited.
    const exported = await admin.mutation(api.growth.exportCsv, { view: "all" });
    expect(exported).toMatchObject({ count: 1, truncated: false });
    expect(exported.csv).toContain("lena@example.com");
    expect(await auditKinds(t)).toEqual(expect.arrayContaining(["emergency_stop", "export"]));
  });

  it("captures by hand once per person: exact email or phone only, never a shared company name", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const first = await admin.mutation(api.growth.create, { name: "Lena Ortiz", email: "Lena@Example.com", company: "Sparkle Co", source: "meta", sourceDetail: "Spring lead ad" });
    expect(first.duplicate).toBe(false);
    // The same email, captured again from another source: the same record, with a new last touch only.
    const again = await admin.mutation(api.growth.create, { name: "Lena O.", email: "lena@example.com", source: "referral" });
    expect(again).toEqual({ prospectId: first.prospectId, duplicate: true });
    const p = (await t.run((ctx) => ctx.db.get(first.prospectId)))!;
    expect(p.firstSource?.channel).toBe("meta");
    expect(p.lastSource?.channel).toBe("referral");
    // A colleague at the same company is a different person.
    const colleague = await admin.mutation(api.growth.create, { name: "Sam Ortiz", email: "sam@example.com", company: "Sparkle Co", source: "referral" });
    expect(colleague.duplicate).toBe(false);
    // Consent claimed without saying where it came from is refused.
    expect(await refusal(admin.mutation(api.growth.create, { name: "Kai", phone: "+15125550123", source: "facebook_group", consent: { sms: true, email: false, source: "verbal", evidence: "" } }))).toMatch(/where the consent came from/);
  });

  it("imports after review without opting anyone in or starting a journey", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    // A live journey that starts on capture: an import must still not enroll anyone in it.
    const journeyId = await admin.mutation(api.growthJourneys.create, { name: "New inquiry", trigger: { kind: "captured" } });
    await admin.mutation(api.growthJourneys.publish, { journeyId });
    await admin.mutation(api.growthJourneys.setMode, { journeyId, mode: "live" });
    await admin.mutation(api.growthSettings.setAutomation, { mode: "live", confirm: "SEND" });
    const existing = await contact(admin, { email: "lena@example.com" });

    const csv = ["Name,Email,Phone,Company,SMS consent", "Ana Reyes,ana@example.com,(512) 555-0141,Reyes Clean,yes", "Lena Ortiz,lena@example.com,,,yes", "Bad Row,not-an-email,,,"].join("\n");
    const importId = await admin.mutation(api.growthImports.upload, { name: "FB group list", csv, source: "facebook_group", sourceDetail: "Cleaning business owners" });
    const preview = await admin.mutation(api.growthImports.review, { importId, mapping: { Name: "name", Email: "email", Phone: "phone", Company: "company", "SMS consent": "smsConsent" }, duplicatePolicy: "skip" });
    expect(preview).toMatchObject({ rows: 3, valid: 1, duplicates: 1, invalid: 1 });
    // Nothing is written until the reviewed import is committed.
    expect((await t.run((ctx) => ctx.db.query("prospects").collect())).length).toBe(1);
    await admin.mutation(api.growthImports.commit, { importId });
    await settle(t);
    await t.run(async (ctx) => {
      const ana = (await ctx.db.query("prospects").collect()).find((p) => p.email === "ana@example.com")!;
      expect(ana.consent).toEqual({ email: "unknown", sms: "unknown" });
      expect(ana.firstSource).toMatchObject({ channel: "facebook_group", detail: "Cleaning business owners" });
      const claims = await ctx.db
        .query("growthConsentEvents")
        .withIndex("by_prospect", (q) => q.eq("prospectId", ana._id))
        .collect();
      expect(claims).toEqual([expect.objectContaining({ state: "unknown", source: "import_claim" })]);
      expect(await ctx.db.query("growthEnrollments").withIndex("by_prospect", (q) => q.eq("prospectId", ana._id).eq("state", "active")).collect()).toEqual([]);
      // The duplicate was skipped, and the existing record kept as it was.
      expect((await ctx.db.get(existing))!.consent.sms).toBe("unknown");
    });
  });

  it("keeps an opt-out an imported file states, on a new contact and on one already here", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const lena = await contact(admin, { email: "lena@example.com" });
    const omar = await contact(admin, { email: "omar@example.com" });
    for (const id of [lena, omar]) await t.run((ctx) => ctx.db.patch(id, { consent: { email: "granted", sms: "unknown" } }));
    const csv = ["First Name,Last Name,Email opt-in,Email", "Ana,Reyes,Unsubscribed,ana@example.com", "Bo,Lee,no,bo@example.com", "Cy,Park,,cy@example.com", "Lena,Ortiz,opted out,lena@example.com", "Omar,Diaz,no,omar@example.com"].join("\n");
    const importId = await admin.mutation(api.growthImports.upload, { name: "Old list", csv, source: "facebook_group" });
    const mapping = (await admin.query(api.growthImports.get, { importId }))!.mapping;
    expect(mapping).toEqual({ "First Name": "name", "Last Name": "lastName", "Email opt-in": "emailConsent", Email: "email" });
    await admin.mutation(api.growthImports.review, { importId, mapping, duplicatePolicy: "skip" });
    await admin.mutation(api.growthImports.commit, { importId });
    await settle(t);
    const all = await t.run((ctx) => ctx.db.query("prospects").collect());
    expect(Object.fromEntries(all.map((p) => [p.email, p.consent.email]))).toEqual({ "ana@example.com": "revoked", "bo@example.com": "revoked", "cy@example.com": "unknown", "lena@example.com": "revoked", "omar@example.com": "granted" });
    expect(all.find((p) => p.email === "ana@example.com")!.name).toBe("Ana Reyes");
    // Nothing is sent to an address whose owner opted out.
    expect((await t.run((ctx) => ctx.db.query("growthSuppressions").collect())).map((row) => row.address).sort()).toEqual(["ana@example.com", "bo@example.com", "lena@example.com"]);
  });

  it("reads a list's names, team sizes and columns as they are written", () => {
    expect(mapRow(["First", "Last", "E"], ["Maria", "Lopez", "m@example.com"], { First: "name", Last: "lastName", E: "email" })).toEqual({ name: "Maria Lopez", email: "m@example.com" });
    const size = (teamSize: string) => validateRow({ name: "A", email: "a@example.com", teamSize }).teamSize;
    expect(["5-10", "1,200", "10+", "about 7 cleaners", "five"].map(size)).toEqual([8, 1200, 10, 7, null]);
    expect(suggestMapping(["Email Consent", "Email Address", "Full Name", "Surname"])).toEqual({ "Email Consent": "emailConsent", "Email Address": "email", "Full Name": "name", Surname: "lastName" });
    expect(suggestMapping(["Email opt-out", "Email"])).toEqual({ "Email opt-out": "optedOut", Email: "email" });
    const left = (optedOut: string) => validateRow({ name: "A", email: "a@example.com", emailConsent: "yes", optedOut });
    expect(left("yes")).toMatchObject({ emailRefused: "opted_out", smsRefused: "opted_out", emailClaimed: false });
    expect(left("no")).toMatchObject({ emailRefused: null, emailClaimed: true });
  });

  it("merges duplicates with an audit, keeps the most restrictive consent, and never messages the merged record", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const survivor = await contact(admin, { email: "lena@example.com", phone: "+15125550141", consentSms: true });
    const merged = await contact(admin, { name: "Lena", email: "lena.o@example.com" });
    await t.run(async (ctx) => {
      await ctx.db.patch(merged, { tags: ["fb"] });
      await ctx.db.patch(merged, { consent: { ...(await ctx.db.get(merged))!.consent, sms: "revoked" } });
    });
    expect(await refusal(admin.mutation(api.growth.merge, { survivorId: survivor, mergedId: merged, reason: "" }))).toMatch(/why/);
    await admin.mutation(api.growth.merge, { survivorId: survivor, mergedId: merged, reason: "Same person, second email from the FB group" });
    await t.run(async (ctx) => {
      const s = (await ctx.db.get(survivor))!;
      const m = (await ctx.db.get(merged))!;
      expect(s.consent.sms).toBe("revoked");
      expect(s.tags).toContain("fb");
      expect(m.mergedInto).toBe(survivor);
      const stakeholders = await ctx.db
        .query("growthContacts")
        .withIndex("by_prospect", (q) => q.eq("prospectId", survivor))
        .collect();
      expect(stakeholders.map((c) => c.email)).toContain("lena.o@example.com");
    });
    expect(await auditKinds(t)).toContain("merge");
    expect(await refusal(admin.mutation(api.growthInbox.send, { prospectId: merged, channel: "email", subject: "Hi", body: "Hello" }))).toMatch(/no longer exists/);
  });

  it("files a reply to an email sent before a merge on the record that was kept, an unsubscribe included", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const first = await contact(admin, { email: "lena@example.com" });
    const second = await contact(admin, { name: "Lena", email: "lena.o@example.com" });
    const last = await contact(admin, { name: "Lena O", email: "lena.work@example.com" });
    const keyOf = (prospectId: Id<"prospects">) => t.run(async (ctx) => (await ensureConversation(ctx, prospectId)).replyKey!);
    const [, key] = [await keyOf(first), await keyOf(second), await keyOf(last)];
    await admin.mutation(api.growth.merge, { survivorId: first, mergedId: second, reason: "Same person, second email" });
    await admin.mutation(api.growth.merge, { survivorId: last, mergedId: first, reason: "Same person, a third email" });
    const reply = (id: string, text: string) => t.run((ctx) => receiveGrowthEmail(ctx, { providerId: id, from: "Lena <lena.o@example.com>", recipients: [`g-${key}@reply.selestial.test`], subject: "Re: Selestial", text, automatic: false, failedAuthentication: false, receivedAt: NOW }));
    expect(await reply("in-1", "Sounds good, Tuesday works")).toMatchObject({ taken: true, why: "growth" });
    expect(await reply("in-2", "Please unsubscribe me")).toMatchObject({ taken: true, why: "growth" });
    await t.run(async (ctx) => {
      const messages = await ctx.db.query("growthMessages").withIndex("by_prospect", (q) => q.eq("prospectId", last)).collect();
      expect(messages.map((message) => message.body)).toEqual(["Sounds good, Tuesday works", "Please unsubscribe me"]);
      expect(new Set(messages.map((message) => message.conversationId)).size).toBe(1);
      expect((await ctx.db.query("growthSuppressions").collect()).map((row) => row.address)).toEqual(["lena.o@example.com"]);
    });
    // The inbox shows the one record that was kept.
    const inbox = await admin.query(api.growthInbox.threads, { filter: "all", paginationOpts: { numItems: 20, cursor: null } });
    expect(inbox.page.map((row) => row.prospectId)).toEqual([last]);
  });

  it("a yes to texts stays with the number it was given for: through a merge, an edit and a new booking", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const text = (prospectId: Id<"prospects">) => admin.mutation(api.growthInbox.send, { prospectId, channel: "sms", body: "Hello" });
    const consentOf = (id: Id<"prospects">) => t.run(async (ctx) => (await ctx.db.get(id))!.consent.sms);

    // The other record's number agreed. This one's never did, and it is the one that would be texted.
    const survivor = await contact(admin, { email: "lena@example.com", phone: "+15125550141" });
    const merged = await contact(admin, { name: "Lena", email: "lena.o@example.com", phone: "+15125550142", consentSms: true });
    await admin.mutation(api.growth.merge, { survivorId: survivor, mergedId: merged, reason: "Same person, second number" });
    expect(await consentOf(survivor)).toBe("unknown");
    expect(await refusal(text(survivor))).toMatch(/No text consent/);

    // The number that agreed fills an empty one: its yes comes with it.
    const noPhone = await contact(admin, { email: "kai@example.com" });
    const agreed = await contact(admin, { name: "Kai", email: "kai.b@example.com", phone: "+15125550150", consentSms: true });
    await admin.mutation(api.growth.merge, { survivorId: noPhone, mergedId: agreed, reason: "Same person, met twice" });
    expect(await consentOf(noPhone)).toBe("granted");
    await text(noPhone);

    // Written another way it is the same number; a different one has to agree for itself.
    await admin.mutation(api.growth.updateContact, { prospectId: noPhone, phone: "(512) 555-0150" });
    expect(await consentOf(noPhone)).toBe("granted");
    await admin.mutation(api.growth.updateContact, { prospectId: noPhone, phone: "+15125550151" });
    expect(await consentOf(noPhone)).toBe("unknown");
    expect(await refusal(text(noPhone))).toMatch(/No text consent/);
    await t.run(async (ctx) => {
      const events = await ctx.db.query("growthConsentEvents").withIndex("by_prospect", (q) => q.eq("prospectId", noPhone)).collect();
      expect(events.at(-1)).toMatchObject({ channel: "sms", state: "unknown", note: expect.stringContaining("changed") });
    });

    // A booking that brings another number for someone who agreed on their old one.
    const booked = await contact(admin, { email: "ana@example.com", phone: "+15125550160", consentSms: true });
    await t.run((ctx) => upsertProspect(ctx, { email: "ana@example.com", phone: "+15125550161" }));
    expect(await consentOf(booked)).toBe("unknown");
    await settle(t);
  });

  it("a merge keeps a second number, a pause and a takeover, and an opt-out on either record", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const survivor = await contact(admin, { company: "Ortiz Cleaning", phone: "+15125550141", consentSms: true });
    const merged = await contact(admin, { name: "Lena", company: "Ortiz Cleaning", phone: "+15125550142" });
    await admin.mutation(api.growthInbox.note, { prospectId: survivor, body: "Met at the expo" });
    await admin.mutation(api.growth.pauseAutomation, { prospectId: merged, paused: true, reason: "Asked for no automatic messages" });
    await admin.mutation(api.growthInbox.takeover, { prospectId: merged, take: true });
    await admin.mutation(api.growth.recordConsent, { prospectId: merged, channel: "sms", state: "revoked", source: "verbal", note: "Asked on the phone" });
    await admin.mutation(api.growth.merge, { survivorId: survivor, mergedId: merged, reason: "Same person, second number" });
    await t.run(async (ctx) => {
      const kept = (await ctx.db.get(survivor))!;
      expect(kept).toMatchObject({ automationPausedReason: "Asked for no automatic messages", consent: { sms: "revoked" } });
      expect(kept.automationPausedAt).toBeTypeOf("number");
      const contacts = await ctx.db.query("growthContacts").withIndex("by_prospect", (q) => q.eq("prospectId", survivor)).collect();
      expect(contacts).toMatchObject([{ phone: "+15125550142", consent: { sms: "revoked" } }]);
      const thread = await ctx.db.query("growthConversations").withIndex("by_prospect", (q) => q.eq("prospectId", survivor)).collect();
      expect(thread).toHaveLength(1);
      expect(thread[0]!.takeover).toBeDefined();
    });
    await settle(t);
  });

  it("never makes a customer from a drag: only verified billing does", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const prospectId = await contact(admin, { email: "lena@example.com" });
    expect(await refusal(admin.mutation(api.growth.moveStage, { prospectId, stage: "customer_paid" }))).toMatch(/billing/);
    await admin.mutation(api.growth.moveStage, { prospectId, stage: "decision_pending" });
    expect((await t.run((ctx) => ctx.db.get(prospectId)))!.stage).toBe("decision_pending");
    expect(await auditKinds(t)).toContain("stage_override");
  });

  it("pauses journeys and cancels planned automated messages when they reply, and files the reply on the thread", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const prospectId = await contact(admin, { phone: "+15125550141", consentSms: true });
    const { enrollmentId, queuedId } = await seedAutomation(t, prospectId);

    await t.mutation(internal.inbound.sms, { to: GROWTH_NUMBER, from: "(512) 555-0141", body: "Can we talk Thursday instead?", receivedAt: NOW });
    await t.run(async (ctx) => {
      expect((await ctx.db.get(enrollmentId))!.state).toBe("paused");
      expect((await ctx.db.get(queuedId))!.status).toBe("cancelled");
      const inbound = (await ctx.db.query("growthMessages").collect()).find((m) => m.direction === "inbound")!;
      expect(inbound).toMatchObject({ prospectId, body: "Can we talk Thursday instead?", status: "received" });
      const conv = (await ctx.db.get(inbound.conversationId))!;
      expect(conv).toMatchObject({ needsReply: true, unread: 1 });
      // The AI reassesses (it may only act within its rules); nothing is sent from here.
      expect(await ctx.db.query("growthAiRuns").collect()).toEqual([expect.objectContaining({ trigger: "reply", sourceMessageId: inbound._id })]);
    });
  });

  it("hands another contact's message to a person: an AI answer would go to the main contact", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const prospectId = await contact(admin, { phone: "+15125550141", consentSms: true });
    await admin.mutation(api.growth.addStakeholder, { prospectId, name: "Rosa", phone: "+15125550177" });
    await t.mutation(internal.inbound.sms, { to: GROWTH_NUMBER, from: "(512) 555-0177", body: "Does it work with QuickBooks?", receivedAt: NOW });
    await t.run(async (ctx) => {
      expect(await ctx.db.query("growthAiRuns").collect()).toEqual([]);
      expect((await ctx.db.query("prospectTasks").collect()).map((task) => task.title)).toEqual(["Answer Rosa's text"]);
    });
    const thread = await admin.query(api.growthInbox.thread, { prospectId });
    expect(thread!.messages.map((m) => m.other)).toEqual(["Rosa"]);
  });

  it("hands someone's message to a person when the AI that was to answer it was never heard of again", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    await contact(admin, { phone: "+15125550141", consentSms: true });
    await t.mutation(internal.inbound.sms, { to: GROWTH_NUMBER, from: "(512) 555-0141", body: "Does it work with QuickBooks?", receivedAt: NOW });
    await loseJob(t, "growthAi:assess");
    await sweepAfter(t, 2 * 60 * 60_000);
    const [run] = await t.run((ctx) => ctx.db.query("growthAiRuns").collect());
    expect(run).toMatchObject({ state: "done", decision: "escalate" });
    expect((await t.run((ctx) => ctx.db.query("prospectTasks").collect())).map((task) => task.title)).toEqual([expect.stringContaining("a person answers")]);
    // Once: the next look finds nothing.
    await sweepAfter(t, 60 * 60_000);
    expect(await t.run((ctx) => ctx.db.query("prospectTasks").collect())).toHaveLength(1);
  });

  it("keeps a newer message waiting when the AI decides an older one needs no answer", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    await contact(admin, { phone: "+15125550141", consentSms: true });
    const text = (body: string, receivedAt: number) => t.mutation(internal.inbound.sms, { to: GROWTH_NUMBER, from: "(512) 555-0141", body, receivedAt });
    await text("Thanks!", NOW);
    const [first] = await t.run((ctx) => ctx.db.query("growthAiRuns").collect());
    await t.run((ctx) => ctx.db.patch(first._id, { createdAt: NOW - 60_000 }));
    await t.mutation(internal.growthAi.finish, { runId: first._id, decision: "no_action", channel: "sms", rules: [], references: [] });
    expect((await t.run((ctx) => ctx.db.query("growthConversations").first()))!.needsReply).toBe(true);
  });

  it("keeps the note typed for somebody already on record", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const prospectId = await contact(admin, { email: "lena@example.com" });
    const again = await admin.mutation(api.growth.create, { email: "lena@example.com", name: "Lena", source: "referral", note: "Met at the Austin expo" });
    expect(again).toEqual({ prospectId, duplicate: true });
    expect((await t.run((ctx) => ctx.db.query("prospectNotes").collect())).map((n) => n.body)).toContain("Met at the Austin expo");
  });

  it("holds every automated message while a person has the conversation", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    await admin.mutation(api.growthSettings.setAutomation, { mode: "live", confirm: "SEND" });
    const prospectId = await contact(admin, { phone: "+15125550141", consentSms: true });
    const { enrollmentId, queuedId } = await seedAutomation(t, prospectId);
    await admin.mutation(api.growthInbox.takeover, { prospectId, take: true });
    await t.run(async (ctx) => {
      expect((await ctx.db.get(enrollmentId))!.state).toBe("paused");
      expect((await ctx.db.get(queuedId))!.status).toBe("cancelled");
      const p = (await ctx.db.get(prospectId))!;
      const verdict = await checkSend(ctx, p, "sms", { automated: true });
      expect(verdict).toMatchObject({ kind: "block", why: "A person has taken over this conversation" });
      // A person can still write.
      expect((await checkSend(ctx, p, "sms", { automated: false })).kind).toBe("send");
    });
    expect(await refusal(admin.mutation(api.growthJourneys.resumeEnrollment, { enrollmentId }))).toMatch(/Release it first/);
    expect(await auditKinds(t)).toContain("takeover");
  });

  it("honours STOP at once: consent revoked, the number suppressed, and even a person's text refused", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const prospectId = await contact(admin, { phone: "+15125550141", consentSms: true });
    await t.mutation(internal.inbound.sms, { to: GROWTH_NUMBER, from: "+15125550141", body: "STOP", receivedAt: NOW });
    await t.run(async (ctx) => {
      expect((await ctx.db.get(prospectId))!.consent.sms).toBe("revoked");
      expect(await ctx.db.query("growthSuppressions").collect()).toEqual([expect.objectContaining({ address: "+15125550141", channel: "sms" })]);
      // An opt-out isn't a question: no AI reassessment for it.
      expect(await ctx.db.query("growthAiRuns").collect()).toEqual([]);
    });
    expect(await refusal(admin.mutation(api.growthInbox.send, { prospectId, channel: "sms", body: "Sorry to bother you" }))).toMatch(/suppression|revoked/);
  });

  it("keeps dry runs apart: a dry-run enrollment never blocks the live one, and live is an explicit admin action", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const prospectId = await contact(admin, { phone: "+15125550141", consentSms: true });
    const journeyId = await admin.mutation(api.growthJourneys.create, { name: "Booked call prep", trigger: { kind: "booked" } });
    await admin.mutation(api.growthJourneys.publish, { journeyId });
    await admin.mutation(api.growthJourneys.setMode, { journeyId, mode: "dry_run" });
    await t.run((ctx) => triggerJourneys(ctx, prospectId, "booked", "booked:1"));
    expect(await refusal(admin.mutation(api.growthSettings.setAutomation, { mode: "live" }))).toMatch(/Type SEND/);
    await admin.mutation(api.growthJourneys.setMode, { journeyId, mode: "live" });
    // The journey is live but Growth automation is still a dry run: the same occurrence stays a dry run.
    await t.run((ctx) => triggerJourneys(ctx, prospectId, "booked", "booked:1"));
    await admin.mutation(api.growthSettings.setAutomation, { mode: "live", confirm: "SEND" });
    await t.run((ctx) => triggerJourneys(ctx, prospectId, "booked", "booked:1"));
    const rows = await t.run((ctx) => ctx.db.query("growthEnrollments").collect());
    expect(rows.map((r) => r.mode).sort()).toEqual(["dry_run", "live"]);
    expect(await auditKinds(t)).toEqual(expect.arrayContaining(["journey_published", "journey_mode", "automation_mode"]));
  });

  it("records a dry-run message with its checks and never sends it", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const prospectId = await contact(admin, { phone: "+15125550141", consentSms: true });
    const journeyId = await admin.mutation(api.growthJourneys.create, { name: "Nurture", trigger: { kind: "captured" } });
    const detail = (await admin.query(api.growthJourneys.detail, { journeyId }))!;
    await admin.mutation(api.growthJourneys.saveDraft, { journeyId, name: detail.name, description: "", onPublish: "finish_on_old", steps: [{ id: "hello", kind: "message", title: "Hello", channel: "sms", body: "Hi {{first_name}}, it's Malik at Selestial.", delayMinutes: 0, stages: [], conditions: [] }] });
    await admin.mutation(api.growthJourneys.publish, { journeyId });
    await admin.mutation(api.growthJourneys.dryRun, { journeyId, prospectId });
    await settle(t);
    const [m] = await messages(t, prospectId);
    expect(m).toMatchObject({ status: "dry_run", body: "Hi Lena, it's Malik at Selestial." });
    expect(m.checks?.every((c) => c.ok)).toBe(true);
    expect(m.providerMessageId).toBeUndefined();
  });

  it("holds every send, a person's included, under the emergency stop", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const prospectId = await contact(admin, { phone: "+15125550141", consentSms: true });
    const queued = await admin.mutation(api.growthInbox.send, { prospectId, channel: "sms", body: "Here's the setup plan." });
    await admin.mutation(api.growthSettings.stopAll, { reason: "Checking a complaint" });
    await settle(t);
    expect((await t.run((ctx) => ctx.db.get(queued)))!).toMatchObject({ status: "blocked", problem: "All Growth sending is stopped" });
    expect(await refusal(admin.mutation(api.growthInbox.send, { prospectId, channel: "sms", body: "Again" }))).toMatch(/stopped/);
    await admin.mutation(api.growthSettings.resumeAll, {});
    await admin.mutation(api.growthInbox.send, { prospectId, channel: "sms", body: "Again" });
    await settle(t);
    expect((await messages(t, prospectId)).map((m) => m.status).sort()).toEqual(["blocked", "delivered"]);
  });

  it("retries with one idempotency key, and never re-sends an unconfirmed text by itself", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    // 0002: the mock carrier fails twice, then takes it.
    const flaky = await contact(admin, { name: "Flaky", phone: "+15125550002", consentSms: true });
    const flakyId = await admin.mutation(api.growthInbox.send, { prospectId: flaky, channel: "sms", body: "Following up" });
    // 0006: the mock accepts, then the connection dies before it answers.
    const lost = await contact(admin, { name: "Lost", phone: "+15125550006", consentSms: true });
    const lostId = await admin.mutation(api.growthInbox.send, { prospectId: lost, channel: "sms", body: "Following up" });
    await settle(t);
    await t.run(async (ctx) => {
      expect((await ctx.db.get(flakyId))!).toMatchObject({ status: "delivered", attempts: 3, idempotencyKey: `growth-${flakyId}`, providerMessageId: `mock-growth-${flakyId}` });
      expect((await ctx.db.get(lostId))!).toMatchObject({ status: "unconfirmed", attempts: 1 });
    });
    // A person decides. "Leave" settles it without sending again.
    await admin.mutation(api.growthInbox.resolveUnconfirmed, { messageId: lostId, decision: "leave" });
    await settle(t);
    expect((await messages(t, lost)).map((m) => m.status)).toEqual(["failed"]);
    expect(await auditKinds(t)).toContain("unconfirmed_resolved");
  });

  it("retires GoHighLevel for Selestial's own acquisition without double sends, keeping historical ids", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const prospectId = await contact(admin, { email: "lena@example.com" });
    await t.run(async (ctx) => {
      await ctx.db.patch(prospectId, { ghlContactId: "ghl-contact-1", ghlOpportunityId: "ghl-opp-1" });
      await ctx.db.insert("prospectMessages", { prospectId, workflow: "pre_call_preparation", dueAt: NOW + 3_600_000, state: "scheduled", createdAt: NOW });
    });
    expect(await refusal(admin.mutation(api.growthSettings.retireGhl, { confirm: "yes" }))).toMatch(/RETIRE/);
    const result = await admin.mutation(api.growthSettings.retireGhl, { confirm: "RETIRE" });
    expect(result.legacy).toBe(1);
    await t.run(async (ctx) => {
      expect((await ctx.db.query("prospectMessages").collect())[0]).toMatchObject({ state: "skipped" });
      expect((await ctx.db.get(prospectId))!).toMatchObject({ ghlContactId: "ghl-contact-1", ghlOpportunityId: "ghl-opp-1" });
    });
    expect((await admin.query(api.growthSettings.get, {})).ghl.mode).toBe("retired");
    expect(await auditKinds(t)).toContain("ghl_retired");
  });

  it("never charges a company's messaging balance for Selestial's acquisition texts", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    await company(t, "owner-1", "Juniper Cleaning");
    const prospectId = await contact(admin, { phone: "+15125550141", consentSms: true });
    await t.mutation(internal.inbound.sms, { to: GROWTH_NUMBER, from: "+15125550141", body: "What does it cost?", receivedAt: NOW });
    await admin.mutation(api.growthInbox.send, { prospectId, channel: "sms", body: "Operate is $299 a month." });
    await settle(t);
    await t.run(async (ctx) => {
      expect(await ctx.db.query("messagingCharges").collect()).toEqual([]);
      const out = (await ctx.db.query("growthMessages").collect()).find((m) => m.direction === "outbound")!;
      expect(out).toMatchObject({ status: "delivered", from: GROWTH_NUMBER });
    });
  });

  it("keeps MRR, cash, refunds and CAC apart, and production apart from sandbox", async () => {
    // A first observation of a company already paying is a baseline, never new MRR.
    expect(classifyChange(0, 29_900, { paidBefore: false, firstObservation: true, acquiredInWindow: false })).toBe("baseline");
    expect(classifyChange(0, 29_900, { paidBefore: false, firstObservation: false, acquiredInWindow: true })).toBe("new");
    expect(classifyChange(29_900, 49_900, { paidBefore: true, firstObservation: false, acquiredInWindow: false })).toBe("expansion");
    expect(classifyChange(49_900, 0, { paidBefore: true, firstObservation: false, acquiredInWindow: false })).toBe("churn");
    const cash = summarizeCash([
      { kind: "first_payment", valueCents: 29_900, currency: "usd" },
      { kind: "messaging_purchase", valueCents: 2_000, currency: "usd" },
      { kind: "refund", valueCents: 2_000, currency: "usd" },
      { kind: "renewal", valueCents: 10_000, currency: "cad" },
    ]);
    expect(cash).toMatchObject({ subscription: { USD: 29_900, CAD: 10_000 }, variable: { USD: 2_000 }, refunds: { USD: 2_000 }, collected: { USD: 31_900, CAD: 10_000 } });
    expect(cac(null, 3)).toMatchObject({ cents: null });
    expect(cac(90_000, 3)).toEqual({ cents: 30_000, why: null });

    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const { companyId } = await company(t, "owner-1", "Juniper Cleaning");
    await t.run(async (ctx) => {
      const row = { companyId, product: "platform" as const, ref: "in_1", amountCents: 29_900, valueCents: 29_900, taxCents: 0, currency: "usd", occurredAt: NOW - 3_600_000, reason: "First invoice", createdAt: NOW };
      await ctx.db.insert("revenueEvents", { ...row, env: "production", kind: "first_payment" });
      await ctx.db.insert("revenueEvents", { ...row, env: "sandbox", kind: "first_payment", ref: "in_test" });
    });
    const window = { from: NOW - 86_400_000, to: NOW };
    const production = await admin.query(api.growthRevenue.summary, { env: "production", ...window });
    const sandbox = await admin.query(api.growthRevenue.summary, { env: "sandbox", ...window });
    expect(production.cash.collected).toEqual({ USD: 29_900 });
    expect(production.newCustomers).toBe(1);
    // Cash is not MRR: with no active subscription on the billing record, MRR is zero.
    expect(production.mrr.cents).toBe(0);
    expect(production.spend.cac).toMatchObject({ cents: null });
    expect(sandbox.newCustomers).toBe(1);
    expect(sandbox.cash.collected).toEqual({ USD: 29_900 });
    expect(production.notes.join(" ")).toMatch(/economics/);
  });

  it("counts an Enterprise company at its own contract price, and a free trial not at all", async () => {
    const t = start();
    const admin = await staffMember(t, ADMIN, "admin");
    const { companyId: big } = await company(t, "owner-big", "Harbor Facilities");
    const { companyId: trying } = await company(t, "owner-try", "Fern Cleaning");
    const account = (companyId: Id<"companies">, plan: "operate" | "expand", autumnPlanId: string, trialEndsAt: number | null = null) => ({ companyId, env: "production" as const, customerId: `company_${companyId}`, plan, autumnPlanId, subscription: { pastDue: false, startedAt: NOW - 86_400_000, periodEnd: NOW + 27 * 86_400_000, endsAt: null, scheduledPlan: null, scheduledAt: null, trialEndsAt }, credits: null, controls: { alertPercents: [50], autoTopUp: { enabled: false } }, alertsSent: { period: "2026-12", percents: [] }, notices: [], invoices: [], syncedAt: NOW });
    await t.run(async (ctx) => {
      await ctx.db.insert("enterpriseContracts", { companyId: big, state: "active", monthlyCents: 250_000, includedCredits: 10_000, limits: { office_users: 50, active_cleaners: 500, locations: 50, objectives: 50 }, startsAt: NOW - 86_400_000, autumnPlanId: "enterprise_big_1", history: [], createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("billingAccounts", account(big, "expand", "enterprise_big_1"));
      await ctx.db.insert("billingAccounts", account(trying, "operate", "operate", NOW + 5 * 86_400_000));
      // What the ledger recorded before: Expand's list price, and a trial as if it paid.
      await ctx.db.insert("growthMrrChanges", { env: "production", companyId: big, fromCents: 0, toCents: 69_900, kind: "new", autumnPlanId: "enterprise_big_1", at: NOW - 3_600_000 });
      await ctx.db.insert("growthMrrChanges", { env: "production", companyId: trying, fromCents: 0, toCents: 34_900, kind: "new", autumnPlanId: "operate", at: NOW - 3_600_000 });
    });
    const read = () => admin.query(api.growthRevenue.summary, { env: "production", from: NOW - 86_400_000, to: NOW + 86_400_000 });
    const before = await read();
    expect(before.mrr).toMatchObject({ cents: 250_000, paying: 1, byPlan: { enterprise: { count: 1, cents: 250_000 } } });
    expect(before.notes.join(" ")).toContain("1 company is on a free trial");
    // The ledger is put right, and nobody is said to have grown or left.
    await t.mutation(internal.growthRevenue.mrrSweep, { env: "production" });
    await t.mutation(internal.growthRevenue.mrrSweep, { env: "production" });
    const { movements } = await read();
    expect(movements).toMatchObject({ expansion: { count: 0 }, churn: { count: 0 }, baseline: { count: 2, cents: 250_000 - 69_900 - 34_900 } });
    // A contract that isn't on record is said, never guessed.
    await t.run(async (ctx) => ctx.db.delete((await ctx.db.query("enterpriseContracts").first())!._id));
    const missing = await read();
    expect(missing.mrr).toMatchObject({ cents: 0, paying: 0 });
    expect(missing.notes.join(" ")).toContain("no contract price on record");
  });

  it("tells the AI only what a prospect was really told, not a reply that waits, failed or was called off", async () => {
    const t = start();
    const as = await staffMember(t, ADMIN, "admin");
    const prospectId = await contact(as, { email: "lena@example.com", phone: "+15550100101" });
    const runId = await t.run(async (ctx) => {
      const conversationId = (await ensureConversation(ctx, prospectId))._id;
      const statuses = ["sent", "delivered", "queued", "sending", "unconfirmed", "failed", "blocked", "cancelled", "dry_run"] as const;
      for (const [i, status] of statuses.entries()) await ctx.db.insert("growthMessages", { conversationId, prospectId, direction: "outbound", channel: "email", author: { kind: "ai" }, body: status, status, attempts: 0, createdAt: NOW + i });
      const sourceMessageId = await ctx.db.insert("growthMessages", { conversationId, prospectId, direction: "inbound", channel: "email", author: { kind: "contact" }, body: "What does it cost?", status: "received", attempts: 0, createdAt: NOW + 20 });
      return ctx.db.insert("growthAiRuns", { prospectId, conversationId, trigger: "reply", state: "queued", rules: [], references: [], sourceMessageId, createdAt: NOW + 21 });
    });
    const material = await t.query(internal.growthAi.material, { runId });
    expect(material!.turns.map((turn) => turn.text)).toEqual(["sent", "delivered", "What does it cost?"]);
  });

  it("names a lead's channel from the whole word of its source", () => {
    const from = (source: string) => channelOf({ first: { source } } as never);
    expect(["facebook", "fb_ads", "ig", "Instagram", "meta", "fbads", "facebookads"].map(from)).toEqual(Array(7).fill("meta"));
    expect(["digital-newsletter", "email_signature", "metal-trade-show", "campaigns", "google"].map(from)).toEqual(Array(5).fill("website"));
  });
});

/** An active live enrollment with a queued automated text, as a journey step would leave them. */
async function seedAutomation(t: T, prospectId: Id<"prospects">) {
  return t.run(async (ctx) => {
    const staffId = (await ctx.db.query("staff").first())!._id;
    const journeyId = await ctx.db.insert("growthJourneys", { key: "test_nurture", name: "Nurture", description: "", trigger: { kind: "captured" }, draft: [], draftChangedAt: NOW, mode: "live", onPublish: "finish_on_old", publishedVersion: 1, updatedBy: staffId, createdAt: NOW, updatedAt: NOW });
    const enrollmentId = await ctx.db.insert("growthEnrollments", { journeyId, version: 1, prospectId, mode: "live", occurrence: "captured", state: "active", stepIndex: 0, nextRunAt: NOW + 86_400_000, anchorAt: NOW, enrolledAt: NOW, updatedAt: NOW });
    const conversation = await ctx.db.query("growthConversations").withIndex("by_prospect", (q) => q.eq("prospectId", prospectId)).first();
    const conversationId = conversation?._id ?? (await ctx.db.insert("growthConversations", { prospectId, status: "open", unread: 0, needsReply: false, lastMessageAt: NOW, createdAt: NOW }));
    const queuedId = await ctx.db.insert("growthMessages", { conversationId, prospectId, direction: "outbound", channel: "sms", author: { kind: "ai" }, body: "Checking in", status: "queued", attempts: 0, dueAt: NOW + 86_400_000, createdAt: NOW });
    return { enrollmentId, queuedId };
  });
}
