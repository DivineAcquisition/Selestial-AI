/**
 * @vitest-environment edge-runtime
 */
/**
 * Company Knowledge from what was said: voice notes and training recordings transcribed by ElevenLabs once an Owner
 * or Manager agrees to the credits (1 per started 10 minutes, never more than agreed, nothing when it fails), and
 * calls HighLevel or Quo already transcribed (free). ElevenLabs is a stand-in (lib/ai/elevenlabs.ts); billing is the
 * stand-in for Autumn with the test rate card (tests/setupBilling.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { setTranscriberForTests, shapeTranscript, type TranscribeOutcome } from "./lib/ai/elevenlabs";
import { eraseCustomerRecords } from "./lib/trust/erase";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const DAY = 86_400_000;

let next: TranscribeOutcome = { ok: false, kind: "outage", note: "Transcription isn't available right now. Nothing was charged; try again shortly." };
let asked: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  asked = [];
  setTranscriberForTests(async ({ url }) => {
    asked.push(url);
    return next;
  });
});
afterEach(() => {
  vi.useRealTimers();
  setTranscriberForTests(null);
});

async function setup() {
  const t = start();
  const owner = await company(t, "owner-v", "Voice Cleaning");
  const officeAs = await addMember(t, owner.as, owner.companyId, "office-v", "office");
  await owner.as.mutation(api.knowledgeBase.start, { companyId: owner.companyId });
  return { t, as: owner.as, companyId: owner.companyId, officeAs };
}
type S = Awaited<ReturnType<typeof setup>>;

async function recording(s: S, durationSeconds?: number, name = "walkthrough.m4a") {
  const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]) as BlobPart], { type: "audio/mp4" })));
  const added = await s.as.mutation(api.knowledgeSources.addUpload, { companyId: s.companyId, storageId, name, keepOriginal: false, durationSeconds });
  await settle(s.t);
  return added;
}

const executions = (s: S) => s.t.run(async (ctx) => ctx.db.query("aiExecutions").collect());
const view = (s: S, sourceId: Id<"knowledgeSources">) => s.as.query(api.knowledgeSources.source, { companyId: s.companyId, sourceId });

describe("transcribing a recording", () => {
  it("shapes ElevenLabs' words into turns by speaker, and keeps the measured length", () => {
    const shaped = shapeTranscript({
      text: "ignored when words are given",
      language_code: "en",
      audio_duration_secs: 75.4,
      words: [
        { text: "We", type: "word", start: 0, end: 0.2, speaker_id: "speaker_0" },
        { text: " ", type: "spacing", speaker_id: "speaker_0" },
        { text: "arrive", type: "word", start: 0.3, end: 0.6, speaker_id: "speaker_0" },
        { text: "(laughs)", type: "audio_event", speaker_id: "speaker_1" },
        { text: " ", type: "spacing", speaker_id: "speaker_1" },
        { text: "Okay.", type: "word", start: 1, end: 1.4, speaker_id: "speaker_1" },
      ],
    });
    expect(shaped).toEqual({ text: "Speaker 1: We arrive\n\nSpeaker 2: Okay.", seconds: 75, language: "en", speakers: 2 });
    expect(shapeTranscript({ text: "  Just one voice.  ", words: [] })).toMatchObject({ text: "Just one voice.", speakers: 1 });
    expect(shapeTranscript("nonsense")).toBeNull();
  });

  it("waits for a go-ahead with the cost of its length, then charges for the length transcribed", async () => {
    const s = await setup();
    const added = await recording(s, 25 * 60);
    let v = await view(s, added.sourceId);
    expect(v).toMatchObject({ status: "awaiting_confirmation", extraction: { method: "transcript", credits: 3, seconds: 1500 } });
    expect(asked).toHaveLength(0);
    expect(await executions(s)).toHaveLength(0);

    // A failure charges nothing and leaves the go-ahead waiting.
    await s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId: added.sourceId });
    await settle(s.t);
    v = await view(s, added.sourceId);
    expect(v.status).toBe("awaiting_confirmation");
    expect(await executions(s)).toMatchObject([{ task: "knowledge_transcription", state: "failed" }]);
    expect((await executions(s))[0].charged ?? 0).toBe(0);

    next = { ok: true, transcript: { text: "Speaker 1: Keys go back in the lockbox.\n\nSpeaker 2: Always photograph the lockbox closed.", seconds: 1140, language: "en", speakers: 2 } };
    const confirmed = await s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId: added.sourceId });
    expect(confirmed).toMatchObject({ ok: true, credits: 3 });
    await settle(s.t);
    expect(asked).toHaveLength(2);
    v = await view(s, added.sourceId);
    expect(v).toMatchObject({ status: "ready", method: "Recording, transcribed by AI", extraction: { byModel: true, uncertain: true, seconds: 1140 } });
    expect(v.extraction?.warnings.join(" ")).toMatch(/2 speakers/);
    // 19 minutes is 2 started blocks of 10, under the 3 agreed to.
    expect((await executions(s)).filter((e) => e.state === "completed")).toMatchObject([{ task: "knowledge_transcription", charged: 2 }]);
    const usage = await s.t.run(async (ctx) => (await ctx.db.query("aiUsage").collect()).filter((u) => u.capability === "transcribe"));
    expect(usage).toHaveLength(1);
  });

  it("never charges more than was agreed: a longer recording is held back until the real length is agreed", async () => {
    const s = await setup();
    // The browser said 9 minutes (1 credit); the recording is really 31 minutes (4 credits).
    const added = await recording(s, 9 * 60);
    expect((await view(s, added.sourceId)).extraction).toMatchObject({ credits: 1 });
    next = { ok: true, transcript: { text: "We bring our own supplies.", seconds: 31 * 60, language: "en", speakers: 1 } };
    await s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId: added.sourceId });
    await settle(s.t);
    let v = await view(s, added.sourceId);
    expect(v).toMatchObject({ status: "awaiting_confirmation", extraction: { credits: 4, seconds: 31 * 60 } });
    expect(v.statusNote).toMatch(/31 minutes.*Nothing was charged/);
    expect((await executions(s)).map((e) => [e.state, e.charged ?? 0])).toEqual([["failed", 0]]);
    // Its words are not shown, searched or drafted from while they wait.
    expect(v.text).toBeNull();
    const passages = await s.t.run(async (ctx) => ctx.db.query("knowledgePassages").collect());
    expect(passages.filter((p) => p.text.includes("supplies"))).toHaveLength(0);

    // The go-ahead at the real length releases them without sending the recording again.
    next = { ok: false, kind: "outage", note: "should not be called" };
    expect(await s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId: added.sourceId })).toMatchObject({ ok: true, credits: 4 });
    await settle(s.t);
    expect(asked).toHaveLength(1);
    v = await view(s, added.sourceId);
    expect(v).toMatchObject({ status: "ready", extraction: { seconds: 31 * 60 } });
    expect((await executions(s)).filter((e) => e.state === "completed")).toMatchObject([{ charged: 4 }]);
    const usage = await s.t.run(async (ctx) => (await ctx.db.query("aiUsage").collect()).filter((u) => u.capability === "transcribe"));
    expect(usage).toHaveLength(1);
    const held = await s.t.run(async (ctx) => (await ctx.db.query("knowledgeExtractions").collect()).map((x) => x.heldTranscript ?? null));
    expect(held.every((h) => h === null)).toBe(true);
  });

  it("refuses a recording measured over 3 hours, whatever the browser said, and charges nothing", async () => {
    const s = await setup();
    const added = await recording(s, 60);
    next = { ok: true, transcript: { text: "A very long day.", seconds: 4 * 3600, language: "en", speakers: 1 } };
    await s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId: added.sourceId });
    await settle(s.t);
    const v = await view(s, added.sourceId);
    expect(v.status).toBe("failed");
    expect(v.statusNote).toMatch(/longer than 3 hours/);
    expect((await executions(s))[0].charged ?? 0).toBe(0);
  });

  it("meters a timeout ElevenLabs may still bill, and stops offering after three failures", async () => {
    const s = await setup();
    const added = await recording(s, 20 * 60);
    next = { ok: false, kind: "timeout", note: "The transcription took too long to come back. Nothing was charged; try again." };
    for (let i = 0; i < 3; i += 1) {
      await s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId: added.sourceId });
      await settle(s.t);
    }
    const v = await view(s, added.sourceId);
    expect(v.status).toBe("failed");
    expect(v.statusNote).toMatch(/failed 3 times/);
    expect(await refusal(s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId: added.sourceId }))).toMatch(/isn't waiting/);
    expect((await executions(s)).every((e) => (e.charged ?? 0) === 0)).toBe(true);
    const usage = await s.t.run(async (ctx) => (await ctx.db.query("aiUsage").collect()).filter((u) => u.capability === "transcribe"));
    expect(usage.map((u) => u.outcome)).toEqual(["uncertain", "uncertain", "uncertain"]);
  });

  it("releases a transcription whose worker stopped part way: hold released, cost metered, counted as an attempt", async () => {
    const s = await setup();
    const added = await recording(s, 20 * 60);
    await s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId: added.sourceId });
    // The worker never finishes (it crashed after sending the recording).
    await s.t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
    });
    expect((await view(s, added.sourceId)).status).toBe("processing");
    vi.setSystemTime(NOW + 7 * 60 * 60 * 1000);
    await s.t.mutation(internal.knowledgeMaintenance.company, { companyId: s.companyId });
    const v = await view(s, added.sourceId);
    expect(v).toMatchObject({ status: "awaiting_confirmation", statusNote: expect.stringMatching(/stopped before it finished.*Nothing was charged/) });
    const extraction = await s.t.run(async (ctx) => (await ctx.db.query("knowledgeExtractions").collect()).find((x) => x.sourceId === added.sourceId)!);
    expect(extraction.attempts).toBe(1);
    expect((await executions(s)).map((e) => [e.state, e.charged ?? 0])).toEqual([["failed", 0]]);
    const usage = await s.t.run(async (ctx) => (await ctx.db.query("aiUsage").collect()).filter((u) => u.capability === "transcribe"));
    expect(usage.map((u) => u.outcome)).toEqual(["uncertain"]);
  });

  it("holds 3 hours when the browser couldn't tell the length, and charges nothing when no one spoke", async () => {
    const s = await setup();
    const added = await recording(s);
    expect((await view(s, added.sourceId)).extraction).toMatchObject({ credits: 18, seconds: null });
    next = { ok: true, transcript: { text: "", seconds: 40, language: null, speakers: 0 } };
    await s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId: added.sourceId });
    await settle(s.t);
    const v = await view(s, added.sourceId);
    expect(v.status).toBe("failed");
    expect(v.statusNote).toMatch(/No speech/);
    expect((await executions(s))[0]).toMatchObject({ state: "failed" });
    expect((await executions(s))[0].charged ?? 0).toBe(0);
  });

  it("refuses a recording over 3 hours, says why, and deletes what was uploaded", async () => {
    const s = await setup();
    const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob([new Uint8Array([1, 2, 3]) as BlobPart], { type: "audio/mpeg" })));
    const added = await s.as.mutation(api.knowledgeSources.addUpload, { companyId: s.companyId, storageId, name: "all-day.mp3", keepOriginal: false, durationSeconds: 4 * 3600 });
    await settle(s.t);
    const v = await view(s, added.sourceId);
    expect(v.status).toBe("unsupported");
    expect(v.statusNote).toMatch(/3 hours/);
    expect(await s.t.run(async (ctx) => ctx.storage.getUrl(storageId))).toBeNull();
    expect(asked).toHaveLength(0);
  });
});

/** A Quo call Quality has already read, with its transcript. */
async function quoCall(s: S, input: { customerId?: Id<"customers">; segments?: { kind: "company" | "external"; text: string }[]; at?: number }) {
  return s.t.run(async (ctx) => {
    const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId && m.role === "owner") as Doc<"members">;
    const existing = (await ctx.db.query("qualityConnections").collect()).find((c) => c.companyId === s.companyId);
    const connectionId =
      existing?._id ??
      (await ctx.db.insert("qualityConnections", {
        companyId: s.companyId,
        provider: "quo",
        externalId: "QUO1",
        label: "Quo",
        status: "connected",
        numbers: [],
        capabilities: { readMessages: "available", readThreads: "not_used", readCallMetadata: "available", readTranscripts: "available", readSummaries: "not_used", recordings: "not_used", webhooks: "available", send: "not_used" },
        readFrom: NOW - 30 * DAY,
        connectedBy: member._id,
        connectedAt: NOW - 30 * DAY,
        failures: 0,
      }));
    const segments = (input.segments ?? [
      { kind: "external", text: "Do you bring your own supplies?" },
      { kind: "company", text: "We do, and the vacuum too." },
      { kind: "company", text: "Pets should be in another room." },
    ]).map((seg, i) => ({ start: i * 5, end: i * 5 + 4, speakerKind: seg.kind, text: seg.text }));
    const at = input.at ?? NOW - 2 * DAY;
    return ctx.db.insert("qualityComms", {
      companyId: s.companyId,
      connectionId,
      provider: "quo",
      kind: "call",
      providerId: `call-${at}`,
      direction: "incoming",
      counterpart: "+15125550199",
      occurredAt: at,
      ingestedAt: at,
      durationSec: 260,
      transcript: { status: "completed", version: 1, segments, fetchedAt: at },
      matchedCustomerIds: input.customerId ? [input.customerId] : [],
      matchedCleanerIds: [],
      rechecks: 0,
    });
  });
}

