/** The editor's own logic (docs/workflows/16-workspace-build.md, "The editor"): nothing typed is lost, nobody's work is written over, and drawing never changes what runs. */
import { describe, expect, it } from "vitest";

import { checkDefinition } from "../../../../convex/lib/workflows/custom/check";
import { startFrom, type Draft, type Edit } from "../../../../convex/lib/workflows/custom/edit";
import { CALLOUT_COVER, COMMERCIAL_FOLLOW_UP, RECRUITER_REMINDER } from "../../../../convex/lib/workflows/custom/fixtures";
import { TEMPLATES } from "../../../../convex/lib/workflows/custom/templates";
import { definitionKey, exitsOf, type Definition } from "../../../../convex/lib/workflows/custom/types";
import { copySteps, foldCount, foldedAway, GAP, linesOf, NODE, openEnds, outlineOf, pasteSteps, placesFor, tidy, TRIGGER } from "./canvas";
import { arrived, begin, BATCH, bothOf, change, failed, keep, landed, phaseOf, recover, redo, resolve, take, undo, type DraftState } from "./draft";

const draft = (definition: Definition, name = "Follow-up"): Draft => ({ name, definition });
const start = () => begin({ version: 3, draft: draft(COMMERCIAL_FOLLOW_UP) });
const ok = (state: DraftState, edits: Edit[], at = 0): DraftState => {
  const made = change(state, edits, [], at);
  if (!made.ok) throw new Error(made.problem);
  return made.state;
};
const wait = COMMERCIAL_FOLLOW_UP.steps.find((step) => step.kind === "wait")!;
const hours = (amount: number): Edit => ({ op: "edit_step", stepId: wait.id, wait: { amount, unit: "hours" } });
const waitOf = (state: DraftState) => state.now.definition.steps.find((step) => step.id === wait.id);
const from = (over: Partial<{ version: number; draft: Draft; via: "person" | "ai"; by: string; mine: boolean }>) => ({ version: 4, draft: draft(COMMERCIAL_FOLLOW_UP), via: "person" as const, by: "Dana", mine: false, ...over });

