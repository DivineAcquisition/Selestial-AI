/**
 * @vitest-environment edge-runtime
 *
 * One agent's mode (Ask me first / Act and notify me / Work automatically): previewed by the server, applied as one
 * recorded change against the revision the preview showed, by the Owner only, to that agent's actions only, and
 * never past what the Owner already decided (Off stays Off, mandatory reviews and money stay as they are).
 * Runs on the in-memory test backend only: nothing is sent and no real company is touched.
 */
import { describe, expect, it } from "vitest";

import { addMember, company, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";
import { modeOf, modePlan, type ModeAction } from "./lib/controls/agentModes";
import { STALE } from "./lib/controls/policy";
import { ACTIONS } from "./lib/permissionCatalog";

const action = (key: string, level: ModeAction["level"], extra: Partial<ModeAction> = {}): ModeAction => ({ key, label: key, level, ceiling: "execute", money: false, implemented: true, ...extra });

describe("agent modes, derived and planned", () => {
  it("derives a mode only when every governed action matches it, and says Custom otherwise", () => {
    expect(modeOf([])).toBe("none");
    expect(modeOf([action("a", "off"), action("b", "off")])).toBe("all_off");
    expect(modeOf([action("a", "propose"), action("b", "off")])).toBe("ask_first");
    expect(modeOf([action("a", "execute_and_report"), action("b", "execute_and_report")])).toBe("act_and_notify");
    expect(modeOf([action("a", "execute"), action("b", "execute")])).toBe("automatic");
    expect(modeOf([action("a", "execute"), action("b", "propose")])).toBe("custom");
    // A mandatory review and an action switched off don't stop a mode from matching.
    expect(modeOf([action("a", "execute"), action("b", "propose", { ceiling: "propose" }), action("c", "off")])).toBe("automatic");
  });

  it("names every action a mode would make automatic, and every exception it leaves alone", () => {
    const actions = [action("send", "propose"), action("off", "off"), action("review", "propose", { ceiling: "propose" }), action("spend", "propose", { money: true }), action("later", "propose", { implemented: false })];
    const plan = modePlan("automatic", actions);
    expect(plan.changes).toEqual([{ action: "send", label: "send", from: "propose", to: "execute", newlyAutomatic: true }]);
    expect(plan.kept.map((row) => row.action).sort()).toEqual(["later", "off", "review", "spend"]);
    // Ask me first lowers everything that acts, money included, and raises nothing.
    const back = modePlan("ask_first", [action("send", "execute"), action("spend", "execute_and_report", { money: true }), action("off", "off")]);
    expect(back.changes.map((row) => [row.action, row.to])).toEqual([
      ["send", "propose"],
      ["spend", "propose"],
    ]);
    expect(back.changes.every((row) => !row.newlyAutomatic)).toBe(true);
  });
});

describe("agent modes on the server", () => {
  const agent = ACTIONS.find((def) => ACTIONS.filter((d) => d.agent === def.agent && d.ceiling !== "propose" && !d.money).length > 0)!.agent;

  it("previews without writing, applies all at once, and touches only that agent", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const before = await as.query(api.permissions.list, { companyId });
    const preview = await as.query(api.permissions.agentPresetPreview, { companyId, agent, preset: "ask_first" });
    // Reading the preview changed nothing.
    expect((await as.query(api.permissions.list, { companyId })).revision).toBe(before.revision);
    const result = await as.mutation(api.permissions.applyAgentPreset, { companyId, agent, preset: "ask_first", expectedRevision: preview.revision });
    expect(result.changed).toBe(preview.changes.length);
    const after = await as.query(api.permissions.list, { companyId });
    const level = (list: typeof after, key: string) => (list.actions as { key: string; level: string }[]).find((row) => row.key === key)?.level;
    for (const row of after.actions as { key: string; agent: string; level: string; implemented?: boolean }[]) {
      // What the agent can't do yet is never moved by a mode (the server refuses any level for it).
      if (row.agent === agent && row.implemented === false) expect(row.level, row.key).toBe(level(before, row.key));
      else if (row.agent === agent) expect(["off", "propose"], row.key).toContain(row.level);
      else expect(row.level, row.key).toBe(level(before, row.key));
    }
    // One change in the history, named for the agent and the mode.
    const history = await as.query(api.permissions.changes, { companyId });
    if (result.changed) expect(history.rows[0]?.summary ?? "").toMatch(/Ask me first/);
  });

  it("refuses a stale preview and anyone but the Owner, and leaves the settings as they were", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const manager = await addMember(t, as, companyId, "manager-a", "manager");
    const preview = await as.query(api.permissions.agentPresetPreview, { companyId, agent, preset: "ask_first" });
    expect(await refusal(manager.mutation(api.permissions.applyAgentPreset, { companyId, agent, preset: "ask_first", expectedRevision: preview.revision }))).toBe("Not allowed.");
    // Someone else changes a setting after the preview was read.
    const other = (ACTIONS.find((def) => def.agent === agent && def.ceiling !== "propose") ?? ACTIONS.find((def) => def.agent === agent))!;
    await as.mutation(api.permissions.set, { companyId, action: other.key, level: "off" });
    const before = await as.query(api.permissions.list, { companyId });
    expect(await refusal(as.mutation(api.permissions.applyAgentPreset, { companyId, agent, preset: "automatic", expectedRevision: preview.revision }))).toBe(STALE);
    expect((await as.query(api.permissions.list, { companyId })).revision).toBe(before.revision);
  });
});
