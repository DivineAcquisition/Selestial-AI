/**
 * Prospector: a sourced clinic becomes a Sales walkthrough request (docs/presenter/02-scenarios.md, Prospector).
 *
 * The Owner confirms Prospector's targets (medical offices in Juniper's area) and its limit, the way the onboarding
 * screen does (api.prospector.start, api.prospector.confirm). Prospector then does its real work through its own
 * batch: it finds businesses, researches them, finds the buyer of cleaning and verifies each address. On the demo its
 * one network door answers from fictional `.example` clinics (lib/presenter/prospectorDemo.ts), one of which has an
 * address that cannot be checked, so Prospector shows a contact it will not write to.
 *
 * Prospector asks before its first email (the review). The presenter approves it in Approvals; Advance never does. The
 * email goes from a simulated outreach mailbox to the demo outbox, inside sending hours. The practice manager then
 * replies asking for a walkthrough, delivered through the same door the email service uses (internal.salesInbound.receive,
 * to the thread's own reply address), and Prospector hands the account to Sales with everything it found.
 */
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { replyAddressFor } from "../../prospector/replies";
import { COMPANY } from "../dataset";
import type { Kit, Scenario } from "../kit";
import { DEMO_BUSINESSES } from "../prospectorDemo";

async function state(kit: Kit) {
  return kit.ctx.runQuery(internal.presenterProspector.state, { companyId: kit.companyId, runId: kit.runId });
}

export const prospectorScenario: Scenario = {
  id: "prospector",
  title: "Prospector: a sourced clinic asks for a walkthrough",
  summary: "Prospector finds and verifies a buyer at a new medical office, the Owner reviews the first email, and an interested reply goes to Sales.",
  agents: ["Prospector", "Sales"],
  setup: async (kit) => {
    await kit.ctx.runMutation(internal.presenterProspector.connectMailbox, { companyId: kit.companyId, runId: kit.runId });
    // Every prospecting email carries the business's name and postal address; the Owner gives them on onboarding.
    await kit.ctx.runMutation(api.compliance.updateIdentity, { companyId: kit.companyId, tradingName: COMPANY.name, address: { line1: "1500 S Lamar Blvd, Suite 120", city: "Austin", region: "TX", postalCode: "78704", country: "US" } });
    await kit.ctx.runMutation(api.prospector.start, { companyId: kit.companyId });
    const view = await kit.ctx.runQuery(api.prospector.onboarding, { companyId: kit.companyId });
    const saved = view.settings;
    if (!saved) throw new Error("Prospector's onboarding did not open.");
    const answers = {
      companyId: kit.companyId,
      mode: "focused" as const,
      targets: ["medical"],
      customSegments: saved.customSegments,
      roles: saved.roles,
      serviceIds: saved.serviceIds,
      claims: saved.claims,
      excludedPostalCodes: saved.excludedPostalCodes,
      limits: saved.limits,
      senderName: saved.senderName,
      postalAddress: saved.postalAddress,
      sources: saved.sources,
    };
    const confirmed = await kit.ctx.runMutation(api.prospector.confirm, { ...answers, acknowledged: true } as never);
    kit.remember("prospectorRunId", (confirmed as { runId: Id<"prospectorRuns"> }).runId);
    return (confirmed as { already: boolean }).already
      ? "Prospector was already confirmed in this run; it carries on from where it is. Reset the demo for a fresh start."
      : `The Owner confirmed Prospector: medical offices in Juniper's area, focused mode, inside the monthly limit. ${DEMO_BUSINESSES.length} fictional clinics are there to find.`;
  },
  steps: [
    {
      key: "sourced",
      title: "Prospector finds and researches clinics in the area",
      who: "agent",
      explain: "Prospector's batch looks for medical offices in Juniper's service area and reads each one's own website. The businesses are fictional, on .example domains.",
      open: () => "/app/agents/prospector",
      done: async (kit) => (await state(kit)).researched > 0,
    },
    {
      key: "verified",
      title: "It finds the buyer and verifies the address",
      who: "agent",
      explain: "For each clinic it finds who buys cleaning and checks the address can receive mail. One clinic's address can't be checked, so Prospector won't write there.",
      open: () => "/app/agents/prospector",
      done: async (kit) => (await state(kit)).verified > 0,
    },
    {
      key: "review",
      title: "The Owner reviews the first email",
      who: "presenter",
      explain: "Prospector drafts its first email and asks before sending. Open Approvals, read it, edit it if you like, and approve it.",
      open: () => "/app/approvals",
      done: approvedReview,
    },
    {
      key: "sent",
      title: "The email goes, inside sending hours",
      who: "agent",
      explain: "It goes from Juniper's outreach mailbox (simulated) inside the business's sending hours, with a way to opt out. It lands only in the demo outbox.",
      open: () => "/app/agents/prospector",
      done: async (kit) => (await state(kit)).sent > 0,
    },
    {
      key: "reply",
      title: "The practice manager asks for a walkthrough",
      who: "external",
      explain: "Simulates the buyer replying to the email, delivered to the thread's own reply address the way the email service delivers it.",
      run: async (kit) => {
        const now = await state(kit);
        const thread = now.firstSent[0];
        if (!thread) throw new Error("No email has gone yet. Wait for sending hours, then advance again.");
        const contact = await kit.ctx.runQuery(internal.presenterProspector.contactOf, { companyId: kit.companyId, runId: kit.runId, organizationId: thread.organizationId });
        const to = replyAddressFor(thread.replyKey);
        if (!contact || !to) throw new Error("The thread has no reply address on this backend.");
        const body = "Thanks for reaching out. We just opened our second floor and our current service can't keep up. Could someone come by for a walkthrough next week?";
        await kit.ctx.runMutation(internal.presenter.recordInbound, { companyId: kit.companyId, channel: "email", address: contact.email, name: contact.name, subject: `Re: ${contact.subject}`, body, scenario: "prospector" });
        await kit.ctx.runMutation(internal.salesInbound.receive, { providerId: `presenter-${kit.runId}-${thread.replyKey}`, from: contact.email, recipients: [to], subject: `Re: ${contact.subject}`, text: body, automatic: false, failedAuthentication: false, receivedAt: Date.now() });
        kit.remember("organizationId", thread.organizationId);
        return `${contact.name} replied asking for a walkthrough (simulated).`;
      },
    },
    {
      key: "handoff",
      title: "Prospector hands the account to Sales",
      who: "agent",
      explain: "A walkthrough request goes to Sales at once, with the sources, the contact and the thread. Asked for is not booked: it counts once Sales saves a time.",
      open: () => "/app/agents/sales/pipeline",
      done: async (kit) => (await state(kit)).handedOff !== null,
    },
  ],
};

/** Whether the Owner approved Prospector's first-email review (the approval exists and is no longer pending). */
async function approvedReview(kit: Kit): Promise<boolean> {
  return kit.ctx.runQuery(internal.presenterProspector.reviewApproved, { companyId: kit.companyId, runId: kit.runId });
}
