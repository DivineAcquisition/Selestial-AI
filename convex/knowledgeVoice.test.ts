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

  it("never charges more than was agreed, even when the recording runs longer", async () => {
    const s = await setup();
    const added = await recording(s, 9 * 60);
    expect((await view(s, added.sourceId)).extraction).toMatchObject({ credits: 1 });
    next = { ok: true, transcript: { text: "We bring our own supplies.", seconds: 31 * 60, language: "en", speakers: 1 } };
    await s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId: added.sourceId });
    await settle(s.t);
    expect((await executions(s)).filter((e) => e.state === "completed")).toMatchObject([{ charged: 1 }]);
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

  it("stops a call's source and deletes its transcript when the client on it is erased", async () => {
    const s = await setup();
    const customerId = await s.t.run(async (ctx) => ctx.db.insert("customers", { companyId: s.companyId, name: "Dana Whitfield", kind: "home", status: "active", createdAt: 0 }));
    const commId = await quoCall(s, { customerId });
    const { sourceId } = await s.as.mutation(api.knowledgeCalls.add, { companyId: s.companyId, table: "qualityComms", id: commId });
    await s.t.run(async (ctx) => {
      await eraseCustomerRecords(Object.assign(ctx, { companyId: s.companyId }), (await ctx.db.get(customerId))!);
    });
    const source = await s.t.run(async (ctx) => ctx.db.get(sourceId));
    expect(source).toMatchObject({ status: "removed" });
    expect(source?.label).not.toMatch(/Dana/);
    const texts = await s.t.run(async (ctx) => (await ctx.db.query("knowledgeExtractions").collect()).filter((x) => x.sourceId === sourceId).map((x) => x.text ?? ""));
    expect(texts.join("")).toBe("");
  });
});
