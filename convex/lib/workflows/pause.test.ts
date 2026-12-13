/**
 * Pausing a published workflow (docs/workflows/08-running-work.md): new work follows the agent's Playbook as if
 * nothing were published, and work already started keeps the revision it was pinned to. The same for all three.
 */
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../_generated/dataModel";
import { coverRuleOf, ruleForRequest } from "../dispatch/coverRule";
import { reminderPinFor, remindersFor } from "../recruiter/reminderRule";
import { quoteRuleUsed } from "../sales/agentFollowUps";
import { quoteRuleFor } from "../sales/quoteRule";

const ON = { enabled: true, changedAt: 0, changedBy: "staff" as Id<"staff"> };
const by = "member" as Id<"members">;

const company = (paused: Doc<"companies">["pausedWorkflows"]) =>
  ({
    name: "Alpha Cleaning",
    workflows: ON,
    pausedWorkflows: paused,
    coverRule: { revision: 2, maxAttempts: 3 },
    quoteRule: { revision: 4, kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }] },
    applicationReminderRule: { revision: 1, hours: [24] },
  }) as unknown as Doc<"companies">;

describe("a paused workflow", () => {
  it("hands new work back to the Playbook, and keeps work already started on its revision", () => {
    const running = company(undefined);
    expect(coverRuleOf(running)).toMatchObject({ revision: 2 });
    expect(quoteRuleFor(running, "residential")).toMatchObject({ revision: 4 });
    expect(reminderPinFor(running)).toMatchObject({ revision: 1, hours: [24] });

    const paused = company([
      { key: "dispatch.callout_cover", revision: 2, at: 1, by },
      { key: "sales.quote_follow_up", revision: 4, at: 1, by },
      { key: "recruiter.application_reminders", revision: 1, at: 1, by },
    ]);
    // New work: no rule, so each agent does what its Playbook says.
    expect(coverRuleOf(paused)).toBeNull();
    expect(quoteRuleFor(paused, "residential")).toBeNull();
    expect(reminderPinFor(paused)).toBeUndefined();
    expect(remindersFor(paused, { invitedAt: undefined, reminderRule: undefined }).revision).toBeNull();
    // Work already started: its pinned revision still applies.
    expect(ruleForRequest(paused, { rule: { revision: 2, maxAttempts: 3 } })).toMatchObject({ revision: 2 });
    expect(remindersFor(paused, { invitedAt: 1, reminderRule: { revision: 1, hours: [24] } })).toEqual({ hours: [24], revision: 1 });
  });

  it("pauses only the workflow named", () => {
    const one = company([{ key: "sales.quote_follow_up", revision: 4, at: 1, by }]);
    expect(quoteRuleFor(one, "residential")).toBeNull();
    expect(coverRuleOf(one)).toMatchObject({ revision: 2 });
    expect(reminderPinFor(one)).toMatchObject({ revision: 1 });
  });

});

describe("cutting over from the Playbook", () => {
  it("leaves work that started before the first publish on the Playbook, and starts new work on the revision", () => {
    const published = company(undefined);
    const opportunity = { agent: { kind: "residential" } } as unknown as Parameters<typeof quoteRuleUsed>[1];
    // Started before anything was published: nothing was pinned, so the Playbook still applies.
    expect(ruleForRequest(published, { rule: undefined })).toBeNull();
    expect(quoteRuleUsed(published, opportunity, null)).toBeNull();
    expect(remindersFor(published, { invitedAt: 1, reminderRule: undefined }).revision).toBeNull();
    // New work starts on the published revision.
    expect(quoteRuleUsed(published, opportunity, undefined)).toMatchObject({ revision: 4 });
    expect(remindersFor(published, { invitedAt: undefined, reminderRule: undefined }).revision).toBe(1);
  });
});
