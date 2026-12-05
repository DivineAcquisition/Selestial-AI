/**
 * @vitest-environment edge-runtime
 *
 * A Playbook's change history is read back from the events each save already records: only that agent's
 * saves, newest first, with who saved and the settings the save sent.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { agentSetup, agentTestEnv } from "../tests/salesHarness";
import { api } from "./_generated/api";
import { historyEntry } from "./lib/playbookHistory";

let undo: () => void;
beforeEach(() => {
  undo = agentTestEnv();
});
afterEach(() => undo());

describe("Playbook change history", () => {
  it("lists one agent's saves, newest first, with who saved and what the save sent", async () => {
    const { as, companyId } = await agentSetup();
    await as.mutation(api.retentionAgent.saveSettings, { companyId, settings: { linkDays: 10 } });
    await as.mutation(api.dispatchOps.setPolicy, { companyId, policy: { broadcastSize: 3 } });
    await as.mutation(api.retentionAgent.saveSettings, { companyId, settings: { linkDays: 12, feedbackAfterFirstService: true } });

    const retention = await as.query(api.settings.playbookHistory, { companyId, agent: "retention" });
    expect(retention).toHaveLength(2);
    expect([...retention[0].changed].sort()).toEqual(["feedbackAfterFirstService", "linkDays"]);
    expect(retention[1].changed).toEqual(["linkDays"]);
    expect(retention[0].at).toBeGreaterThanOrEqual(retention[1].at);
    expect(retention[0].who).not.toBe("A team member");

    const dispatch = await as.query(api.settings.playbookHistory, { companyId, agent: "dispatch" });
    expect(dispatch.map((row) => row.changed)).toEqual([["broadcastSize"]]);
    // Nothing was saved for Care: its history is empty, not borrowed from another agent.
    expect(await as.query(api.settings.playbookHistory, { companyId, agent: "care" })).toEqual([]);
  });

  it("reads revisions and proposal decisions, and names no settings when a save recorded none", () => {
    expect(historyEntry({ type: "sales.playbook_changed", data: { revision: 4, proposal: "approve" } })).toEqual({ revision: 4, changed: [], proposal: "approve" });
    expect(historyEntry({ type: "quality.settings_changed", data: { fields: "linkDays, reader, linkDays" } })).toEqual({ revision: null, changed: ["linkDays", "reader"], proposal: null });
    // The whole settings object is recorded here, so it says nothing about what changed.
    expect(historyEntry({ type: "company.dispatch_settings_changed", data: { offerMinutes: 30 } }).changed).toEqual([]);
    expect(historyEntry({ type: "recruiter.playbook_changed", data: undefined })).toEqual({ revision: null, changed: [], proposal: null });
  });
});
