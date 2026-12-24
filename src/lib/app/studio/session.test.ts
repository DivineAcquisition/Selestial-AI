/** Saving a workflow's draft as someone works (session.ts), with a clock and a server that can be slow, away or ahead. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Edit } from "../../../../convex/lib/workflows/custom/edit";
import { COMMERCIAL_FOLLOW_UP } from "../../../../convex/lib/workflows/custom/fixtures";
import { phaseOf, type Kept } from "./draft";
import { DraftSession, SAVE_AFTER_MS, type Answer, type Arrival } from "./session";

const first: Arrival = { version: 1, draft: { name: "Follow-up", definition: COMMERCIAL_FOLLOW_UP }, via: "person", by: "Malik", mine: true };
const named = (name: string): Edit => ({ op: "rename", name });

function setup(kept: Kept | null = null) {
  const sent: { version: number; edits: Edit[]; answer: (value: Answer) => void; fail: () => void }[] = [];
  let shelf = kept;
  const session = new DraftSession(
    first,
    (version, edits) => new Promise((answer, reject) => sent.push({ version, edits, answer, fail: () => reject(new Error("Offline")) })),
    { read: () => shelf, write: (next) => (shelf = next) },
    () => "Not saved. Trying again.",
  );
  const settle = () => vi.advanceTimersByTimeAsync(0);
  return { session, sent, settle, shelf: () => shelf, phase: () => phaseOf(session.state) };
}

describe("saving as someone works", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("waits for a pause, sends one request at a time, and keeps nothing once it is saved", async () => {
    const s = setup();
    s.session.change([named("A")]);
    vi.advanceTimersByTime(SAVE_AFTER_MS - 1);
    s.session.change([named("AB")]);
    vi.advanceTimersByTime(SAVE_AFTER_MS - 1);
    expect(s.sent).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(s.sent).toMatchObject([{ version: 1, edits: [named("AB")] }]);
    s.session.change([named("ABC")]);
    vi.advanceTimersByTime(5000);
    expect(s.sent).toHaveLength(1);
    expect(s.shelf()?.edits).toEqual([named("AB"), named("ABC")]);
    s.sent[0].answer({ ok: true, version: 2 });
    await s.settle();
    vi.advanceTimersByTime(SAVE_AFTER_MS);
    expect(s.sent[1]).toMatchObject({ version: 2, edits: [named("ABC")] });
    s.sent[1].answer({ ok: true, version: 3 });
    await s.settle();
    expect([s.phase(), s.shelf()]).toEqual(["saved", null]);
  });

  it("tries again after a dropped connection, and at once when it is back", async () => {
    const s = setup();
    s.session.change([named("A")]);
    vi.advanceTimersByTime(SAVE_AFTER_MS);
    s.sent[0].fail();
    await s.settle();
    expect([s.phase(), s.session.state.problem]).toEqual(["error", "Not saved. Trying again."]);
    await vi.advanceTimersByTimeAsync(3000);
    expect(s.sent).toHaveLength(2);
    s.sent[1].fail();
    await s.settle();
    void s.session.retry();
    expect(s.sent[2]).toMatchObject({ version: 1, edits: [named("A")] });
    s.sent[2].answer({ ok: true, version: 2 });
    await s.settle();
    expect(s.phase()).toBe("saved");
  });

  it("stops and asks when someone else saved first", async () => {
    const s = setup();
    s.session.change([named("Mine")]);
    vi.advanceTimersByTime(SAVE_AFTER_MS);
    s.session.arrive({ ...first, version: 2, draft: { ...first.draft, name: "Theirs" }, by: "Dana", mine: false });
    s.sent[0].answer({ ok: false, code: "conflict", words: "Dana changed it first." });
    await s.settle();
    expect(s.phase()).toBe("conflict");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.sent).toHaveLength(1);
    expect(await s.session.flush()).toBeNull();
    s.session.resolve("mine");
    vi.advanceTimersByTime(SAVE_AFTER_MS);
    expect(s.sent[1]).toMatchObject({ version: 2, edits: [named("Mine")] });
  });

  it("doesn't keep sending what the server refused, until it is changed", async () => {
    const s = setup();
    s.session.change([named("A")]);
    vi.advanceTimersByTime(SAVE_AFTER_MS);
    s.sent[0].answer({ ok: false, code: "refused", words: "That step is locked." });
    await s.settle();
    await vi.advanceTimersByTimeAsync(60_000);
    expect([s.sent.length, s.session.state.problem, await s.session.flush()]).toEqual([1, "That step is locked.", null]);
    s.session.undo();
    vi.advanceTimersByTime(SAVE_AFTER_MS);
    expect(s.sent).toHaveLength(2);
  });

  it("saves everything before a test or a publish, and says which version holds it", async () => {
    const s = setup();
    expect(await s.session.flush()).toBe(1);
    s.session.change([named("A")]);
    const done = s.session.flush();
    s.sent[0].answer({ ok: true, version: 2 });
    expect(await done).toBe(2);
    s.session.change([named("B")]);
    const lost = s.session.flush();
    s.sent[1].fail();
    expect(await lost).toBeNull();
  });

  it("picks up what a closed tab hadn't saved", () => {
    const s = setup({ version: 1, edits: [named("Unsaved")], at: 1 });
    expect(s.session.state.now.name).toBe("Unsaved");
    s.session.subscribe(() => undefined);
    vi.advanceTimersByTime(SAVE_AFTER_MS);
    expect(s.sent[0]).toMatchObject({ version: 1, edits: [named("Unsaved")] });
  });
});
