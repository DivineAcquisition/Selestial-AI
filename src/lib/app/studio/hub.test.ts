/** The Workflows page's own logic (docs/workflows/14-workspace-build.md, "The page"): one list, filters that keep their place, and controls that say what happens first. */
import { describe, expect, it } from "vitest";

import { startOfLocalDay } from "../../../../convex/lib/time";
import { localParts } from "../../../../convex/lib/availability";
import { applyEdits, EMPTY } from "../../../../convex/lib/workflows/custom/edit";
import { CALLOUT_COVER, COMMERCIAL_FOLLOW_UP, RECRUITER_REMINDER } from "../../../../convex/lib/workflows/custom/fixtures";
import { testWorkflow } from "../../../../convex/lib/workflows/custom/simulate";
import { addEdit, changedSteps, connectEdit, linesOf, openEnds, TRIGGER } from "./canvas";
import { builtInRow, choicesIn, customRow, dayBounds, filterRows, viewOf, withQuery, type Overview, type StudioList } from "./hub";
import { paletteFor, searchPalette, standsStill } from "./palette";
import { pathOf, sinceStart } from "./playback";
import { controlWords, mayControl, stateLook } from "./status";

const NONE = { active: 0, held: 0, needsPerson: 0, more: false };
const ALL = { q: "", agent: "", status: "", trigger: "" };
const mine = (over: Partial<StudioList["workflows"][number]> = {}) =>
  customRow({ id: "w1", name: "Remind applicants", state: "live", trigger: { key: "application_link_sent", label: "An application link was sent", record: "Application" }, agents: [{ key: "recruiter", name: "Recruiter" }], steps: 3, revision: 1, unpublished: false, runs: NONE, lastRunAt: null, updatedAt: 10, updatedVia: "person", ...over } as StudioList["workflows"][number], "/app/workflows/w1");
const built = (over: object = {}) => builtInRow({ name: "sales.quote_follow_up", title: "Quote follow-up", href: "/app/agents/sales/playbook#workflow", agent: "Sales", reaches: "Customers, by text", liveRevision: 2, paused: false, draftVersion: null, inFlight: { count: 2 }, running: [{ withPerson: true }, { withPerson: false }], ...over } as unknown as Overview["workflows"][number]);

describe("the list", () => {
  it("shows what the company made and what Selestial built as one list", () => {
    expect([mine().status.label, built().status.label, built({ paused: true }).state, built({ liveRevision: 0 }).status.label, built({ liveRevision: 0, draftVersion: 1 }).status.label]).toEqual(["Live", "Live", "paused", "Follows the Playbook", "Draft"]);
    expect(built()).toMatchObject({ id: null, inside: 2, needsPerson: 1, agents: [{ key: "sales" }] });
  });

  it("tells a live workflow with unpublished changes from a draft that was never published", () => {
    const rows = [mine({ unpublished: true }), mine({ id: "w2", state: "draft", unpublished: false } as never), mine({ id: "w3" } as never)];
    expect(rows.map((row) => [row.status.label, row.status.more])).toEqual([["Live", "Unpublished changes"], ["Draft", null], ["Live", null]]);
    expect(filterRows(rows, { ...ALL, status: "changed" }).map((row) => row.key)).toEqual(["w1"]);
    expect(filterRows(rows, { ...ALL, status: "draft" }).map((row) => row.key)).toEqual(["w2"]);
  });

  it("finds by any words, agent and trigger, and only offers choices that are there", () => {
    const rows = [mine(), built()];
    expect(filterRows(rows, { ...ALL, q: "recruiter LINK" }).map((row) => row.name)).toEqual(["Remind applicants"]);
    expect(filterRows(rows, { ...ALL, agent: "sales" }).map((row) => row.name)).toEqual(["Quote follow-up"]);
    expect(filterRows(rows, { ...ALL, trigger: "application_link_sent" })).toHaveLength(1);
    expect(choicesIn(rows).agents).toEqual([{ value: "recruiter", label: "Recruiter" }, { value: "sales", label: "Sales" }]);
  });

  it("says whether it last ran or was last edited", () => {
    expect([mine({ lastRunAt: 20 }).last, mine({ lastRunAt: 5 }).last, built().last]).toEqual([{ at: 20, what: "ran" }, { at: 10, what: "edited" }, null]);
  });

  it("keeps the page's place in the address, and ignores a view that doesn't exist", () => {
    expect(withQuery("?q=a&view=runs", { q: null, run: "r1" })).toBe("?view=runs&run=r1");
    expect(withQuery("?q=a", { q: "" })).toBe("");
    expect([viewOf("runs"), viewOf("nope"), viewOf(null)]).toEqual(["runs", "mine", "mine"]);
  });

  it("takes a date as the company's own day, 23 and 25 hours long when the clocks change", () => {
    const start = (zone: string) => (date: string) => {
      const noon = Date.parse(`${date}T12:00:00Z`);
      return Number.isNaN(noon) ? null : startOfLocalDay(noon, zone);
    };
    const hours = (date: string) => {
      const day = dayBounds(date, start("America/Chicago"))!;
      expect([localParts(day.from, "America/Chicago").day, localParts(day.until, "America/Chicago").day]).toEqual([date, date]);
      return (day.until + 1 - day.from) / 3_600_000;
    };
    expect([hours("2027-03-14"), hours("2027-06-01"), hours("2027-11-07")]).toEqual([23, 24, 25]);
    expect(dayBounds("someday", start("America/Chicago"))).toBeNull();
  });
});