describe("a draft on screen", () => {
  it("sends what changed, naming the version it was made on, and keeps what was typed meanwhile", () => {
    let state = ok(start(), [hours(48)]);
    expect(phaseOf(state)).toBe("unsaved");
    const sent = take(state)!;
    expect([sent.version, sent.edits]).toEqual([3, [hours(48)]]);
    state = ok(sent.state, [{ op: "rename", name: "Commercial" }], 5000);
    expect(take(state)).toBeNull();
    state = landed(state, 4);
    expect([phaseOf(state), state.saved.version, state.saved.draft.name, state.now.name]).toEqual(["unsaved", 4, "Follow-up", "Commercial"]);
    const next = take(state)!;
    expect([next.version, next.edits]).toEqual([4, [{ op: "rename", name: "Commercial" }]]);
    expect(phaseOf(landed(next.state, 5))).toBe("saved");
  });

  it("treats typing in one field as one change to send and one undo", () => {
    let state = start();
    for (const [at, name] of ["C", "Co", "Com"].entries()) state = ok(state, [{ op: "rename", name }], at * 200);
    expect(state.pending).toEqual([{ op: "rename", name: "Com" }]);
    expect(undo(state).now.name).toBe("Follow-up");
    // A change already on its way is not rewritten.
    const sent = take(state)!.state;
    expect(ok(sent, [{ op: "rename", name: "Comm" }], 700).pending).toHaveLength(2);
  });

  it("undoes and redoes, and a new change ends the redo", () => {
    let state = ok(ok(start(), [hours(48)]), [hours(72)], 5000);
    state = undo(undo(state));
    expect(definitionKey(state.now.definition)).toBe(definitionKey(COMMERCIAL_FOLLOW_UP));
    state = redo(state);
    expect(waitOf(state)).toMatchObject({ wait: { amount: 48 } });
    // What goes to the server ends at what is on screen.
    const after = landed(take(state)!.state, 4);
    expect(definitionKey(after.saved.draft.definition)).toBe(definitionKey(state.now.definition));
    expect(redo(ok(state, [hours(5)], 9000)).now).toEqual(ok(state, [hours(5)], 9000).now);
    expect(undo(start())).toEqual(start());
  });

  it("refuses what the server would, and changes nothing", () => {
    const state = start();
    expect(change(state, [{ op: "edit_step", stepId: wait.id, control: "approval" }], [], 0)).toMatchObject({ ok: false });
    const locked = change(state, [hours(1)], [wait.id], 0);
    expect(locked).toMatchObject({ ok: false, problem: expect.stringContaining("locked") });
  });

  it("shows AI's change at once when nothing here is unsaved, and undoes it", () => {
    const after = ok(start(), [hours(48)]).now;
    const state = arrived(start(), from({ draft: after, via: "ai", mine: true }));
    expect(state).toMatchObject({ saved: { version: 4 }, outside: { via: "ai" }, pending: [] });
    const back = undo(state);
    expect(back.pending).toEqual([{ op: "replace", definition: COMMERCIAL_FOLLOW_UP }]);
    expect(back.outside).toBeNull();
  });

  it("asks before either version is lost, and can keep both when they don't touch", () => {
    const mine = ok(start(), [hours(48)]);
    const theirs = draft(COMMERCIAL_FOLLOW_UP, "Dana's name");
    const state = arrived(mine, from({ draft: theirs }));
    expect(phaseOf(state)).toBe("conflict");
    expect([take(state), change(state, [hours(9)], [], 0).ok, undo(state) === state]).toEqual([null, false, true]);
    expect(resolve(state, "theirs")).toMatchObject({ now: { name: "Dana's name" }, pending: [], saved: { version: 4 } });
    const both = resolve(state, "both");
    expect([both.now.name, waitOf(both)]).toEqual(["Dana's name", expect.objectContaining({ wait: { amount: 48, unit: "hours" } })]);
    expect(resolve(state, "mine").pending).toEqual([{ op: "rename", name: "Follow-up" }, { op: "replace", definition: mine.now.definition }]);
    // A change to a step they removed can't be kept with theirs.
    const gone = { ...COMMERCIAL_FOLLOW_UP, start: null, steps: [] };
    expect(bothOf(arrived(mine, from({ draft: draft(gone) })))).toBeNull();
  });

  it("knows its own save when the page's record arrives first", () => {
    const sent = take(ok(start(), [hours(48)]))!.state;
    const latest = from({ draft: sent.now, mine: true });
    expect(arrived(sent, latest)).toBe(sent);
    expect(arrived(landed(sent, 4), latest).conflict).toBeNull();
    // The answer was lost, but the change went: it isn't a conflict with itself.
    expect(phaseOf(arrived(failed(sent, "Offline"), latest))).toBe("saved");
  });

  it("puts back what a closed tab hadn't saved, and asks when the draft has moved on", () => {
    const state = ok(start(), [hours(48)]);
    const kept = keep(state, 1)!;
    const same = from({ version: 3 });
    expect(waitOf(recover(same, kept))).toMatchObject({ wait: { amount: 48 } });
    expect(phaseOf(recover(same, kept))).toBe("unsaved");
    expect(phaseOf(recover(from({ draft: draft(COMMERCIAL_FOLLOW_UP, "Other") }), kept))).toBe("conflict");
    expect(recover(same, { version: 3, edits: [{ op: "remove_step", stepId: "never" }], at: 1 }).pending).toEqual([]);
    expect(keep(start(), 1)).toBeNull();
  });

  it("never sends more at once than the server takes", () => {
    let state = start();
    for (let i = 0; i <= BATCH; i += 1) state = ok(state, [hours(i + 30)], i * 5000);
    expect(state.pending.length).toBeGreaterThan(BATCH);
    expect(take(state)!.edits).toEqual([{ op: "replace", definition: state.now.definition }]);
  });
});

