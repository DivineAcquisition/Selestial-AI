/**
 * @vitest-environment edge-runtime
 *
 * What Selestial writes into a company's HighLevel (convex/highlevelMirror.ts): deals as opportunities, visits as
 * appointments, tags and notes, only as the Owner chose. Against the real backend (convex-test) with a fake HighLevel
 * (tests/highlevelHarness.ts): nothing reaches HighLevel. Request shapes follow HighLevel's v2 OpenAPI specs as
 * checked on December 3, 2026; no live sub-account has been used.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { addMember } from "../tests/harness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, type FakeHighLevel } from "../tests/highlevelHarness";
import { flush, qualitySetup } from "../tests/qualityHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { highLevelClient, HL_SCOPES, mockHighLevel } from "./lib/highlevel/client";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let undoDispatch: () => void;
let env: Awaited<ReturnType<typeof highLevelEnv>>;

beforeEach(async () => {
  undoDispatch = dispatchTestEnv();
  env = await highLevelEnv();
});
afterEach(() => {
  env.undo();
  undoDispatch();
});

type Setup = Awaited<ReturnType<typeof qualitySetup>>;
type Agent = "sales" | "dispatch" | "customer-care" | "quality" | "retention" | "recruiter";
const STAGES = { new: "S-new", qualifying: "S-qual", quoting: "S-quote" };

/** Connected with the full grant, the client matched to HighLevel contact CT1, and the pipeline and calendar listed. */
async function ready(agents: Agent[] = ["sales", "dispatch", "quality"], scopes: string[] = [...HL_SCOPES]): Promise<{ s: Setup; hl: FakeHighLevel; connectionId: Id<"highlevelConnections"> }> {
  const s = await qualitySetup();
  const hl = fakeHighLevel({ scopes });
  await connectAndActivate(s, { agents });
  const connectionId = (await s.t.run(async (ctx) => ctx.db.query("highlevelConnections").first()))!._id;
  await s.t.run(async (ctx) => {
    await ctx.db.insert("highlevelContacts", { companyId: s.companyId, connectionId, contactId: "CT1", phones: [], emails: [], state: "matched", customerId: s.place.customerId, method: "matched_address", updatedAt: Date.now() });
  });
  await s.as.mutation(api.highlevelMirror.refreshChoices, { companyId: s.companyId });
  await flush(s.t);
  hl.writes = 0;
  return { s, hl, connectionId };
}

const run = async (s: Setup, connectionId: Id<"highlevelConnections">) => {
  const n = await s.t.action(internal.highlevelMirror.run, { connectionId });
  await flush(s.t);
  return n;
};
const choose = (s: Setup, fields: { notes?: boolean; tags?: boolean; pipeline?: boolean; calendar?: boolean }) =>
  s.as.mutation(api.highlevelMirror.saveWrites, { companyId: s.companyId, notes: fields.notes ?? false, tags: fields.tags ?? false, ...(fields.pipeline ? { pipeline: { id: "PL1", stages: STAGES } } : {}), ...(fields.calendar ? { calendarId: "CAL1" } : {}) });
const turnOn = (s: Setup, opportunities: boolean, appointments: boolean, agents: Agent[] = ["sales", "dispatch", "quality"]) => s.as.mutation(api.highlevel.saveSetup, { companyId: s.companyId, opportunities, appointments, history: "none", agents });
const visit = (s: Setup, startsAt: number, customerId?: Id<"customers">) =>
  s.t.run(async (ctx) => ctx.db.insert("jobs", { companyId: s.companyId, customerId: customerId ?? s.place.customerId, propertyId: s.place.propertyId, serviceType: "Standard clean", scope: "Whole home", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, status: "scheduled", createdAt: Date.now() }));
const deal = (s: Setup, stage: "new" | "qualifying" | "quoting" | "won" | "lost", fields: { updatedAt?: number } = {}) =>
  s.t.run(async (ctx) => ctx.db.insert("salesOpportunities", { companyId: s.companyId, title: "Sparkle home, weekly", segment: "residential", customerId: s.place.customerId, stage, followUps: "on", estimateCents: 18000, createdAt: Date.now(), updatedAt: fields.updatedAt ?? Date.now() }));

