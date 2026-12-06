/**
 * @vitest-environment edge-runtime
 *
 * A Playbook's change history: each save keeps the settings before and after it, so the history shows
 * what changed from what. Only that agent's saves, newest first. Saves from before versions were kept
 * are read back from their events.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { agentSetup, agentTestEnv } from "../tests/salesHarness";
import { api } from "./_generated/api";
import { historyEntry, settingChanges, settingLabel, valueWords, versionChanges } from "./lib/playbookHistory";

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
    expect(retention[0].at).toBeGreaterThanOrEqual(retention[1].at);
    expect(retention[0].who).not.toBe("A team member");
    // Each save says what it changed, from what to what, in words. A setting the save sent unchanged is left out.
    expect(retention[1].changes).toEqual([{ key: "linkDays", label: "Customer link open for (days)", before: "Not set", after: "10" }]);
    expect(retention[0].changes?.find((change) => change.key === "linkDays")).toMatchObject({ before: "10", after: "12" });

    const dispatch = await as.query(api.settings.playbookHistory, { companyId, agent: "dispatch" });
    expect(dispatch).toHaveLength(1);
    expect(dispatch[0].changes?.map((change) => change.label)).toEqual(["Most cleaners asked at once"]);
    // Nothing was saved for Care: its history is empty, not borrowed from another agent.
    expect(await as.query(api.settings.playbookHistory, { companyId, agent: "care" })).toEqual([]);
  });

  it("keeps nothing for a save that changed nothing", async () => {
    const { as, companyId } = await agentSetup();
    await as.mutation(api.retentionAgent.saveSettings, { companyId, settings: { linkDays: 10 } });
    await as.mutation(api.retentionAgent.saveSettings, { companyId, settings: { linkDays: 10 } });
    const rows = await as.query(api.settings.playbookHistory, { companyId, agent: "retention" });
    // The second save has no version: it appears from its event, without a before and after.
    expect(rows.filter((row) => row.changes !== null)).toHaveLength(1);
  });

  it("keeps Recruiter's automation switches in its history, in the switch's own words", async () => {
    const { as, companyId } = await agentSetup();
    await as.mutation(api.recruiterAutomation.set, { companyId, key: "reminders", on: true });
    await as.mutation(api.recruiterAutomation.set, { companyId, key: "reminders", on: true });
    const rows = await as.query(api.settings.playbookHistory, { companyId, agent: "recruiter" });
    // Switching on twice is one change: the second changed nothing.
    expect(rows.filter((row) => row.changes !== null)).toHaveLength(1);
    expect(rows[0].changes).toEqual([{ key: "automations.reminders", label: "Remind applicants who haven't finished", before: "Off", after: "On" }]);
  });

  it("compares field by field, ignores bookkeeping, and puts values in words", () => {
    expect(settingChanges({ policy: { a: 1, b: 2 }, revision: 3 }, { policy: { a: 1, b: 5 }, revision: 4 })).toEqual(["policy.b"]);
    expect(settingChanges(undefined, {})).toEqual([]);
    expect(valueWords("x.readInbox", true)).toBe("On");
    expect(valueWords("policy.lateChangeFeeCents", 2500)).toBe("$25.00");
    expect(valueWords("sendFromMinute", 9 * 60)).toBe("9:00 AM");
    expect(valueWords("sendDays", [1, 2, 3])).toBe("Mon, Tue, Wed");
    expect(valueWords("escalationMemberIds", ["k1", "k2"])).toBe("2 chosen");
    expect(valueWords("selfService", ["skip_visit", "pause"])).toBe("skip visit, pause");
    expect(valueWords("hiringFaq", "x".repeat(200))).toMatch(/…”$/);
    expect(valueWords("guarantee", undefined)).toBe("Not set");
    expect(settingLabel("dispatch", "policy.noShowAfterMinutes")).toBe("No-show after (minutes)");
    expect(settingLabel("sales", "voice.newThing")).toBe("Voice: new thing");
    expect(versionChanges("care", { before: { tone: "warm" }, after: { tone: "formal" } }).changes).toEqual([{ key: "tone", label: "Tone", before: "“warm”", after: "“formal”" }]);
  });

  it("reads revisions and proposal decisions, and names no settings when a save recorded none", () => {
    expect(historyEntry({ type: "sales.playbook_changed", data: { revision: 4, proposal: "approve" } })).toEqual({ revision: 4, changed: [], proposal: "approve" });
    expect(historyEntry({ type: "quality.settings_changed", data: { fields: "linkDays, reader, linkDays" } })).toEqual({ revision: null, changed: ["linkDays", "reader"], proposal: null });
    // The whole settings object is recorded here, so it says nothing about what changed.
    expect(historyEntry({ type: "company.dispatch_settings_changed", data: { offerMinutes: 30 } }).changed).toEqual([]);
    expect(historyEntry({ type: "recruiter.playbook_changed", data: undefined })).toEqual({ revision: null, changed: [], proposal: null });
  });
});
