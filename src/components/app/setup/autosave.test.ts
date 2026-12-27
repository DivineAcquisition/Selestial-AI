import { describe, expect, it } from "vitest";

import { copyHours } from "./business-inputs";
import { isEmpty, mergePatch, remaining, restoreLocal, shownStatus } from "./autosave";
import { compareRows, humanize } from "./compare";

describe("Setup autosave", () => {
  it("keeps the first request until the same words are saved", () => {
    expect(remaining({ firstRequest: "Three cleaners in 21 days" }, {})).toEqual({ firstRequest: "Three cleaners in 21 days" });
    expect(isEmpty(remaining({ firstRequest: "Three cleaners" }, { firstRequest: "Three cleaners" }))).toBe(true);
    expect(mergePatch({ firstRequest: "old" }, { firstRequest: "new" }).firstRequest).toBe("new");
  });
  it("merges newer edits over older ones field by field", () => {
    expect(mergePatch({ facts: { "company.location": "Austin" }, priority: "sales" }, { facts: { "contact.phone": "512" }, company: { name: "A" } })).toEqual({ priority: "sales", facts: { "company.location": "Austin", "contact.phone": "512" }, company: { name: "A" } });
  });

  it("clears only what a save carried, so an edit made while it was in flight is sent next, not lost", () => {
    const sent = { facts: { "company.location": "Austin" }, priority: "sales" };
    const now = { facts: { "company.location": "Austin, TX", "contact.phone": "512" }, priority: "sales" };
    expect(remaining(now, sent)).toEqual({ facts: { "company.location": "Austin, TX", "contact.phone": "512" } });
    expect(isEmpty(remaining(sent, sent))).toBe(true);
    expect(isEmpty({})).toBe(true);
  });

  it("copies one day's hours to the days chosen and leaves the others alone", () => {
    const hours = [
      { weekday: 1, startMinute: 480, endMinute: 1020 },
      { weekday: 6, startMinute: 600, endMinute: 840 },
    ];
    expect(copyHours(hours, 1, [2, 3, 1])).toEqual([
      { weekday: 1, startMinute: 480, endMinute: 1020 },
      { weekday: 2, startMinute: 480, endMinute: 1020 },
      { weekday: 3, startMinute: 480, endMinute: 1020 },
      { weekday: 6, startMinute: 600, endMinute: 840 },
    ]);
    expect(copyHours(hours, 4, [5])).toBe(hours);
  });
});

import { SaveQueue, type SaveInput, type Snapshot } from "./autosave";

/** A server with one setup row: it refuses a save that started from an older revision, like setup.save. */
function server(start = 0) {
  const state = { revision: start, saved: [] as SaveInput[], fail: null as string | null, gate: null as null | (() => void) };
  const save = async (input: SaveInput) => {
    if (state.gate) await new Promise<void>((resolve) => (state.gate = resolve));
    if (state.fail) throw new Error(state.fail);
    // The real mutation refuses with a ConvexError whose data carries the words.
    if (input.expectedRevision !== state.revision) throw Object.assign(new Error("stale"), { data: { code: "invalid", message: "Your setup was changed somewhere else, on another tab or device." } });
    state.saved.push(input);
    state.revision += 1;
    return { revision: state.revision };
  };
  return { state, save };
}

function queueFor(s: ReturnType<typeof server>, revision = s.state.revision, pending = {}) {
  const seen: Snapshot[] = [];
  const persisted: { base: number; pending: object }[] = [];
  const queue = new SaveQueue({ revision, step: "essentials", pending, save: s.save, onChange: (snap) => seen.push(snap), persist: (base, p) => persisted.push({ base, pending: p }) });
  return { queue, seen, persisted };
}

