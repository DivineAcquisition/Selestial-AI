/**
 * @vitest-environment edge-runtime
 *
 * A sample company for the Sales, Dispatch and Retention Playbooks, built through the real backend
 * (convex-test): ready to sell, one cleaner, a room-by-room checklist with photo tasks. The test checks
 * what the Playbooks' queries return; with PLAYBOOK_SCREENS_OUT set it also writes those answers to that
 * file, which the screen test (src/components/app/agentic/playbooks.test.tsx) renders.
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { agentSetup, agentTestEnv } from "../tests/salesHarness";
import { api } from "./_generated/api";

let undo: () => void;
beforeEach(() => {
  undo = agentTestEnv();
});
afterEach(() => undo());

describe("the Playbooks' sample company", () => {
  it("answers every query the Sales, Dispatch and Retention Playbooks read", async () => {
    const s = await agentSetup();
    const { as, companyId } = s;
    await as.mutation(api.dispatchOps.setChecklistTemplate, {
      companyId,
      serviceType: "Move-out clean",
      items: [
        { label: "Wipe counters", section: "Kitchen", requiresPhoto: false },
        { label: "Clean sink", section: "Kitchen", requiresPhoto: true },
        { label: "Scrub tub and shower", section: "Bathroom", requiresPhoto: true },
        { label: "Take out trash", requiresPhoto: false },
      ],
    });

    // A draft company standard, so Quality's standards editor has one to open.
    const standard = await as.mutation(api.quality.createDraft, { companyId, level: "company", template: "residential_recurring", name: "Recurring home standard" });

    // One saved change, so the Playbooks' change history has something to show.
    await as.mutation(api.retentionAgent.saveSettings, { companyId, settings: { feedbackAfterFirstService: true } });

    const answers = {
      "salesInquiries:playbook": await as.query(api.salesInquiries.playbook, { companyId }),
      "salesInquiries:readiness": await as.query(api.salesInquiries.readiness, { companyId }),
      "permissions:list": await as.query(api.permissions.list, { companyId }),
      "retentionAgent:settings": await as.query(api.retentionAgent.settings, { companyId }),
      "dispatchOps:checklistTemplates": await as.query(api.dispatchOps.checklistTemplates, { companyId }),
      "dispatchOps:policy": await as.query(api.dispatchOps.policy, { companyId }),
      "dispatchOps:messageSamples": await as.query(api.dispatchOps.messageSamples, { companyId }),
      "dispatch:settings": await as.query(api.dispatch.settings, { companyId }),
      // Dispatch's Workflows section: nothing published or drafted yet, Workflows not switched on.
      "workflows:callout": await as.query(api.workflows.callout, { companyId }),
      // Sales' Workflows section: the quote follow-up, on the Playbook's timing.
      "workflowsSales:quoteFollowUp": await as.query(api.workflowsSales.quoteFollowUp, { companyId }),
      "fieldOps:settings": await as.query(api.fieldOps.settings, { companyId }),
      "compliance:readiness": await as.query(api.compliance.readiness, { companyId }),
      "settings:playbookHistory": await as.query(api.settings.playbookHistory, { companyId, agent: "retention" }),
      // Marketing's and Recruiter's Playbooks, for the browser checks (tests/interaction).
      "marketing:setup": await as.query(api.marketing.setup, { companyId }),
      "hiringNeeds:list": await as.query(api.hiringNeeds.list, { companyId }),
      "recruiterAutomation:list": await as.query(api.recruiterAutomation.list, { companyId }),
      "recruiter:playbook": await as.query(api.recruiter.playbook, { companyId }),
      "recruiter:overview": await as.query(api.recruiter.overview, { companyId }),
      "inboxes:list": await as.query(api.inboxes.list, { companyId }),
      "recruiter:inboxRuns": await as.query(api.recruiter.inboxRuns, { companyId }),
      // Recruiter's Workflows section: application reminders on the Playbook's times, Workflows not switched on.
      "workflowsRecruiter:applicationReminders": await as.query(api.workflowsRecruiter.applicationReminders, { companyId }),
      // Care's Workflows section: complaint handling on Care's Playbook interval, Workflows not switched on.
      "workflowsCare:complaintHandling": await as.query(api.workflowsCare.complaintHandling, { companyId }),
      // Retention's Workflows section: return offers at the starting rule, nothing published, Workflows not switched on.
      "workflowsRetention:returnOffers": await as.query(api.workflowsRetention.returnOffers, { companyId }),
      // Each workflow's Results panel: nothing has started under a published revision yet.
      "workflowsResults:results": await as.query(api.workflowsResults.results, { companyId, workflow: "return_offers" }),
      // Each workflow's one-setting tests: none, and Workflows not switched on.
      "workflowsTests:state": await as.query(api.workflowsTests.state, { companyId, workflow: "return_offers" }),
      "marketingResearch:list": await as.query(api.marketingResearch.list, { companyId }),
      // Services' pricing setup.
      "services:profile": await as.query(api.services.profile, { companyId }),
      "coverage:view": await as.query(api.coverage.view, { companyId }),
      // Payments setup, and Quality's standards with one draft open in the editor.
      "finance:settings": await as.query(api.finance.settings, { companyId }),
      "quality:standards": await as.query(api.quality.standards, { companyId }),
      "quality:standard": await as.query(api.quality.standard, { companyId, standardId: standard.standardId }),
    };

    // The stored follow-up waits are what the Sales Playbook draws its sequences from.
    const followUp = answers["salesInquiries:playbook"].settings.followUp;
    expect(followUp.quoteHours.length).toBeGreaterThan(0);
    expect(followUp.bookingHours).toEqual(expect.any(Array));
    // The checklist comes back in the shape the room-and-task editor groups.
    const template = answers["dispatchOps:checklistTemplates"].find((row: { serviceType: string }) => row.serviceType === "Move-out clean");
    expect(template?.items.filter((item: { requiresPhoto: boolean }) => item.requiresPhoto)).toHaveLength(2);

    const out = process.env.PLAYBOOK_SCREENS_OUT;
    if (out) writeFileSync(out, JSON.stringify(answers, null, 1));
  });
});