describe("controls", () => {
  it("offers only what can be done from where it is", () => {
    const from = (state: Parameters<typeof mayControl>[0]) => (["pause", "hold", "stop", "resume", "delete"] as const).filter((kind) => mayControl(state, kind));
    expect([from("draft"), from("live"), from("paused"), from("held"), from("stopped"), from("deleted")]).toEqual([["delete"], ["pause", "hold", "stop", "delete"], ["hold", "stop", "resume", "delete"], ["stop", "resume", "delete"], ["resume", "delete"], []]);
  });

  it("never lets pause read as if active records stop, and counts who each one touches", () => {
    const runs = { active: 2, held: 0, needsPerson: 1, more: false };
    const words = (kind: Parameters<typeof controlWords>[0]) => controlWords(kind, "Reminders", runs, "live");
    expect(words("pause").action).toBe("Use Playbook for new work");
    expect(words("pause").body).toContain("3 records are inside now. They will finish");
    expect(words("hold").body).toContain("Nothing more goes out");
    expect(words("stop").body).toContain("They will end where they are and won't start again");
    expect(stateLook("held", true)).toEqual({ label: "On hold", tone: "warning", more: "Unpublished changes" });
  });
});

describe("building", () => {
  it("puts a step first, on a way out, or loose, and joins from the start as well as from a step", () => {
    const step = { id: "w", kind: "wait" as const, wait: { amount: 1, unit: "days" as const }, next: null };
    expect(addEdit(step, { from: TRIGGER, exit: "start" })).toEqual({ op: "add_step", step, after: null });
    expect(addEdit(step, null)).toEqual({ op: "add_step", step });
    const base = { name: "", definition: { ...EMPTY, trigger: { key: "application_link_sent" } } };
    expect(openEnds(base.definition).map((end) => end.from)).toEqual([TRIGGER]);
    const one = applyEdits(base, [addEdit(step, { from: TRIGGER, exit: "start" })]);
    expect(one.ok && linesOf(one.draft.definition)).toMatchObject([{ from: TRIGGER, to: "w" }]);
    const off = one.ok && applyEdits(one.draft, [connectEdit(TRIGGER, "start", null)]);
    expect(off && off.ok && off.draft.definition.start).toBeNull();
    const back = off && off.ok && applyEdits(off.draft, [connectEdit(TRIGGER, "start", "w")]);
    expect(back && back.ok && back.draft.definition.start).toBe("w");
  });

  it("offers what fits, and says why the rest can't be used", () => {
    const items = paletteFor(RECRUITER_REMINDER, []);
    const find = (key: string) => items.find((item) => item.key === key)!;
    expect(find("recruiter.email_application_reminder").blocked).toBeNull();
    expect(find("sales.send_proposal_follow_up").blocked).toContain("this workflow works on applications");
    expect(items.filter((item) => item.group === "Not available").every((item) => item.blocked)).toBe(true);
    const found = searchPalette(items, "follow up");
    expect(found.length).toBeGreaterThan(0);
    expect(found.findIndex((item) => item.blocked)).toBeGreaterThanOrEqual(found.filter((item) => !item.blocked).length ? found.filter((item) => !item.blocked).length : 0);
    expect(paletteFor(EMPTY, []).find((item) => item.key === "sales.send_proposal_follow_up")!.blocked).toBe("Choose what starts the workflow first.");
  });

  it("says when a step would stand still today", () => {
    const step = RECRUITER_REMINDER.steps.find((one) => one.id === "remind")!;
    expect(standsStill(step, [{ key: "recruiter.email_application_reminder", state: "connect", why: "Connect a mailbox", href: "/app/settings/email" } as never])).toEqual({ words: "Connect a mailbox", href: "/app/settings/email" });
    expect(standsStill(step, [{ key: "recruiter.email_application_reminder", state: "ready", why: null, href: null } as never])).toBeNull();
  });

  it("points out only the steps that do something else", () => {
    const made = applyEdits({ name: "", definition: COMMERCIAL_FOLLOW_UP }, [{ op: "edit_step", stepId: "wait2", wait: { amount: 4, unit: "business_days" } }]);
    expect(made.ok && changedSteps(COMMERCIAL_FOLLOW_UP, made.draft.definition)).toEqual(["wait2"]);
  });
});

describe("watching a test", () => {
  it("lights the way each made-up record took, and only that way", () => {
    for (const def of [RECRUITER_REMINDER, COMMERCIAL_FOLLOW_UP, CALLOUT_COVER])
      for (const row of testWorkflow(def, "Test", { company: "Alpha" }).cases) {
        const lines = new Set(linesOf(def).map((line) => line.id));
        const path = pathOf(def, row.trail);
        expect([...path.lines].filter((line) => !lines.has(line)), row.id).toEqual([]);
        // Everywhere it has been joins up with the start.
        for (const id of path.been) expect(id === def.start || linesOf(def).some((line) => line.to === id && path.lines.has(line.id)), `${row.id}: ${id}`).toBe(true);
      }
  });

  it("goes one moment at a time", () => {
    const trail = [{ stepId: "wait" }, { stepId: "ready", exit: "yes" }, { stepId: "remind" }];
    expect(pathOf(RECRUITER_REMINDER, trail, 0)).toEqual({ been: new Set(), lines: new Set(), here: null });
    expect(pathOf(RECRUITER_REMINDER, trail, 1).here).toBe("wait");
    expect([...pathOf(RECRUITER_REMINDER, trail).lines]).toEqual(["trigger|start", "wait|next", "ready|yes"]);
    expect([sinceStart(0, 0), sinceStart(90 * 60_000, 0), sinceStart(27 * 3_600_000, 0)]).toEqual(["At the start", "1 hour, 30 minutes in", "1 day, 3 hours in"]);
  });
});