describe("SaveQueue", () => {
  it("tells what a save failed with, keeps the edits, and says nothing about a newer version saved elsewhere", async () => {
    const heard: unknown[] = [];
    const broken = new Error("[CONVEX M(setup:save)] [Request ID: 1] Server Error");
    const stale = Object.assign(new Error("stale"), { data: { code: "invalid", message: "Your setup was changed somewhere else. Reload to see it." } });
    const answers: unknown[] = [broken, stale];
    const queue = new SaveQueue({ revision: 1, step: "essentials", save: async () => { throw answers.shift(); }, onChange: () => undefined, onFailure: (error) => heard.push(error) });
    queue.edit({ priority: "sales" });
    expect(await queue.flush()).toBe(false);
    expect(queue.state).toMatchObject({ status: "failed", pending: { priority: "sales" } });
    expect(heard).toEqual([broken]);
    expect(await queue.flush()).toBe(false);
    expect(queue.state).toMatchObject({ status: "conflict", pending: { priority: "sales" } });
    expect(heard).toEqual([broken]);
  });

  it("says Saved only after the server confirms, and keeps an edit made while a save was in flight", async () => {
    const s = server();
    const { queue } = queueFor(s);
    queue.edit({ facts: { "company.location": "Austin" } });
    expect(queue.state.status).toBe("unsaved");
    s.state.gate = () => undefined;
    const first = queue.flush();
    await Promise.resolve();
    const release = s.state.gate!;
    expect(queue.state.status).toBe("saving");
    // Typed while the first save is on its way: newer than what was sent.
    queue.edit({ facts: { "company.location": "Austin, TX" } });
    s.state.gate = null;
    release();
    expect(await first).toBe(true);
    expect(queue.state).toMatchObject({ status: "unsaved", pending: { facts: { "company.location": "Austin, TX" } } });
    expect(await queue.flush()).toBe(true);
    expect(queue.state.status).toBe("saved");
    // The older value never overwrote the newer one: they were saved in order.
    expect(s.state.saved.map((row) => row.facts?.["company.location"])).toEqual(["Austin", "Austin, TX"]);
  });

  it("keeps every edit through a failed save, and retries it", async () => {
    const s = server();
    const { queue, persisted } = queueFor(s);
    queue.edit({ answers: { "jobs.where": "calendar" } });
    s.state.fail = "Failed to fetch";
    expect(await queue.flush()).toBe(false);
    expect(queue.state).toMatchObject({ status: "failed", error: expect.stringContaining("couldn't be reached"), pending: { answers: { "jobs.where": "calendar" } } });
    // Kept on the device for a reload.
    expect(persisted.at(-1)).toEqual({ base: 0, pending: { answers: { "jobs.where": "calendar" } } });
    // Moving on is refused while it is unsaved; the retry saves it.
    s.state.fail = null;
    expect(await queue.flush()).toBe(true);
    expect(queue.state).toMatchObject({ status: "saved", pending: {} });
    expect(persisted.at(-1)).toEqual({ base: 1, pending: {} });
  });

  it("never overwrites another tab's newer save: a conflict waits for the owner, who keeps theirs or loads the latest", async () => {
    const s = server();
    const tabA = queueFor(s).queue;
    const tabB = queueFor(s).queue;
    tabB.edit({ priority: "dispatch" });
    expect(await tabB.flush()).toBe(true);
    // Tab A saves on top of an older revision: refused, and its edit is kept.
    tabA.edit({ priority: "sales" });
    expect(await tabA.flush()).toBe(false);
    expect(tabA.state).toMatchObject({ status: "conflict", pending: { priority: "sales" } });
    // While in conflict nothing is sent on its own.
    tabA.edit({ secondary: ["retention"] });
    expect(tabA.shouldAutoSave).toBe(false);
    expect(await tabA.flush()).toBe(false);
    expect(s.state.saved).toHaveLength(1);
    // "Keep my changes" saves them over the newer revision.
    expect(await tabA.keepMine(s.state.revision)).toBe(true);
    expect(s.state.saved.at(-1)).toMatchObject({ priority: "sales", secondary: ["retention"], expectedRevision: 1 });
    // "Load the latest" drops this tab's edits instead.
    tabB.edit({ priority: "pricing" });
    expect(await tabB.flush()).toBe(false);
    tabB.discard(s.state.revision);
    expect(tabB.state).toMatchObject({ status: "saved", pending: {} });
  });

  it("adopts another tab's save when nothing is pending, and its own revisions are never mistaken for one", async () => {
    const s = server(4);
    const { queue } = queueFor(s);
    expect(queue.serverRevision(4)).toBe("none");
    expect(queue.serverRevision(5)).toBe("adopted");
    queue.edit({ facts: { "contact.phone": "512" } });
    expect(queue.serverRevision(6)).toBe("conflict");
    // A revision this tab made through Build is known.
    const other = queueFor(server(2)).queue;
    other.adopt(3);
    expect(other.serverRevision(3)).toBe("none");
  });

  it("restores unsaved edits after a reload as unsaved, and moving to another step saves even with no edits", async () => {
    const s = server();
    const { queue } = queueFor(s, 0, { company: { name: "Juniper" } });
    expect(queue.state.status).toBe("unsaved");
    expect(await queue.flush({ step: "context" })).toBe(true);
    expect(s.state.saved[0]).toMatchObject({ company: { name: "Juniper" }, step: "context" });
    expect(await queue.flush({ step: "build" })).toBe(true);
    expect(s.state.saved[1]).toMatchObject({ step: "build", expectedRevision: 1 });
    expect(await queue.flush()).toBe(true);
    expect(s.state.saved).toHaveLength(2);
  });
});