describe("drawing a workflow", () => {
  const all = [COMMERCIAL_FOLLOW_UP, RECRUITER_REMINDER, CALLOUT_COVER, ...TEMPLATES.flatMap((row) => (row.status === "ready" ? [row.definition] : []))];

  it("gives every step a place of its own", () => {
    for (const def of all) {
      const at = tidy(def);
      expect(Object.keys(at).sort()).toEqual([TRIGGER, ...def.steps.map((step) => step.id)].sort());
      const boxes = Object.values(at);
      for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) expect(Math.abs(a.x - b.x) >= NODE.width || Math.abs(a.y - b.y) >= NODE.height).toBe(true);
    }
  });

  it("keeps steps where they were put, and makes room for a new one between two", () => {
    const def = COMMERCIAL_FOLLOW_UP;
    const at = { ...tidy(def), [TRIGGER]: { x: 500, y: -40 } };
    expect(placesFor(def, { positions: at, collapsed: [] })).toEqual(at);
    const made = ok(begin({ version: 1, draft: draft(def) }), [{ op: "add_step", step: { id: "extra", kind: "wait", wait: { amount: 1, unit: "days" }, next: null }, after: null }]).now.definition;
    const next = placesFor(made, { positions: at, collapsed: [] });
    expect(next.extra).toEqual({ x: 500, y: -40 + GAP });
    const old = next[def.start!];
    expect(Math.abs(old.y - next.extra.y) >= NODE.height || Math.abs(old.x - next.extra.x) >= NODE.width).toBe(true);
  });

  it("moving a step changes nothing that runs, and reconnecting does", () => {
    const key = definitionKey(COMMERCIAL_FOLLOW_UP);
    placesFor(COMMERCIAL_FOLLOW_UP, { positions: { [wait.id]: { x: 1, y: 2 } }, collapsed: [wait.id] });
    expect(definitionKey(COMMERCIAL_FOLLOW_UP)).toBe(key);
    expect(definitionKey(ok(start(), [{ op: "connect", from: wait.id, exit: "next", to: null }]).now.definition)).not.toBe(key);
  });

  it("folds a branch away and says how much it hides, without hiding what other paths reach", () => {
    const def = CALLOUT_COVER;
    const branch = def.steps.find((step) => exitsOf(step).length > 1)!;
    const hidden = foldedAway(def, [branch.id]);
    expect(hidden.size).toBe(foldCount(def, branch.id));
    expect(hidden.size).toBeGreaterThan(0);
    expect(hidden.has(branch.id)).toBe(false);
    expect(Object.keys(tidy(def, [branch.id]))).not.toContain([...hidden][0]);
    expect(foldedAway(def, [])).toEqual(new Set());
  });

  it("lists every step once in the outline, says where paths join, and offers a place to add on every open end", () => {
    for (const def of all) {
      const rows = outlineOf(def);
      expect(rows.flatMap((row) => (row.kind === "step" ? [row.id] : [])).sort()).toEqual(def.steps.map((step) => step.id).sort());
      expect(rows.filter((row) => row.kind === "open")).toHaveLength(openEnds(def).length);
      const joins = linesOf(def).length - (def.steps.length - rows.filter((row) => row.kind === "loose").length);
      expect(rows.filter((row) => row.kind === "goes_to")).toHaveLength(joins);
    }
    expect(outlineOf(startFrom("quote_sent"))).toEqual([{ kind: "open", from: TRIGGER, exit: "start", depth: 0 }]);
  });

  it("copies steps with the joins between them, under new ids, and says which don't fit", () => {
    const clip = copySteps(COMMERCIAL_FOLLOW_UP, COMMERCIAL_FOLLOW_UP.steps.slice(0, 2).map((step) => step.id));
    const pasted = pasteSteps(draft(COMMERCIAL_FOLLOW_UP), clip);
    expect(pasted.left).toEqual([]);
    const after = ok(start(), pasted.edits).now.definition;
    expect(after.steps).toHaveLength(COMMERCIAL_FOLLOW_UP.steps.length + 2);
    expect(new Set(after.steps.map((step) => step.id)).size).toBe(after.steps.length);
    expect(after.start).toBe(COMMERCIAL_FOLLOW_UP.start);
    // The copy is loose: the original path is as it was, and the checks say the copy leads nowhere yet.
    for (const step of COMMERCIAL_FOLLOW_UP.steps) expect(after.steps).toContainEqual(step);
    expect(checkDefinition(after).filter((row) => row.level === "error" && pasted.ids.includes(row.stepId ?? "")).length).toBeGreaterThan(0);
    const wrong = pasteSteps(draft(RECRUITER_REMINDER), { steps: COMMERCIAL_FOLLOW_UP.steps.filter((step) => step.kind === "action" && step.action.startsWith("sales.")) });
    expect(wrong.edits).toEqual([]);
    expect(wrong.left.length).toBeGreaterThan(0);
  });
});
