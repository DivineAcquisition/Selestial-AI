/** What AI fills in becomes the same operations a person's clicks make, and nothing Selestial doesn't have gets through. */
import { describe, expect, it } from "vitest";

import { check, jsonSchema } from "../../chat/fields";
import { askedFrom, centsOf, editsFrom, WORKFLOW_FORM, type Asked } from "./asked";
import { checkDefinition, publishable } from "./check";
import { applyEdits, EMPTY } from "./edit";
import { testWorkflow } from "./simulate";
import { TEMPLATES } from "./templates";
import { stepById, type Definition } from "./types";

const FORM = { type: "object" as const, properties: WORKFLOW_FORM };
/** Exactly the road a model's input takes: the form's own check, then operations, then the draft. */
function build(input: unknown, from: Definition = EMPTY, locked: string[] = []) {
  const asked = check(FORM, input) as Asked;
  const made = editsFrom(asked, from);
  if (!made.ok) return made;
  const out = applyEdits({ name: "Test", definition: from }, made.edits, locked);
  return out.ok ? { ok: true as const, definition: out.draft.definition, changed: out.changed } : { ok: false as const, words: out.problem };
}
const built = (input: unknown, from?: Definition) => {
  const out = build(input, from);
  if (!out.ok) throw new Error(out.words);
  return out.definition;
};

/** The owner's commercial request, as a model writes it down. */
const COMMERCIAL = {
  name: "Commercial follow-up",
  trigger: "proposal_sent",
  only: { match: "all", conditions: [{ fact: "work_kind", is: "is", value: "commercial" }] },
  steps: [
    { id: "wait_1", kind: "wait", amount: 24, unit: "hours" },
    { id: "email_1", kind: "action", action: "sales.send_proposal_follow_up", askAboveDollars: 2000 },
    { id: "wait_2", kind: "wait", amount: 3, unit: "business_days" },
    { id: "email_2", kind: "action", action: "sales.send_proposal_follow_up", askAboveDollars: 2000, to: { next: "person" } },
  ],
  settings: { from: "09:00", until: "17:00", days: ["mon", "tue", "wed", "thu", "fri"], maxMessages: 2, endAfterDays: 30, stopWhen: ["replied"] },
};