function store(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) };
}

describe("unsaved edits are never thrown away (audit finding 05)", () => {
  it("restores edits made from an older revision as stale, and keeps them in this browser", () => {
    const local = store({ "selestial.draft.setup.u1.c1": JSON.stringify({ base: 3, patch: { company: { name: "Sparkle & Co" } } }) });
    expect(restoreLocal(local, "selestial.draft.setup.u1.c1", 5)).toEqual({ patch: { company: { name: "Sparkle & Co" } }, stale: true });
    expect(local.values.has("selestial.draft.setup.u1.c1")).toBe(true);
    expect(restoreLocal(local, "selestial.draft.setup.u1.c1", 3)).toEqual({ patch: { company: { name: "Sparkle & Co" } }, stale: false });
  });

  it("moves the earlier per-company copy to the per-person key", () => {
    const local = store({ "selestial.setup.pending.c1": JSON.stringify({ base: 2, patch: { priority: "sales" } }) });
    expect(restoreLocal(local, "selestial.draft.setup.u1.c1", 2, "selestial.setup.pending.c1")).toEqual({ patch: { priority: "sales" }, stale: false });
    expect(local.values.has("selestial.setup.pending.c1")).toBe(false);
    expect(local.values.has("selestial.draft.setup.u1.c1")).toBe(true);
  });

  it("reads nothing from a broken or empty copy, without throwing", () => {
    expect(restoreLocal(store({ k: "{" }), "k", 1)).toEqual({ patch: {}, stale: false });
    expect(restoreLocal(store({ k: JSON.stringify({ base: 1, patch: {} }) }), "k", 1)).toEqual({ patch: {}, stale: false });
    expect(restoreLocal(null, "k", 1)).toEqual({ patch: {}, stale: false });
  });

  it("starts a queue restored from an older revision as a conflict, which saves only when the owner keeps it", async () => {
    const s = server(5);
    const queue = new SaveQueue({ revision: 5, step: "essentials", pending: { priority: "sales" }, status: "conflict", save: s.save, onChange: () => undefined });
    expect(queue.state.status).toBe("conflict");
    expect(queue.shouldAutoSave).toBe(false);
    expect(await queue.flush()).toBe(false);
    expect(s.state.saved).toHaveLength(0);
    expect(await queue.keepMine(5)).toBe(true);
    expect(s.state.saved[0]).toMatchObject({ priority: "sales" });
  });

  it("brings back a server draft only when nothing is pending here, as unsaved or as a conflict", () => {
    const s = server(4);
    const { queue } = queueFor(s);
    expect(queue.restoreDraft({ company: { name: "A" } }, 4)).toBe("unsaved");
    expect(queue.restoreDraft({ company: { name: "B" } }, 4)).toBeNull();
    expect(queue.state.pending).toEqual({ company: { name: "A" } });
    const other = queueFor(server(6)).queue;
    expect(other.restoreDraft({ priority: "sales" }, 4)).toBe("conflict");
    expect(other.restoreDraft({}, 6)).toBeNull();
  });

  it("shows both versions of each changed field side by side", () => {
    const saved = { priority: "dispatch" as const, secondary: [], answers: { team_size: "5" }, facts: { "company.location": "Austin" }, name: "Sparkle", timezone: "America/Chicago", methods: ["website"] };
    const rows = compareRows({ priority: "sales", company: { name: "Sparkle & Co", timezone: "America/Chicago" }, answers: { team_size: "8" }, facts: { "company.location": "Austin" } }, saved as never);
    expect(rows).toEqual([
      { field: "priority", label: "Main goal", yours: "Answer leads and prepare quotes", saved: "Keep jobs covered" },
      { field: "company.name", label: "Business name", yours: "Sparkle & Co", saved: "Sparkle" },
      { field: "answers.team_size", label: "Team size", yours: "8", saved: "5" },
    ]);
    expect(humanize("serviceArea")).toBe("Service area");
    // An outcome set aside in one tab and not the other is a difference the owner can see.
    expect(compareRows({ deferred: ["care"] }, { ...saved, deferred: [] } as never)).toEqual([{ field: "deferred", label: "Set aside for later", yours: "Handle customer requests", saved: "Not set" }]);
  });

  it("says Offline only for work that isn't saved, and never hides a conflict behind it", () => {
    expect(shownStatus("saving", false)).toBe("offline");
    expect(shownStatus("unsaved", false)).toBe("offline");
    expect(shownStatus("failed", false)).toBe("offline");
    expect(shownStatus("saved", false)).toBe("saved");
    expect(shownStatus("conflict", false)).toBe("conflict");
    expect(shownStatus("saving", true)).toBe("saving");
  });
});
