/**
 * The workflow contract against the code it describes: every handler is a real export, every permission is in the
 * catalog, every setting's highlighted steps are steps of the workflow, and every step a Test run can record is
 * one the contract owns. A rename or a new step fails here until the contract says who owns it.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { ACTIONS } from "../permissionCatalog";
import { AGENTS } from "../statuses";
import { FIELD_STEPS } from "./callout";
import { APPLICATION_FIELD_STEPS } from "./applicationReminders";
import { applicationScenarios, simulateApplication } from "./applicationSim";
import { APPLICATION_CONTRACT, CALLOUT_CONTRACT, COMPLAINT_CONTRACT, CONTRACTS, QUOTE_CONTRACT } from "./catalog";
import { COMPLAINT_FIELD_STEPS } from "./complaint";
import { complaintScenarios, simulateComplaint } from "./complaintSim";
import { QUOTE_FIELD_STEPS, type QuoteFollowUpSettings } from "./quoteWords";
import { quoteScenarios, simulateQuote } from "./quoteSim";
import { calloutScenarios } from "./scenarios";
import { simulate } from "./simulate";

const convex = path.resolve(__dirname, "../..");

describe("the workflow contracts", () => {
  it("name only functions that exist, as exports of the files they name", () => {
    for (const contract of CONTRACTS) {
      for (const handler of [contract.trigger.handler, ...contract.steps.map((step) => step.handler)]) {
        const [file, name] = handler.split("#");
        const source = readFileSync(path.join(convex, file), "utf8");
        expect(new RegExp(`export (async function|function|const) ${name}\\b`).test(source), handler).toBe(true);
      }
    }
  });

  it("gate steps only with permissions the catalog has, of the workflow's own agent", () => {
    const keys = new Map(ACTIONS.map((action) => [action.key, action.agent]));
    for (const contract of CONTRACTS) {
      for (const step of contract.steps) {
        if (!step.authority) continue;
        expect(keys.get(step.authority), `${contract.key} › ${step.id}`).toBe(contract.agent);
      }
    }
  });

  it("give every step one owner, and every step id once", () => {
    for (const contract of CONTRACTS) {
      const ids = contract.steps.map((step) => step.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const step of contract.steps) expect([...AGENTS, "person", "selestial"]).toContain(step.owner);
      expect(contract.steps.filter((step) => step.kind === "trigger")).toHaveLength(1);
    }
  });

  it("cover every step a setting highlights and every step the Test run can record", () => {
    const ids = new Set(CALLOUT_CONTRACT.steps.map((step) => step.id));
    for (const steps of Object.values(FIELD_STEPS)) for (const id of steps) expect(ids.has(id), id).toBe(true);
    const settings = [
      { offerMinutes: 5, withinHours: 24, maxAttempts: 3, careUpdate: true },
      { offerMinutes: 20, withinHours: null, maxAttempts: null, careUpdate: false },
    ];
    const levels = [
      { cover: "execute", urgentHire: "execute", broadcast: "propose" },
      { cover: "propose", urgentHire: "off", broadcast: "off" },
      { cover: "off", urgentHire: "execute", broadcast: "off" },
    ] as const;
    for (const draft of settings) {
      for (const level of levels) {
        for (const scenario of calloutScenarios({ companyName: "Oak Street Cleaning", timezone: "America/Chicago", levels: level, broadcast: { enabled: false, size: 3 } })) {
          for (const entry of simulate(draft, scenario).trace) expect(ids.has(entry.step), `${scenario.key}: ${entry.step}`).toBe(true);
        }
      }
    }
  });

  it("store each setting where the agent already reads it", () => {
    expect(Object.keys(CALLOUT_CONTRACT.settings).sort()).toEqual(Object.keys(FIELD_STEPS).sort());
    for (const where of Object.values(CALLOUT_CONTRACT.settings)) expect(where).toMatch(/^companies\.(dispatchPolicy|coverRule)\./);
  });

  it("cover every step the application reminders' settings highlight and their Test run can record", () => {
    const ids = new Set(APPLICATION_CONTRACT.steps.map((step) => step.id));
    for (const steps of Object.values(APPLICATION_FIELD_STEPS)) for (const id of steps) expect(ids.has(id), id).toBe(true);
    expect(Object.keys(APPLICATION_CONTRACT.settings).sort()).toEqual(Object.keys(APPLICATION_FIELD_STEPS).sort());
    for (const where of Object.values(APPLICATION_CONTRACT.settings)) expect(where).toMatch(/^companies\.applicationReminderRule\./);
    for (const hours of [[24], [], [48, 120], [12, 36, 60, 300, 720]]) {
      for (const linksAutomatic of [true, false]) {
        for (const remindersAutomatic of [true, false]) {
          const facts = { linksAutomatic, remindersAutomatic, declinesAutomatic: false, sendFromMinute: 540, sendUntilMinute: 1080, sendDays: [1, 2, 3, 4, 5], linkTtlDays: 14 };
          for (const scenario of applicationScenarios({ companyName: "Oak Street Cleaning", fromName: "Oak Street Cleaning Hiring Team", timezone: "America/Chicago", facts })) {
            for (const entry of simulateApplication({ hours }, scenario).trace) expect(ids.has(entry.step), `${scenario.key}: ${entry.step}`).toBe(true);
          }
        }
      }
    }
  });

  it("cover every step the quote follow-up's settings highlight and its Test run can record", () => {
    const ids = new Set(QUOTE_CONTRACT.steps.map((step) => step.id));
    for (const steps of Object.values(QUOTE_FIELD_STEPS)) for (const id of steps) expect(ids.has(id), id).toBe(true);
    expect(Object.keys(QUOTE_CONTRACT.settings).sort()).toEqual(Object.keys(QUOTE_FIELD_STEPS).sort());
    for (const where of Object.values(QUOTE_CONTRACT.settings)) expect(where).toMatch(/^companies\.quoteRule\./);
    const drafts: QuoteFollowUpSettings[] = [
      { kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }, { wait: 3, unit: "days" }] },
      { kinds: ["residential", "commercial", "short_term_rental"], steps: [] },
      { kinds: ["commercial"], steps: [{ wait: 6, unit: "hours" }] },
    ];
    for (const draft of drafts) {
      for (const level of ["execute", "propose", "off"] as const) {
        for (const scenario of quoteScenarios({ companyName: "Oak Street Cleaning", timezone: "America/Chicago", tone: "warm", signature: null, level, hours: [], playbookSteps: [{ wait: 48, unit: "hours" }], validDays: 14 })) {
          for (const entry of simulateQuote(draft, scenario).trace) expect(ids.has(entry.step), `${scenario.key}: ${entry.step}`).toBe(true);
        }
      }
    }
  });

  it("cover every step the complaint schedule's settings highlight and its Test run can record", () => {
    const ids = new Set(COMPLAINT_CONTRACT.steps.map((step) => step.id));
    for (const steps of Object.values(COMPLAINT_FIELD_STEPS)) for (const id of steps) expect(ids.has(id), id).toBe(true);
    expect(Object.keys(COMPLAINT_CONTRACT.settings).sort()).toEqual(Object.keys(COMPLAINT_FIELD_STEPS).sort());
    for (const where of Object.values(COMPLAINT_CONTRACT.settings)) expect(where).toMatch(/^companies\.complaintRule\./);
    for (const settings of [{ waits: [24, 24, 24, 24], seriousHours: 4 }, { waits: [1], seriousHours: 24 }, { waits: [2, 6, 12, 24, 48, 72, 72], seriousHours: 1 }]) {
      for (const intakeAutomatic of [true, false]) {
        for (const updatesAutomatic of [true, false]) {
          for (const scenario of complaintScenarios({ companyName: "Oak Street Cleaning", sender: "Oak Street Cleaning", tone: "warm", timezone: "America/Chicago", facts: { intakeAutomatic, updatesAutomatic } })) {
            for (const entry of simulateComplaint(settings, scenario).trace) expect(ids.has(entry.step), `${scenario.key}: ${entry.step}`).toBe(true);
          }
        }
      }
    }
  });
});
