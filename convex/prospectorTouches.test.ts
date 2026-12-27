/**
 * Prospector's calls and visits (docs/prospector/06-calls-and-visits.md): who is listed and who never is, what each
 * outcome does, and that one company never sees or touches another's. Every business, person and number is made up;
 * the map lookup is a stand-in, so nothing here reaches the Census Bureau or anyone's phone.
 */
import { writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { billing } from "../tests/setupBilling";
import { addMember, company, drainScheduled, refusal, start, type T } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { openingLine, phoneOf, shortestOrder } from "./lib/prospector/touches";
import { blankSpec } from "./lib/services/spec";

// Monday 1 March 2027, 10:00 in Austin.
const NOW = Date.UTC(2027, 2, 1, 16, 0);
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const AREAS = ["78701", "78702", "78703", "78704"];

type OrgSeed = Partial<Doc<"prospectorOrganizations">> & { name: string; person?: { name?: string; title?: string; email?: string; state?: Doc<"prospectorContacts">["state"] } };

async function setup(t: T, subject = "owner-t", name = "Juniper Commercial Cleaning") {
  const owner = await company(t, subject, name);
  billing.seed(owner.companyId, { plan: "expand", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  await publish(owner.as, owner.companyId, homeSpec({ ...blankSpec("commercial"), name: "Office cleaning", summary: "Offices and clinics.", category: "commercial", pricing: { method: "custom_quote", fromCents: 25000, laborMinutes: null } }));
  const memberId = await t.run(async (ctx) => {
    const row = (await ctx.db.get(owner.companyId))!;
    await ctx.db.patch(owner.companyId, { timezone: "America/Chicago", businessSettings: { ...(row.businessSettings ?? {}), serviceAreas: AREAS } as never });
    const service = (await ctx.db.query("services").collect()).find((s) => s.companyId === owner.companyId)!;
    await ctx.db.insert("prospectorSettings", {
      companyId: owner.companyId,
      status: "active",
      mode: "focused",
      targets: ["office", "dental", "fitness", "retail", "childcare", "warehouse"],
      customSegments: [],
      roles: [],
      serviceIds: [service._id],
      claims: [],
      excludedPostalCodes: [],
      limits: { monthlyCreditCap: 1000, firstBatch: 20, dailyNew: 15, dailyNewAfterRamp: 30, followUps: 2, followUpDays: [3, 7], coolDownDays: 90, sendStartHour: 8, sendEndHour: 17 },
      senderName: name,
      postalAddress: "100 Congress Ave, Austin, TX 78701",
      sources: { hunter: true, apollo: false, dataAxle: false },
      prefilled: [],
      createdAt: NOW - 30 * DAY,
      updatedAt: NOW - 30 * DAY,
    });
    return (await ctx.db.query("members").collect()).find((m) => m.companyId === owner.companyId)!._id;
  });
  await t.run((ctx) => ctx.db.patch(memberId, { name: "Sam Ortega" }));
  return { t, ...owner, memberId };
}
type S = Awaited<ReturnType<typeof setup>>;

async function business(s: S, seed: OrgSeed): Promise<Id<"prospectorOrganizations">> {
  const { person, ...org } = seed;
  return s.t.run(async (ctx) => {
    const id = await ctx.db.insert("prospectorOrganizations", {
      companyId: s.companyId,
      nameKey: seed.name.toLowerCase(),
      kind: "business",
      target: "office",
      stage: "ready",
      owner: "prospector",
      phone: "(512) 555-0142",
      address: { line1: "200 Lamar Blvd", city: "Austin", state: "TX", postalCode: "78701" },
      source: { kind: "upload", at: NOW - 9 * DAY },
      createdAt: NOW - 9 * DAY,
      updatedAt: NOW - DAY,
      ...org,
    });
    if (person) await ctx.db.insert("prospectorContacts", { companyId: s.companyId, organizationId: id, name: person.name, title: person.title, role: "office_manager", roleBasis: "source", central: false, email: person.email, state: person.state ?? "candidate", source: { kind: "upload", at: NOW }, createdAt: NOW, updatedAt: NOW });
    return id;
  });
}

/** An email Prospector sent, and a reply when given. */
async function emailed(s: S, organizationId: Id<"prospectorOrganizations">, at: number, input: { state?: Doc<"prospectorSequences">["state"]; reply?: { category: "pricing" | "interested"; body: string } } = {}) {
  return s.t.run(async (ctx) => {
    const contact = (await ctx.db
      .query("prospectorContacts")
      .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
      .first())!;
    const sequenceId = await ctx.db.insert("prospectorSequences", { companyId: s.companyId, organizationId, contactId: contact._id, state: input.state ?? "active", replyKey: `key-${organizationId}`, sent: 1, angle: "walkthrough_proposal", factIds: [], startedAt: at, updatedAt: at });
    const base = { companyId: s.companyId, organizationId, contactId: contact._id, sequenceId, step: 1, subject: "Cleaning", claims: [] };
    await ctx.db.insert("prospectorMessages", { ...base, direction: "out", kind: "first", body: "Hello.", state: "sent", sentAt: at, createdAt: at, to: contact.email });
    if (input.reply) await ctx.db.insert("prospectorMessages", { ...base, direction: "in", kind: "reply", body: input.reply.body, category: input.reply.category, state: "received", receivedAt: at + HOUR, createdAt: at + HOUR });
    await ctx.db.patch(organizationId, { stage: input.reply ? "replied" : "contacted", lastContactedAt: at });
    return sequenceId;
  });
}

const list = (s: S) => s.as.query(api.prospectorTouches.calls, { companyId: s.companyId }).then((r) => (r.started ? r : Promise.reject(new Error("not started"))));
const trip = (s: S) => s.as.query(api.prospectorTouches.visits, { companyId: s.companyId }).then((r) => (r.started ? r : Promise.reject(new Error("not started"))));
const row = (s: S, id: Id<"prospectorOrganizations">) => s.t.run(async (ctx) => (await ctx.db.get(id))!);

describe("Prospector · calls and visits", () => {
  let t: T;
  let asked: string[];
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    t = start();
    asked = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(String(url));
      return new Response(JSON.stringify({ result: { addressMatches: [{ matchedAddress: "200 LAMAR BLVD", coordinates: { x: -97.75, y: 30.27 } }] } }));
    });
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("lists who to call in order, with a true reason, and says who has no number", async () => {
    const s = await setup(t);
    const quiet = await business(s, { name: "Brightside Dental", target: "dental", person: { name: "Pat Lee", title: "Practice owner", email: "pat@brightside.example" } });
    await emailed(s, quiet, NOW - 3 * DAY);
    const reply = await business(s, { name: "Rivergate Law", person: { name: "Sam Doyle", email: "sam@rivergate.example" } });
    await emailed(s, reply, NOW - 2 * DAY, { reply: { category: "pricing", body: "What do you charge?" } });
    const due = await business(s, { name: "Corner Market", target: "retail", stage: "contacted", byHand: { callBackAt: NOW + HOUR } });
    await business(s, { name: "Little Oaks", target: "childcare", stage: "researched" });
    await business(s, { name: "Later Offices", byHand: { callBackAt: NOW + 3 * DAY } });
    await business(s, { name: "No Number LLC", phone: undefined });
    await business(s, { name: "Half Number LLC", phone: "555-01" });
    const today = await list(s);
    expect(today.today.map((r) => [r.name, r.why])).toEqual([
      ["Corner Market", "Asked you to call back"],
      ["Rivergate Law", "Wrote back: wants pricing"],
      ["Brightside Dental", "Emailed Friday, Feb 26, no reply"],
      ["Little Oaks", "No email address found"],
    ]);
    expect(today.today[0]!.id).toBe(due);
    expect(today.today[2]).toMatchObject({ person: "Pat Lee", title: "Practice owner", phone: { dial: "+15125550142", shown: "512 555 0142" }, when: { now: true } });
    expect(today.later.map((r) => r.name)).toEqual(["Later Offices"]);
    expect(today.noNumber).toBe(2);
  });

  it("never lists a customer, a Sales account, an opt-out, a listed name, a paused or resting business, or one outside the strategy", async () => {
    const s = await setup(t);
    const customerId = await t.run((ctx) => ctx.db.insert("customers", { companyId: s.companyId, name: "Kept", kind: "commercial", status: "active", createdAt: NOW } as never));
    await business(s, { name: "Our Customer", customerId });
    await business(s, { name: "With Sales", owner: "sales", stage: "handed_off" });
    await business(s, { name: "Said Stop", stage: "do_not_contact" });
    await business(s, { name: "Paused Co", pausedAt: NOW });
    await business(s, { name: "Resting Co", stage: "finished", lastContactedAt: NOW - 40 * DAY, coolDownUntil: NOW + 50 * DAY });
    await business(s, { name: "Opted Out", person: { name: "Lee", email: "lee@optedout.example", state: "opted_out" } });
    await business(s, { name: "Wrong Kind", target: "restaurant" });
    await business(s, { name: "Far Away", address: { line1: "1 Main St", city: "Dallas", state: "TX", postalCode: "75201" } });
    const listed = await business(s, { name: "Listed Co" });
    await t.run((ctx) => ctx.db.insert("prospectorExclusions", { companyId: s.companyId, kind: "name", value: "listed co", reason: "Asked", addedBy: { kind: "member", memberId: s.memberId }, createdAt: NOW }));
    const about = await business(s, { name: "About To Email", person: { name: "Kim", email: "kim@about.example" } });
    await emailed(s, about, NOW - 2 * DAY, { state: "scheduled" });
    const fresh = await business(s, { name: "Just Emailed", person: { name: "Ash", email: "ash@fresh.example" } });
    await emailed(s, fresh, NOW - 2 * HOUR);
    expect((await list(s)).today).toEqual([]);
    // A door can be knocked on while an email is out; every refusal still holds.
    expect((await trip(s)).stops.map((r) => r.name).sort()).toEqual(["About To Email", "Just Emailed"]);
    expect(await refusal(s.as.mutation(api.prospectorTouches.planTrip, { companyId: s.companyId, organizationIds: [listed] }))).toMatch(/Listed Co can't be on the trip/);
    // The cool-down still belongs to the email: soon after the last one, a call is the same approach.
    await business(s, { name: "Last Email Tuesday", stage: "finished", lastContactedAt: NOW - 6 * DAY, coolDownUntil: NOW + 84 * DAY });
    expect((await list(s)).today.map((r) => r.name)).toEqual(["Last Email Tuesday"]);
  });

  it("tries an unanswered call again in two business days, and three times at most; the emails carry on", async () => {
    const s = await setup(t);
    const id = await business(s, { name: "Brightside Dental", target: "dental", person: { name: "Pat Lee", email: "pat@brightside.example" } });
    const sequenceId = await emailed(s, id, NOW - 3 * DAY);
    const args = { companyId: s.companyId, organizationId: id, kind: "call" as const, outcome: "no_answer" as const };
    const first = await s.as.mutation(api.prospectorTouches.record, args);
    expect(new Date(first.againAt!).toISOString().slice(0, 13)).toBe("2027-03-03T16");
    expect((await list(s)).today).toEqual([]);
    expect((await list(s)).done).toBe(1);
    expect((await t.run((ctx) => ctx.db.get(sequenceId)))!.state).toBe("active");
    vi.setSystemTime(first.againAt! + 60_000);
    expect((await list(s)).today[0]).toMatchObject({ name: "Brightside Dental", why: "No answer Monday, Mar 1", tries: 1 });
    await s.as.mutation(api.prospectorTouches.record, args);
    await s.as.mutation(api.prospectorTouches.record, args);
    vi.setSystemTime(NOW + 12 * DAY);
    expect((await list(s)).today).toEqual([]);
  });

  it("a call back stops the emails, waits for its day and is a task until someone calls", async () => {
    const s = await setup(t);
    const id = await business(s, { name: "Rivergate Law", person: { name: "Sam Doyle", email: "sam@rivergate.example" } });
    const sequenceId = await emailed(s, id, NOW - 3 * DAY);
    const call = { companyId: s.companyId, organizationId: id, kind: "call" as const, outcome: "call_back" as const };
    expect(await refusal(s.as.mutation(api.prospectorTouches.record, call))).toBe("Pick a day to call back.");
    expect(await refusal(s.as.mutation(api.prospectorTouches.record, { ...call, callBackAt: NOW - DAY }))).toBe("Pick a day that hasn't passed.");
    await s.as.mutation(api.prospectorTouches.record, { ...call, callBackAt: NOW + 3 * DAY, note: "After the audit." });
    expect(await t.run((ctx) => ctx.db.get(sequenceId))).toMatchObject({ state: "stopped", stopReason: "owner" });
    const tasks = () => t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((task) => task.key === `prospector:callback:${id}`));
    expect(await tasks()).toMatchObject([{ status: "open", title: "Call Rivergate Law back", dueAt: NOW + 3 * DAY }]);
    expect((await list(s)).later.map((r) => r.name)).toEqual(["Rivergate Law"]);
    vi.setSystemTime(NOW + 3 * DAY);
    expect((await list(s)).today[0]!.why).toBe("Asked you to call back");
    await s.as.mutation(api.prospectorTouches.record, { ...call, outcome: "no_answer" });
    expect((await tasks()).map((task) => task.status)).toEqual(["done"]);
  });

  it("not interested goes on the do-not-contact list and is never listed again", async () => {
    const s = await setup(t);
    const id = await business(s, { name: "Pulse Gym", target: "fitness", domain: "pulse.example" });
    await s.as.mutation(api.prospectorTouches.record, { companyId: s.companyId, organizationId: id, kind: "visit", outcome: "not_interested" });
    expect((await row(s, id)).stage).toBe("do_not_contact");
    expect(await t.run((ctx) => ctx.db.query("prospectorExclusions").collect())).toMatchObject([{ kind: "domain", value: "pulse.example" }]);
    const calls = await list(s);
    expect(calls.today).toEqual([]);
    expect(calls.never.map((r) => r.name)).toEqual(["Pulse Gym"]);
    expect((await trip(s)).stops).toEqual([]);
    expect(await refusal(s.as.mutation(api.prospectorTouches.record, { companyId: s.companyId, organizationId: id, kind: "call", outcome: "no_answer" }))).toMatch(/do-not-contact list/);
  });

  it("a walkthrough goes to Sales once, with what was said; email is allowed only when they said so", async () => {
    const s = await setup(t);
    const id = await business(s, { name: "Maple Offices", person: { name: "Jordan Reyes", title: "Office manager" } });
    await t.run((ctx) => ctx.db.insert("prospectorFacts", { companyId: s.companyId, organizationId: id, topic: "size", kind: "fact", statement: "Three floors.", source: { kind: "website", label: "Their website" }, retrievedAt: NOW, confidence: "high", usable: true }));
    const record = { companyId: s.companyId, organizationId: id, kind: "visit" as const, outcome: "walkthrough" as const, note: "Carpet on two floors.", noticed: ["Floors", "Made up"], person: { name: "Jordan Reyes", email: "Jordan@maple.example", emailOk: false, when: "Thursday morning" } };
    expect(await refusal(s.as.mutation(api.prospectorTouches.record, { ...record, person: { email: "not an address" } }))).toBe("That email address doesn't look right.");
    const { opportunityId } = await s.as.mutation(api.prospectorTouches.record, record);
    expect(await row(s, id)).toMatchObject({ owner: "sales", stage: "handed_off", opportunityId });
    const opportunity = (await t.run((ctx) => ctx.db.get(opportunityId!)))!;
    expect(opportunity.intake).toMatchObject({ kind: "prospector" });
    expect(opportunity.inquiry).toBe("Jordan Reyes at Maple Offices asked for a walkthrough when Sam Ortega stopped by. Suits them: Thursday morning. Carpet on two floors.");
    const messages = await t.run(async (ctx) => (await ctx.db.query("salesMessages").collect()).filter((m) => m.opportunityId === opportunityId));
    // Said face to face: kept as the team's words, never as an email that arrived.
    expect(messages.find((m) => m.direction === "in")).toMatchObject({ channel: "internal" });
    const note = messages.find((m) => m.direction === "note")!.body;
    expect(note).toContain("Three floors. (Their website");
    expect(note).toContain("Seen at the door: floors.");
    expect(note).not.toContain("Made up");
    expect(await t.run(async (ctx) => (await ctx.db.query("contactPermissions" as never).collect()).length)).toBe(0);
    expect(await refusal(s.as.mutation(api.prospectorTouches.record, record))).toMatch(/Sales has this business now/);
    expect(await t.run(async (ctx) => (await ctx.db.query("salesOpportunities").collect()).length)).toBe(1);
  });

  it("a walkthrough from someone who had written back joins the opportunity their reply makes", async () => {
    const s = await setup(t);
    const id = await business(s, { name: "Rivergate Law", person: { name: "Sam Doyle", email: "sam@rivergate.example" } });
    const sequenceId = await emailed(s, id, NOW - 2 * DAY, { reply: { category: "pricing", body: "What do you charge?" } });
    const { opportunityId } = await s.as.mutation(api.prospectorTouches.record, { companyId: s.companyId, organizationId: id, kind: "call", outcome: "walkthrough", person: { when: "Friday" } });
    const opportunity = (await t.run((ctx) => ctx.db.get(opportunityId!)))!;
    expect(opportunity.dedupeKey).toBe(`prospector:${sequenceId}`);
    expect(opportunity.inquiry).toBe("What do you charge?");
    const bodies = await t.run(async (ctx) => (await ctx.db.query("salesMessages").collect()).map((m) => m.body).join("\n"));
    expect(bodies).toContain("asked for a walkthrough when Sam Ortega called. Suits them: Friday.");
  });

  it("suggests doors close together, keeps the ones a person chose, and looks up only what has no place yet", async () => {
    const s = await setup(t);
    const at = (lat: number, lng: number, line1: string) => ({ line1, city: "Austin", state: "TX", postalCode: "78701", lat, lng });
    const a = await business(s, { name: "Ash", address: at(30.27, -97.75, "1 A St") });
    const c = await business(s, { name: "Cedar", address: at(30.29, -97.75, "3 C St") });
    const b = await business(s, { name: "Birch", address: at(30.28, -97.75, "2 B St") });
    const far = await business(s, { name: "Far", address: at(30.55, -97.75, "9 Z St") });
    const unplaced = await business(s, { name: "Unplaced", address: { line1: "7 Q St", city: "Austin", state: "TX", postalCode: "78702" } });
    await business(s, { name: "No Street", address: { city: "Austin", state: "TX", postalCode: "78701" } });
    const suggested = await trip(s);
    expect(suggested.planned).toBe(false);
    expect(suggested.stops.map((r) => r.name)).toEqual(["Ash", "Birch", "Cedar"]);
    expect(suggested.stops[1]!.miles).toBeCloseTo(0.7, 1);
    expect(suggested.nearby.map((r) => r.name)).toEqual(["Far", "Unplaced"]);
    expect(suggested.noStreet).toBe(1);
    await s.as.mutation(api.prospectorTouches.planTrip, { companyId: s.companyId, organizationIds: [c, unplaced, a] });
    await drainScheduled(t);
    expect(asked).toHaveLength(1);
    expect(decodeURIComponent(asked[0]!)).toContain("7+Q+St");
    expect(asked[0]).not.toContain("Unplaced");
    expect((await row(s, unplaced)).address).toMatchObject({ lat: 30.27, lng: -97.75 });
    const kept = await trip(s);
    expect(kept.planned).toBe(true);
    expect(kept.stops.map((r) => r.id).sort()).toEqual([a, c, unplaced].sort());
    await s.as.mutation(api.prospectorTouches.record, { companyId: s.companyId, organizationId: a, kind: "visit", outcome: "flyer" });
    const after = await trip(s);
    expect(after.stops.map((r) => r.id)).not.toContain(a);
    expect(after.nearby.map((r) => r.id)).toEqual(expect.arrayContaining([b, far]));
    expect(after.nearby.map((r) => r.id)).not.toContain(a);
    expect(after.done).toBe(1);
    expect(await s.as.query(api.prospectorAccounts.account, { companyId: s.companyId, organizationId: a })).toMatchObject({ canVisit: true, touches: [{ kind: "visit", words: "Left a flyer", by: "Sam Ortega" }] });
  });

  it("prepares a call from what is known, says what isn't, and is an Owner's or a manager's to record", async () => {
    const s = await setup(t);
    const id = await business(s, { name: "Brightside Dental", target: "dental", person: { name: "Pat Lee", title: "Practice owner", email: "pat@brightside.example" } });
    await emailed(s, id, NOW - 3 * DAY);
    await t.run(async (ctx) => {
      const base = { companyId: s.companyId, organizationId: id, source: { kind: "website" as const, label: "Their website" }, retrievedAt: NOW, usable: true };
      await ctx.db.insert("prospectorFacts", { ...base, topic: "hours", kind: "fact", statement: "Closed on Fridays.", confidence: "high" });
      await ctx.db.insert("prospectorFacts", { ...base, topic: "size", kind: "estimate", statement: "About 10 people.", confidence: "medium" });
      await ctx.db.insert("prospectorFacts", { ...base, topic: "services", kind: "fact", statement: "Perhaps orthodontics.", confidence: "low" });
    });
    const call = (await s.as.query(api.prospectorTouches.prepare, { companyId: s.companyId, kind: "call", organizationId: id }))!;
    expect(call.askFor).toEqual({ name: "Pat Lee", title: "Practice owner", known: true });
    expect(call.say).toBe("Hi Pat, this is Sam with Juniper Commercial Cleaning. We emailed you on Friday. We do office cleaning here in Austin. Who looks after yours now?");
    expect(call.good.map((f) => [f.words, f.source])).toEqual([["Closed on Fridays.", "Their website"]]);
    expect(call.blocked).toBeNull();
    const bare = await business(s, { name: "Bare Co", phone: undefined, address: { city: "Austin", state: "TX", postalCode: "78701" } });
    const unknown = (await s.as.query(api.prospectorTouches.prepare, { companyId: s.companyId, kind: "call", organizationId: bare }))!;
    expect(unknown.askFor.known).toBe(false);
    expect(unknown.blocked).toBe("Prospector has no phone number for it.");
    expect((await s.as.query(api.prospectorTouches.prepare, { companyId: s.companyId, kind: "visit", organizationId: bare }))!.blocked).toBe("Prospector has no street address for it.");
    const office = await addMember(t, s.as, s.companyId, "office-t", "office");
    expect((await office.query(api.prospectorTouches.calls, { companyId: s.companyId })).started).toBe(true);
    expect(await refusal(office.mutation(api.prospectorTouches.record, { companyId: s.companyId, organizationId: id, kind: "call", outcome: "no_answer" }))).toBe("Not allowed.");
    expect(await refusal(s.as.mutation(api.prospectorTouches.record, { companyId: s.companyId, organizationId: id, kind: "call", outcome: "flyer" }))).toBe("That isn't how a call ends.");
  });

  it("keeps each company's businesses to itself", async () => {
    const s = await setup(t);
    const other = await setup(t, "owner-u", "Cedar Cleaning");
    const theirs = await business(other, { name: "Their Prospect" });
    expect((await list(s)).today).toEqual([]);
    expect((await trip(s)).stops).toEqual([]);
    expect(await s.as.query(api.prospectorTouches.prepare, { companyId: s.companyId, kind: "call", organizationId: theirs })).toBeNull();
    expect(await refusal(s.as.mutation(api.prospectorTouches.record, { companyId: s.companyId, organizationId: theirs, kind: "call", outcome: "no_answer" }))).toBe("That account isn't in this company.");
    expect(await refusal(s.as.mutation(api.prospectorTouches.planTrip, { companyId: s.companyId, organizationIds: [theirs] }))).toBe("That account isn't in this company.");
    expect(await refusal(s.as.query(api.prospectorTouches.calls, { companyId: other.companyId }))).toBeTruthy();
    expect((await row(other, theirs)).byHand).toBeUndefined();
  });

  it("reads numbers, orders stops and writes an opening from what is known", () => {
    expect(phoneOf("1 (512) 555-0142")?.dial).toBe("+15125550142");
    expect(phoneOf("+44 20 7946 0958")).toBeNull();
    expect(phoneOf(undefined)).toBeNull();
    const p = (n: string, lat: number | null) => ({ n, at: lat === null ? null : { lat, lng: 0 } });
    expect(shortestOrder([p("c", 3), p("?", null), p("a", 1), p("b", 2)], (x) => x.at).map((x) => x.n)).toEqual(["c", "b", "a", "?"]);
    expect(openingLine({ kind: "call", caller: "", sender: "Cedar Cleaning", contact: null, services: [], city: null, emailedAt: null, zone: "America/Chicago" })).toBe("Hi, this is Cedar Cleaning. We're a cleaning company. Who looks after yours now?");
    expect(openingLine({ kind: "visit", caller: "Sam Ortega", sender: "Cedar Cleaning", contact: "Pat Lee", services: ["Office cleaning", "Window washing", "Floors"], city: "Austin", emailedAt: null, zone: "America/Chicago" })).toBe("Hi, I'm Sam from Cedar Cleaning. We do office cleaning and window washing here in Austin. Is Pat Lee in?");
  });

  /** The screens' own answers from this backend, for tests/visual (tests/fixtures/prospectorTouches.json). */
  it("records the answers for the screens", async () => {
    const s = await setup(t, "owner-s", "Harbor Clean Co.");
    const at = (line1: string, lat: number, lng: number) => ({ line1, city: "Austin", state: "TX", postalCode: "78701", lat, lng });
    const dental = await business(s, { name: "Brightside Dental", target: "dental", phone: "512 555 0142", address: at("418 Congress Ave", 30.2665, -97.7431), website: "https://brightside.example", person: { name: "Pat Lee", title: "Practice owner", email: "pat@brightside.example" } });
    await emailed(s, dental, NOW - 3 * DAY);
    const law = await business(s, { name: "Rivergate Law", phone: "512 555 0118", address: at("301 W 6th St", 30.2688, -97.7462), person: { name: "Sam Doyle", title: "Office manager", email: "sam@rivergate.example" } });
    await emailed(s, law, NOW - 4 * DAY, { reply: { category: "pricing", body: "What do you charge?" } });
    await business(s, { name: "Corner Market", target: "retail", stage: "contacted", phone: "512 555 0171", address: at("700 Lavaca St", 30.2701, -97.7441), person: { name: "Leo Marsh", title: "Store manager" }, byHand: { calledAt: NOW - 4 * DAY, callBackAt: NOW + 5 * HOUR } });
    await business(s, { name: "Little Oaks", target: "childcare", stage: "researched", phone: "512 555 0160", address: at("912 Guadalupe St", 30.2719, -97.7429), person: { name: "Nia Brooks", title: "Director" } });
    const gym = await business(s, { name: "Pulse Gym", target: "fitness", phone: "512 555 0133", address: at("512 Colorado St", 30.2676, -97.7446), person: { name: "Ruben Ortiz", title: "General manager" } });
    await business(s, { name: "Maple Offices", phone: "512 555 0190", address: at("1100 Guadalupe St", 30.2738, -97.7421) });
    await business(s, { name: "Harbor Storage", target: "warehouse", phone: undefined, address: at("2400 E 6th St", 30.2605, -97.7158) });
    await business(s, { name: "Congress Suites", phone: "512 555 0125", address: at("816 Congress Ave", 30.2712, -97.7416), byHand: { callBackAt: NOW + 3 * DAY } });
    await business(s, { name: "Old Mill Offices", stage: "do_not_contact", nextAction: "Told your team they aren't interested, on a call." });
    await t.run(async (ctx) => {
      const base = { companyId: s.companyId, retrievedAt: NOW - 5 * DAY, usable: true, kind: "fact" as const, confidence: "high" as const, source: { kind: "website" as const, label: "Their website" } };
      await ctx.db.insert("prospectorFacts", { ...base, organizationId: dental, topic: "hours", statement: "Closed on Fridays." });
      await ctx.db.insert("prospectorFacts", { ...base, organizationId: dental, topic: "size", statement: "4 treatment rooms." });
      await ctx.db.insert("prospectorFacts", { ...base, organizationId: gym, topic: "hours", statement: "Opens at 5 AM on weekdays." });
    });
    const c = { companyId: s.companyId };
    const spoke = await business(s, { name: "Barton Law", stage: "contacted", phone: "512 555 0188", person: { name: "Ana Ruiz", title: "Office manager" } });
    await s.as.mutation(api.prospectorTouches.record, { ...c, organizationId: spoke, kind: "call", outcome: "not_interested", note: "Happy with who they have." });
    const first = { "prospectorTouches:today": await s.as.query(api.prospectorTouches.today, c), "prospectorTouches:calls": await s.as.query(api.prospectorTouches.calls, c), "prospectorTouches:visits": await s.as.query(api.prospectorTouches.visits, c), "prospector:onboarding": await s.as.query(api.prospector.onboarding, c), "prospector:overview": await s.as.query(api.prospector.overview, c), "salesWalkthroughs:get": await s.as.query(api.salesWalkthroughs.get, c), "prospectorAccounts:accounts": await s.as.query(api.prospectorAccounts.accounts, c), "prospectorAccounts:account": await s.as.query(api.prospectorAccounts.account, { ...c, organizationId: dental }), "prospectorActivity:activity": await s.as.query(api.prospectorActivity.activity, c), "prospectorActivity:report": await s.as.query(api.prospectorActivity.report, c) };
    const prepared = { call: await s.as.query(api.prospectorTouches.prepare, { ...c, kind: "call", organizationId: law }), callQuiet: await s.as.query(api.prospectorTouches.prepare, { ...c, kind: "call", organizationId: dental }), visit: await s.as.query(api.prospectorTouches.prepare, { ...c, kind: "visit", organizationId: gym }) };
    const flyer = await business(s, { name: "Barton Studio", target: "fitness", address: at("1 Barton Rd", 30.262, -97.76) });
    await s.as.mutation(api.prospectorTouches.record, { ...c, organizationId: flyer, kind: "visit", outcome: "flyer", note: "Front desk took it." });
    const later = { "prospectorTouches:visits": await s.as.query(api.prospectorTouches.visits, c) };
    expect(first["prospectorTouches:today"]).toMatchObject({ started: true, replies: 1 });
    expect(prepared.visit).toMatchObject({ name: "Pulse Gym", look: ["Floors and mats", "Locker rooms", "Glass front", "Cleaner's sign-in"] });
    const out = process.env.PROSPECTOR_TOUCHES_OUT;
    if (out) writeFileSync(out, `${JSON.stringify({ recordedAt: NOW, first, prepared, later }, null, 2)}\n`);
  });
});