describe("what AI writes", () => {
  it("turns a plain list of steps into a workflow that passes every check and its whole test", () => {
    const def = built(COMMERCIAL);
    expect(checkDefinition(def, "Commercial follow-up").filter((row) => row.level === "error")).toEqual([]);
    expect(testWorkflow(def, "Commercial follow-up").passed).toBe(true);
    // Steps left alone lead to the next one; “person” makes one ending for a person.
    expect(def.steps.map((step) => ("next" in step ? step.next : step.kind))).toEqual(["email_1", "wait_2", "email_2", "person", "end"]);
    expect(def.settings).toMatchObject({ window: { fromMinute: 540, untilMinute: 1020, days: [1, 2, 3, 4, 5] }, maxMessages: 2 });
    expect(stepById(def, "email_1")).toMatchObject({ approvalOver: { amountCents: 2_000_00, currency: "USD" }, onFailure: "person", control: "automatic" });
  });

  it("reads back in the form it is written in, for every ready template", () => {
    for (const template of TEMPLATES) {
      if (template.status !== "ready") continue;
      const again = built(askedFrom(template.definition));
      const plain = (def: Definition) => def.steps.map((step) => ({ ...step, ...(step.kind === "choose" ? { options: step.options.map(({ label, when, next }) => ({ label, when, next })) } : {}) }));
      expect(plain(again), template.key).toEqual(plain(template.definition));
      expect([again.trigger, again.start, again.settings], template.key).toEqual([template.definition.trigger, template.definition.start, template.definition.settings]);
    }
  });

  it("keeps an older step that asks an agent going on straight away when AI rewrites the whole workflow, and makes a new one wait", () => {
    const template = TEMPLATES.find((row) => row.status === "ready" && row.definition.steps.some((step) => step.kind === "action" && step.action === "team.ask_agent"))!;
    if (template.status !== "ready") throw new Error("no template");
    // As published before the step had the choice.
    const older: Definition = { ...template.definition, steps: template.definition.steps.map((step) => (step.kind === "action" && step.action === "team.ask_agent" ? { ...step, inputs: { agent: step.inputs!.agent, note: step.inputs!.note } } : step)) };
    const asks = (def: Definition) => def.steps.flatMap((step) => (step.kind === "action" && step.action === "team.ask_agent" ? [step.inputs?.then] : []));
    expect(asks(older)).toEqual([undefined]);
    expect(asks(built(askedFrom(older)))).toEqual(["go_on"]);
    const form = askedFrom(older);
    const fresh = { ...form, steps: form.steps!.map((step) => ({ ...step, ...(step.settings ? { settings: step.settings.filter((row) => row.key !== "then") } : {}) })) };
    expect(asks(built(fresh))).toEqual(["wait"]);
  });

  it("changes only what was named", () => {
    const def = built(COMMERCIAL);
    const next = built({ changes: [{ do: "edit", step: { id: "wait_2", amount: 5 } }] }, def);
    expect(next).toEqual({ ...def, steps: def.steps.map((step) => (step.id === "wait_2" ? { ...step, wait: { amount: 5, unit: "business_days" } } : step)) });
    const settings = built({ settings: { until: "16:00" } }, def);
    expect(settings.settings).toEqual({ ...def.settings, window: { ...def.settings.window!, untilMinute: 960 } });
  });

  it("adds, connects, moves and removes steps", () => {
    let def = built(COMMERCIAL);
    def = built({ changes: [{ do: "add", after: "wait_1", step: { id: "seen", kind: "check", when: { match: "all", conditions: [{ fact: "viewed", is: "is", value: "yes" }] }, to: { no: "email_1", unknown: "email_1" } } }] }, def);
    expect(stepById(def, "wait_1")).toMatchObject({ next: "seen" });
    expect(stepById(def, "seen")).toMatchObject({ yes: "email_1", no: "email_1", unknown: "email_1" });
    def = built({ changes: [{ do: "connect", stepId: "seen", exit: "yes", to: "done" }] }, def);
    expect(stepById(def, "done")).toMatchObject({ kind: "end", outcome: "done" });
    expect(stepById(def, "seen")).toMatchObject({ yes: "done" });
    def = built({ changes: [{ do: "remove", stepId: "wait_2" }] }, def);
    expect(stepById(def, "email_1")).toMatchObject({ next: "email_2" });
    def = built({ changes: [{ do: "add", after: "start", step: { id: "note", kind: "action", action: "team.open_task", settings: [{ key: "title", value: "Read the proposal" }, { key: "note", value: "Before we write." }] } }] }, def);
    expect(def.start).toBe("note");
    expect(stepById(def, "note")).toMatchObject({ next: "wait_1", inputs: { title: "Read the proposal", due_hours: 24 } });
  });

  it("reads money as dollars and keeps whole cents", () => {
    expect([centsOf("1999.99"), centsOf("$2,000"), centsOf("2000.01"), centsOf("2000.5")]).toEqual([1_999_99, 2_000_00, 2_000_01, 2_000_50]);
    expect([centsOf("2000.005"), centsOf("two thousand"), centsOf("-5"), centsOf("1,99")]).toEqual([null, null, null, null]);
    const def = built({ changes: [{ do: "edit", step: { id: "email_1", askAboveDollars: 1999.99 } }] }, built(COMMERCIAL));
    expect(stepById(def, "email_1")).toMatchObject({ approvalOver: { amountCents: 1_999_99 } });
    expect(build({ changes: [{ do: "edit", step: { id: "email_1", askAboveDollars: 10.005 } }] }, built(COMMERCIAL))).toMatchObject({ ok: false, words: expect.stringContaining("two decimal places") });
  });

  it("refuses what Selestial doesn't have, by name, and what only a person decides", () => {
    const one = (step: unknown, trigger = "proposal_sent") => build({ trigger, steps: [step] });
    expect(one({ id: "a", kind: "action", action: "sales.delete_customer" })).toMatchObject({ ok: false, words: expect.stringContaining("sales.delete_customer") });
    expect(one({ id: "a", kind: "action", action: "sales.change_price" })).toMatchObject({ ok: false, words: expect.stringContaining("Change a price") });
    expect(one({ id: "a", kind: "action", action: "finance.charge_or_refund" })).toMatchObject({ ok: false });
    expect(one({ id: "a", kind: "action", action: "recruiter.decide" }, "application_link_sent")).toMatchObject({ ok: false });
    expect(one({ id: "a", kind: "action", action: "sales.send_proposal_follow_up", settings: [{ key: "to", value: "someone@else.example" }] })).toMatchObject({ ok: false, words: expect.stringContaining("isn't a setting") });
    expect(one({ id: "a", kind: "action", action: "dispatch.find_cover" })).toMatchObject({ ok: false });
    expect(one({ id: "a", kind: "check", when: { match: "all", conditions: [{ fact: "credit_card", is: "is", value: "yes" }] } })).toMatchObject({ ok: false, words: expect.stringContaining("credit_card") });
    // A property the form doesn't have never reaches the operations at all.
    expect(() => one({ id: "a", kind: "wait", amount: 1, unit: "days", run: "fetch('https://evil.example')" })).toThrow(/not expected/);
    expect(() => build({ trigger: "every_second", steps: [{ id: "a", kind: "end" }] })).toThrow(/must be one of/);
  });

  it("says what is missing instead of guessing it", () => {
    expect(build({ steps: [{ id: "a", kind: "wait", amount: 1, unit: "days" }] })).toMatchObject({ ok: false, words: expect.stringContaining("what starts it") });
    expect(build({ trigger: "quote_sent", steps: [{ id: "a", kind: "wait" }] })).toMatchObject({ ok: false, words: expect.stringContaining("how long") });
    expect(build({ trigger: "quote_sent", steps: [{ id: "a", kind: "end" }], changes: [{ do: "remove", stepId: "a" }] })).toMatchObject({ ok: false, words: expect.stringContaining("not both") });
    // A branch nobody led anywhere stays an unfinished draft, and can't be published.
    const def = built({ trigger: "quote_sent", steps: [{ id: "a", kind: "check", when: { match: "all", conditions: [{ fact: "replied", is: "is", value: "yes" }] }, to: { yes: "done" } }] });
    expect(publishable(checkDefinition(def))).toBe(false);
  });

  it("can't touch a locked step, however it asks", () => {
    const def = built(COMMERCIAL);
    for (const changes of [[{ do: "edit", step: { id: "email_1", askAboveDollars: 50_000 } }], [{ do: "remove", stepId: "email_1" }], [{ do: "remove", stepId: "email_1" }, { do: "add", after: "wait_1", step: { id: "email_1", kind: "action", action: "sales.send_proposal_follow_up" } }]]) {
      expect(build({ changes }, def, ["email_1"])).toMatchObject({ ok: false, words: expect.stringContaining("locked") });
    }
    expect(build({ trigger: "proposal_sent", steps: [{ id: "a", kind: "end" }] }, def, ["email_1"])).toMatchObject({ ok: false, words: expect.stringContaining("locked") });
  });

  it("keeps the form small enough to send with every message", () => {
    expect(JSON.stringify(jsonSchema(FORM)).length).toBeLessThan(14_000);
  });
});