describe("Writing into HighLevel", () => {
  it("writes nothing until the Owner chooses it, and only the Owner chooses, from what HighLevel listed", async () => {
    const { s, hl, connectionId } = await ready();
    await visit(s, Date.now() + DAY);
    await deal(s, "new");
    expect(await run(s, connectionId)).toBe(0);
    expect(hl.writes).toBe(0);
    const view = await s.as.query(api.highlevelMirror.writes, { companyId: s.companyId });
    expect(view?.choices?.pipelines[0]).toMatchObject({ id: "PL1", stages: [{ id: "S-new" }, { id: "S-qual" }, { id: "S-quote" }] });
    expect(view?.choices?.calendars).toEqual([{ id: "CAL1", name: "Selestial visits" }]);
    expect(view?.allowed).toEqual({ opportunities: false, appointments: false, tags: false, notes: false });
    await expect(s.as.mutation(api.highlevelMirror.saveWrites, { companyId: s.companyId, notes: false, tags: false, calendarId: "NOT-LISTED" })).rejects.toThrow(/calendar HighLevel listed/);
    await expect(s.as.mutation(api.highlevelMirror.saveWrites, { companyId: s.companyId, notes: false, tags: false, pipeline: { id: "PL1", stages: { ...STAGES, quoting: "S-other" } } })).rejects.toThrow(/stage from that pipeline/);
    const manager = await addMember(s.t, s.as, s.companyId, "manager-1", "manager");
    await expect(manager.mutation(api.highlevelMirror.saveWrites, { companyId: s.companyId, notes: true, tags: true })).rejects.toThrow();
  });

  it("shows visits on the chosen calendar with a note, moves and cancels them there, never twice and never deleted", async () => {
    const { s, hl, connectionId } = await ready();
    await turnOn(s, false, true);
    await choose(s, { calendar: true, notes: true });
    await flush(s.t);
    const start = Date.now() + DAY;
    const jobId = await visit(s, start);
    // Another client's visit, with no matched HighLevel contact, isn't written anywhere.
    const stranger = await s.t.run(async (ctx) => {
      const mine = (await ctx.db.get(s.place.customerId))!;
      return ctx.db.insert("customers", { companyId: s.companyId, name: "Not in HighLevel", kind: mine.kind, status: "active", createdAt: Date.now() });
    });
    await visit(s, start + HOUR, stranger);
    await run(s, connectionId);
    expect(hl.appointments.size).toBe(1);
    const [[apptId, appt]] = [...hl.appointments];
    expect(appt).toMatchObject({ calendarId: "CAL1", contactId: "CT1", title: "Cleaning: Standard clean", appointmentStatus: "confirmed", startTime: new Date(start).toISOString() });
    expect(appt.description).toContain(`Selestial visit ${jobId}.`);
    expect(hl.notes).toEqual([{ contactId: "CT1", body: expect.stringMatching(/^Selestial: visit booked for /) }]);
    // Nothing changed: nothing written.
    hl.writes = 0;
    await run(s, connectionId);
    expect(hl.writes).toBe(0);
    // Moved in Selestial: the same appointment moves.
    await s.t.run(async (ctx) => ctx.db.patch(jobId, { startsAt: start + 3 * HOUR, endsAt: start + 5 * HOUR }));
    await run(s, connectionId);
    expect(hl.appointments.size).toBe(1);
    expect(hl.appointments.get(apptId)?.startTime).toBe(new Date(start + 3 * HOUR).toISOString());
    expect(hl.notes.at(-1)?.body).toMatch(/^Selestial: visit moved to /);
    // Cancelled in Selestial: marked cancelled there, not deleted.
    await s.t.run(async (ctx) => ctx.db.patch(jobId, { status: "cancelled" }));
    await run(s, connectionId);
    expect(hl.appointments.get(apptId)?.appointmentStatus).toBe("cancelled");
    expect(hl.notes.at(-1)?.body).toMatch(/was cancelled\.$/);
  });

  it("a create with no answer is found in HighLevel, not made twice", async () => {
    const { s, hl, connectionId } = await ready();
    await turnOn(s, false, true);
    await choose(s, { calendar: true });
    await flush(s.t);
    hl.appointments.clear();
    await visit(s, Date.now() + DAY);
    hl.writeAnswers.push("uncertain");
    await run(s, connectionId);
    expect(hl.appointments.size).toBe(1);
    const [row] = await s.t.run((ctx) => ctx.db.query("highlevelMirrors").collect());
    expect(row).toMatchObject({ kind: "appointment", state: "uncertain" });
    await run(s, connectionId);
    expect(hl.appointments.size).toBe(1);
    const [again] = await s.t.run((ctx) => ctx.db.query("highlevelMirrors").collect());
    expect(again).toMatchObject({ state: "written", remoteId: "appt-1" });
  });

  it("needs Dispatch allowed for the calendar and Sales for the pipeline", async () => {
    const { s, hl, connectionId } = await ready(["quality"]);
    await turnOn(s, true, true, ["quality"]);
    await choose(s, { calendar: true, pipeline: true });
    await flush(s.t);
    await visit(s, Date.now() + DAY);
    await deal(s, "new");
    await run(s, connectionId);
    expect(hl.appointments.size + hl.opportunities.size).toBe(0);
  });

  it("keeps Sales' deals in the chosen pipeline and stages from when it was chosen, and closes them won or lost", async () => {
    const { s, hl, connectionId } = await ready();
    await turnOn(s, true, false);
    const old = await deal(s, "new", { updatedAt: Date.now() - DAY });
    await choose(s, { pipeline: true, notes: true });
    await flush(s.t);
    const dealId = await deal(s, "new");
    await deal(s, "won");
    await run(s, connectionId);
    // Only the open deal made after the pipeline was chosen; the older one and the already-won one stay out.
    expect([...hl.opportunities.values()]).toEqual([{ pipelineId: "PL1", pipelineStageId: "S-new", name: "Sparkle home, weekly", status: "open", monetaryValue: 180, contactId: "CT1" }]);
    expect(old).toBeDefined();
    await s.t.run(async (ctx) => ctx.db.patch(dealId, { stage: "quoting", updatedAt: Date.now() + 5000 }));
    await run(s, connectionId);
    expect(hl.opportunities.get("opp-1")).toMatchObject({ pipelineStageId: "S-quote", status: "open" });
    expect(hl.notes.at(-1)?.body).toBe('Selestial: Sales moved "Sparkle home, weekly" to Quoting.');
    await s.t.run(async (ctx) => ctx.db.patch(dealId, { stage: "won", updatedAt: Date.now() + 9000 }));
    await run(s, connectionId);
    expect(hl.opportunities.get("opp-1")?.status).toBe("won");
    expect(hl.opportunities.size).toBe(1);
  });

  it("tags matched contacts once; a refusal isn't retried; a refused grant needs reconnecting", async () => {
    const { s, hl, connectionId } = await ready();
    await choose(s, { tags: true });
    await flush(s.t);
    expect([...(hl.tags.get("CT1") ?? [])]).toEqual(["selestial client"]);
    hl.writes = 0;
    await run(s, connectionId);
    expect(hl.writes).toBe(0);
    // A second contact HighLevel refuses to tag: recorded, not tried again.
    await s.t.run(async (ctx) => {
      await ctx.db.insert("highlevelContacts", { companyId: s.companyId, connectionId, contactId: "CT2", phones: [], emails: [], state: "matched", cleanerId: s.cleaners.Lena, method: "confirmed", updatedAt: Date.now() });
    });
    hl.writeAnswers.push("refused");
    await run(s, connectionId);
    await run(s, connectionId);
    expect(hl.writes).toBe(1);
    expect(await s.as.query(api.highlevelMirror.writes, { companyId: s.companyId })).toMatchObject({ refused: 1, written: { tags: 1 } });
    // A contact under review is never written to.
    await s.t.run(async (ctx) => {
      await ctx.db.insert("highlevelContacts", { companyId: s.companyId, connectionId, contactId: "CT3", phones: [], emails: [], state: "review", updatedAt: Date.now() });
    });
    // HighLevel refuses Selestial's access mid-run: it stops and asks for a reconnect.
    await s.t.run(async (ctx) => {
      await ctx.db.insert("highlevelContacts", { companyId: s.companyId, connectionId, contactId: "CT4", phones: [], emails: [], state: "matched", cleanerId: s.cleaners.Rosa, method: "confirmed", updatedAt: Date.now() });
    });
    hl.writeAnswers.push("unauthorized");
    await run(s, connectionId);
    expect(hl.tags.has("CT3")).toBe(false);
    expect((await s.t.run((ctx) => ctx.db.get(connectionId)))?.status).toBe("reconnect_required");
  });

  it("an install without the write grants writes nothing and says why", async () => {
    const { s, hl, connectionId } = await ready(["sales", "dispatch"], ["conversations.readonly", "conversations/message.readonly", "contacts.readonly", "locations.readonly"]);
    await turnOn(s, true, true, ["sales", "dispatch"]);
    await s.t.run(async (ctx) => {
      const c = (await ctx.db.get(connectionId))!;
      await ctx.db.patch(connectionId, { choices: { pipelines: [{ id: "PL1", name: "P", stages: [{ id: "S-new", name: "a" }, { id: "S-qual", name: "b" }, { id: "S-quote", name: "c" }] }], calendars: [{ id: "CAL1", name: "C" }], at: Date.now() }, setup: { ...c.setup } });
    });
    await choose(s, { calendar: true, pipeline: true, tags: true, notes: true });
    await flush(s.t);
    await visit(s, Date.now() + DAY);
    await run(s, connectionId);
    expect(hl.writes).toBe(0);
    expect(await s.as.query(api.highlevelMirror.writes, { companyId: s.companyId })).toMatchObject({ granted: { contacts: false, opportunities: false, appointments: false } });
  });
});