describe("calls HighLevel or Quo already transcribed", () => {
  it("lists transcribed calls to Owners and Managers only, and uses one as a free source", async () => {
    const s = await setup();
    const customerId = await s.t.run(async (ctx) => ctx.db.insert("customers", { companyId: s.companyId, name: "Dana Whitfield", kind: "home", status: "active", createdAt: 0 }));
    const commId = await quoCall(s, { customerId });
    await quoCall(s, { at: NOW - 200 * DAY });

    expect(await s.officeAs.query(api.knowledgeCalls.recent, { companyId: s.companyId })).toEqual({ canUse: false, calls: [] });
    expect(await refusal(s.officeAs.mutation(api.knowledgeCalls.add, { companyId: s.companyId, table: "qualityComms", id: commId }))).toBeTruthy();

    const list = await s.as.query(api.knowledgeCalls.recent, { companyId: s.companyId });
    expect(list.calls).toHaveLength(1);
    expect(list.calls[0]).toMatchObject({ id: commId, provider: "quo", with: "Dana Whitfield", seconds: 260, sourceId: null });

    const made = await s.as.mutation(api.knowledgeCalls.add, { companyId: s.companyId, table: "qualityComms", id: commId });
    expect(made.duplicate).toBe(false);
    expect(await s.as.mutation(api.knowledgeCalls.add, { companyId: s.companyId, table: "qualityComms", id: commId })).toEqual({ sourceId: made.sourceId, duplicate: true });
    const v = await view(s, made.sourceId);
    expect(v).toMatchObject({ status: "ready", kind: "call", method: "Recording, transcribed by AI" });
    expect(v.label).toMatch(/^Call with Dana Whitfield/);
    expect(v.extraction?.warnings.join(" ")).toMatch(/Transcribed by Quo/);
    const text = await s.t.run(async (ctx) => (await ctx.db.query("knowledgeExtractions").collect()).find((x) => x.sourceId === made.sourceId)?.text);
    expect(text).toBe("Other side: Do you bring your own supplies?\n\nCompany: We do, and the vacuum too. Pets should be in another room.");
    expect(await executions(s)).toHaveLength(0);
    expect((await s.as.query(api.knowledgeCalls.recent, { companyId: s.companyId })).calls[0].sourceId).toBe(made.sourceId);
  });

  it("refuses a call without a finished transcript", async () => {
    const s = await setup();
    const commId = await quoCall(s, {});
    await s.t.run(async (ctx) => ctx.db.patch(commId, { transcript: { status: "in_progress", version: 1, segments: [], fetchedAt: NOW } }));
    expect(await refusal(s.as.mutation(api.knowledgeCalls.add, { companyId: s.companyId, table: "qualityComms", id: commId }))).toMatch(/no transcript/);
  });

  it("follows a revised transcript, and stops when the call's transcript is gone", async () => {
    const s = await setup();
    const commId = await quoCall(s, {});
    const { sourceId } = await s.as.mutation(api.knowledgeCalls.add, { companyId: s.companyId, table: "qualityComms", id: commId });
    expect(await s.t.mutation(internal.knowledgeCalls.refresh, { sourceId })).toBe("same");

    await s.t.run(async (ctx) => ctx.db.patch(commId, { transcript: { status: "completed", version: 2, segments: [{ start: 0, end: 4, speakerKind: "company", text: "We bring supplies but not ladders." }], fetchedAt: NOW } }));
    expect(await s.t.mutation(internal.knowledgeCalls.refresh, { sourceId })).toBe("changed");
    const text = await s.t.run(async (ctx) => (await ctx.db.query("knowledgeExtractions").collect()).filter((x) => x.sourceId === sourceId && x.text).map((x) => x.text));
    expect(text).toEqual(["Company: We bring supplies but not ladders."]);

    await s.t.run(async (ctx) => ctx.db.patch(commId, { unavailableAt: NOW }));
    expect(await s.t.mutation(internal.knowledgeCalls.refresh, { sourceId })).toBe("gone");
    const v = await view(s, sourceId);
    expect(v.status).toBe("deleted");
    expect(v.statusNote).toMatch(/no longer in Selestial/);
  });

  it("puts a call stuck part way back to ready, so the daily pass reads it again", async () => {
    const s = await setup();
    const commId = await quoCall(s, {});
    const { sourceId } = await s.as.mutation(api.knowledgeCalls.add, { companyId: s.companyId, table: "qualityComms", id: commId });
    expect((await view(s, sourceId)).status).toBe("ready");
    await s.t.run((ctx) => ctx.db.patch(sourceId, { status: "processing", updatedAt: NOW }));
    vi.setSystemTime(NOW + 7 * 60 * 60 * 1000);
    await s.t.mutation(internal.knowledgeMaintenance.company, { companyId: s.companyId });
    expect(await view(s, sourceId)).toMatchObject({ status: "ready", statusNote: expect.stringMatching(/read again tomorrow/) });
  });

  it("stops a call's source and deletes its transcript when the client on it is erased", async () => {
    const s = await setup();
    const customerId = await s.t.run(async (ctx) => ctx.db.insert("customers", { companyId: s.companyId, name: "Dana Whitfield", kind: "home", status: "active", createdAt: 0 }));
    const commId = await quoCall(s, { customerId });
    const { sourceId } = await s.as.mutation(api.knowledgeCalls.add, { companyId: s.companyId, table: "qualityComms", id: commId });
    // Thousands of other sources, older than the call, and more calls with her than one step stops.
    const copies = await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...call } = (await ctx.db.get(sourceId))!;
      void _id;
      void _creationTime;
      for (let i = 0; i < 2100; i += 1) await ctx.db.insert("knowledgeSources", { ...call, kind: "upload", call: undefined, key: `upload:${i}`, label: `Upload ${i}`, updatedAt: 0, createdAt: 0 });
      const ids = [];
      for (let i = 0; i < 44; i += 1) ids.push(await ctx.db.insert("knowledgeSources", { ...call, key: `call:copy:${i}` }));
      return ids;
    });
    await s.t.run(async (ctx) => {
      await eraseCustomerRecords(Object.assign(ctx, { companyId: s.companyId }), (await ctx.db.get(customerId))!);
    });
    // The erased name never waits in the scheduler's arguments: only the job's id does.
    const scheduled = await s.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((f) => f.name.startsWith("knowledgeErasure")));
    expect(JSON.stringify(scheduled.map((f) => f.args))).not.toMatch(/Dana/);
    await settle(s.t);
    for (const id of [sourceId, ...copies]) {
      const source = await s.t.run(async (ctx) => ctx.db.get(id));
      expect(source).toMatchObject({ status: "removed" });
      expect(source?.label).not.toMatch(/Dana/);
    }
    const texts = await s.t.run(async (ctx) => (await ctx.db.query("knowledgeExtractions").collect()).filter((x) => x.sourceId === sourceId).map((x) => x.text ?? ""));
    expect(texts.join("")).toBe("");
    expect(await s.t.run(async (ctx) => ctx.db.query("knowledgeErasures").collect())).toEqual([]);
  });

  it("finishes an erasure scheduled before erasures had a job row", async () => {
    const s = await setup();
    const customerId = await s.t.run(async (ctx) => ctx.db.insert("customers", { companyId: s.companyId, name: "Dana Whitfield", kind: "home", status: "active", createdAt: 0 }));
    const commId = await quoCall(s, { customerId });
    const { sourceId } = await s.as.mutation(api.knowledgeCalls.add, { companyId: s.companyId, table: "qualityComms", id: commId });
    await s.t.mutation(internal.knowledgeErasure.step, { companyId: s.companyId, name: "Dana Whitfield", replacement: "(erased client)", records: [customerId], ownWords: true, phase: "uses", cursor: null, erasedGaps: [] });
    await settle(s.t);
    expect(await s.t.run(async (ctx) => ctx.db.get(sourceId))).toMatchObject({ status: "removed" });
    expect(await s.t.run(async (ctx) => ctx.db.query("knowledgeErasures").collect())).toEqual([]);
  });

  it("starts an erasure again from its last page when a step failed", async () => {
    const s = await setup();
    const customerId = await s.t.run(async (ctx) => ctx.db.insert("customers", { companyId: s.companyId, name: "Dana Whitfield", kind: "home", status: "active", createdAt: 0 }));
    const commId = await quoCall(s, { customerId });
    const { sourceId } = await s.as.mutation(api.knowledgeCalls.add, { companyId: s.companyId, table: "qualityComms", id: commId });
    // A job whose step never ran (it failed, and the scheduler doesn't retry mutations that throw).
    await s.t.run(async (ctx) => ctx.db.insert("knowledgeErasures", { companyId: s.companyId, name: "Dana Whitfield", replacement: "(erased client)", records: [customerId], ownWords: true, phase: "calls", cursor: null, erasedGaps: [], resumed: 0, startedAt: NOW, updatedAt: NOW }));
    expect(await s.t.mutation(internal.knowledgeErasure.resume, {})).toBe(0);
    vi.setSystemTime(NOW + 20 * 60_000);
    expect(await s.t.mutation(internal.knowledgeErasure.resume, {})).toBe(1);
    await settle(s.t);
    expect(await s.t.run(async (ctx) => ctx.db.get(sourceId))).toMatchObject({ status: "removed" });
    expect(await s.t.run(async (ctx) => ctx.db.query("knowledgeErasures").collect())).toEqual([]);
  });

  it("tells staff, by id only, about an erasure that keeps failing, and keeps retrying it", async () => {
    const s = await setup();
    const jobId = await s.t.run(async (ctx) => ctx.db.insert("knowledgeErasures", { companyId: s.companyId, name: "Dana Whitfield", replacement: "(erased client)", records: [], ownWords: true, phase: "versions", cursor: null, erasedGaps: [], resumed: 3, startedAt: NOW, updatedAt: NOW }));
    await s.t.mutation(internal.operations.runCheck, { check: "knowledge_erasure" });
    const incidents = await s.t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((i) => i.kind === "knowledge_erasure_stalled"));
    expect(incidents).toMatchObject([{ state: "needs_staff", companyId: s.companyId }]);
    expect(JSON.stringify(incidents)).toContain(jobId);
    expect(JSON.stringify(incidents)).not.toMatch(/Dana/);
    // It finishes on a later retry, and the incident closes on the next check.
    vi.setSystemTime(NOW + 20 * 60_000);
    await s.t.mutation(internal.knowledgeErasure.resume, {});
    await settle(s.t);
    expect(await s.t.run(async (ctx) => ctx.db.get(jobId))).toBeNull();
    await s.t.mutation(internal.operations.runCheck, { check: "knowledge_erasure" });
    const after = await s.t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((i) => i.kind === "knowledge_erasure_stalled"));
    expect(after.every((i) => i.state === "resolved")).toBe(true);
  });

  it("erases the client's name from every usage record, not only the newest, page by page", async () => {
    const s = await setup();
    const customerId = await s.t.run(async (ctx) => ctx.db.insert("customers", { companyId: s.companyId, name: "Dana Whitfield", kind: "home", status: "active", createdAt: 0 }));
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 5200; i += 1) await ctx.db.insert("knowledgeUses", { companyId: s.companyId, reader: "customer-care", purpose: "reply", cited: [], outcome: "missing", record: { table: "customers", id: i % 2 ? customerId : `other-${i}`, label: i % 2 ? "Dana Whitfield" : "Reply to Dana Whitfield's neighbour" }, at: NOW - i * 60_000 });
    });
    await s.t.run(async (ctx) => {
      await eraseCustomerRecords(Object.assign(ctx, { companyId: s.companyId }), (await ctx.db.get(customerId))!);
    });
    await settle(s.t);
    const labels = await s.t.run(async (ctx) => (await ctx.db.query("knowledgeUses").collect()).map((u) => u.record?.label ?? ""));
    expect(labels).toHaveLength(5200);
    expect(labels.filter((l) => l.includes("Dana Whitfield"))).toEqual([]);
  });
});
