/**
 * The answers Objectives' screens read, built through the real backend (convex-test): a Recruiter-only company asks
 * for two weekday cleaners ready within 21 days, reviews the draft plan, starts it, and a new hire is counted from
 * the records. The test checks what the screens' queries return; with OBJECTIVES_SCREENS_OUT set it also writes
 * those answers to that file, which the browser checks (tests/objectives/run.mjs) render.
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./_generated/api";
import { application, detail, evaluate, propose, readyCleaner, recruiterOnly, start } from "../tests/objectivesHarness";
import { recruiterTestEnv, setup } from "../tests/recruiterHarness";

// Monday March 1, 2027, 10:00 in Chicago: the Recruiter harness's "now".
const NOW = Date.UTC(2027, 2, 1, 16, 0);

let restore: () => void = () => {};
beforeEach(() => {
  restore = recruiterTestEnv();
});
afterEach(() => restore());

describe("Objectives' screens", () => {
  it("read a real draft, a started objective and its evidence, and claim nothing else", async () => {
    const s = await setup();
    await recruiterOnly(s);
    await readyCleaner(s, "Rosa Alvarez");
    await application(s, "invited");
    await application(s, "application_submitted");
    const hired = await application(s, "interview");
    const { objectiveId } = await propose(s);
    const args = { companyId: s.companyId, objectiveId };

    const draftToday = await s.as.query(api.objectives.today, { companyId: s.companyId });
    const plan = (await s.as.query(api.objectives.plan, args))!;
    expect(plan.row.lifecycle).toBe("draft");
    expect(plan.canStart).toBe(true);

    await start(s, objectiveId);
    await evaluate(s, objectiveId);
    vi.setSystemTime(NOW + 60 * 60 * 1000);
    await readyCleaner(s, "Maria Lopez", hired);
    await evaluate(s, objectiveId);
    vi.setSystemTime(NOW + 2 * 60 * 60 * 1000);

    const shown = (await detail(s, objectiveId))!;
    expect(shown.row).toMatchObject({ lifecycle: "active", gained: 1, needed: 2 });
    // The funnel's last stage is the same count as the headline: the cleaner ready at the start is in neither.
    expect(shown.progress?.funnel.at(-1)).toEqual({ label: "Newly ready", value: 1 });
    // A run finished nothing yet, so checking is in progress; onboarding isn't done while the goal isn't reached.
    const steps = Object.fromEntries(shown.plan!.steps.map((step) => [step.key, step.state]));
    expect(steps).toMatchObject({ check: "running", onboard: "pending" });
    expect(shown.row.nextStep).toBe("Follow up with 1 applicant who hasn't finished the form.");
    const activity = await s.as.query(api.objectives.activity, { ...args, paginationOpts: { numItems: 15, cursor: null } });
    expect(activity.page.map((row) => row.type)).toContain("counted");
    const evidence = await s.as.query(api.objectives.evidence, args);
    expect(evidence.filter((row) => row.counted)).toHaveLength(1);
    const pause = await s.as.query(api.objectives.controlEffects, { ...args, action: "pause" });
    expect(pause.length).toBeGreaterThan(0);
    const today = await s.as.query(api.objectives.today, { companyId: s.companyId });
    expect(today.rows.map((row) => row.id)).toEqual([objectiveId]);
    const open = await s.as.query(api.objectives.list, { companyId: s.companyId, shelf: "open" });
    expect(open.map((row) => row.id)).toEqual([objectiveId]);

    const out = process.env.OBJECTIVES_SCREENS_OUT;
    if (out) {
      const answers = {
        now: Date.now(),
        objectiveId,
        draft: { "objectives:today": draftToday, "objectives:plan": plan },
        started: {
          "objectives:today": today,
          "objectives:list": open,
          "objectives:detail": shown,
          "objectives:activity": activity.page,
          "objectives:evidence": evidence,
          "objectives:controlEffects": pause,
        },
      };
      writeFileSync(out, `${JSON.stringify(answers, null, 2)}\n`);
    }
  });
});