describe("HighLevel write requests", () => {
  it("an appointment is always written with HighLevel's automations off, on the calendars API version", async () => {
    mockHighLevel.api = null;
    const calls: { url: string; init: RequestInit }[] = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: "appt-9" }), { status: 200 });
    }) as unknown as typeof fetch;
    const api = highLevelClient("token", null, fetcher);
    const result = await api.createAppointment({ calendarId: "CAL1", locationId: "LOC1", contactId: "CT1", title: "Cleaning", description: "d", startTime: "2026-12-05T15:00:00.000Z", endTime: "2026-12-05T17:00:00.000Z", appointmentStatus: "confirmed" });
    expect(result).toEqual({ ok: true, id: "appt-9" });
    expect(calls[0].url).toBe("https://services.leadconnectorhq.com/calendars/events/appointments");
    expect((calls[0].init.headers as Record<string, string>).Version).toBe("2021-04-15");
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ toNotify: false, contactId: "CT1", calendarId: "CAL1" });
    // A server error leaves it uncertain (looked for before writing again), never retried blindly.
    const failing = highLevelClient("token", null, (async () => new Response("", { status: 502 })) as unknown as typeof fetch);
    expect(await failing.addNote("CT1", "x")).toMatchObject({ ok: false, kind: "uncertain" });
    const notes = highLevelClient("token", null, (async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response(JSON.stringify({ note: { id: "n1" } }), { status: 201 }))) as unknown as typeof fetch);
    expect(await notes.addNote("CT1", "y".repeat(6000))).toEqual({ ok: true, id: "n1" });
    expect(JSON.parse(String(calls.at(-1)!.init.body)).body).toHaveLength(5000);
    expect((calls.at(-1)!.init.headers as Record<string, string>).Version).toBe("2021-07-28");
  });
});
