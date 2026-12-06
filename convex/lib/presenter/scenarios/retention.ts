/**
 * Retention: a first-time client is followed up with permission, answers, and is handed to Sales for a recurring
 * plan (docs/presenter/scenarios-sales-retention.md).
 *
 * A new client had her first clean yesterday (a one-time Standard home clean booked through the product, jobs.create).
 * She agreed to service texts on the booking form, recorded through Consent (api.consent.record), and prefers texts.
 * Her cleaner accepted, checked in and reported the visit done yesterday; that crew history has no door of its own
 * after the fact, so it is written in the product's own shape (convex/presenterRetention.ts recordFirstVisit) and the
 * visit waits for the Owner's review, as a real report leaves it.
 *
 * The presenter closes that review (the product's trigger for Retention). Retention opens a first-service
 * follow-through and drafts one feedback request; Juniper's Owner approves every feedback request ("Ask me first"),
 * so the presenter approves it in Approvals. The text goes out (to the demo outbox) with a private feedback link; the
 * client opens it and rates the clean through the page (api.retentionCare.submitFeedback). Five stars and nothing
 * wrong: Retention closes the follow-through and, with the Owner's permission to hand recurring-plan offers to Sales,
 * hands her to Sales with no price in it. The presenter, as Sales' person, makes the offer and records it.
 *
 * Every restart follows a new client with a new first visit, so nothing collides with an earlier run.
 */
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { exampleEmail, fictionalPhone } from "../dataset";
import type { Kit, Scenario } from "../kit";

/**
 * What Juniper's Owner decided: every feedback request is approved by a person ("Ask me first"); a recurring-plan
 * offer may go to Sales without asking, because Retention names no price and Sales makes the offer.
 */
const LEVELS = [
  ["retention.request_feedback", "propose"],
  ["retention.offer_recurring_plan", "execute"],
] as const;

/** First-time clients (the steps call the client "her"), each with one home Juniper cleaned yesterday. Each start uses the first not yet on record. */
const NEW_CLIENTS = [
  { name: "Ava Sinclair", line1: "1408 W 9th St", postalCode: "78703" },
  { name: "Nina Whitcomb", line1: "4505 Duval St", postalCode: "78751" },
  { name: "Lucia Ferreira", line1: "1104 E 7th St", postalCode: "78702" },
  { name: "Maren Donovan", line1: "3201 Harris Park Ave", postalCode: "78705" },
  { name: "Hazel Quinn", line1: "5306 Avenue G", postalCode: "78751" },
  { name: "Tessa Ramsey", line1: "808 W 31st St", postalCode: "78705" },
  { name: "Clara Beaumont", line1: "2502 Pecos St", postalCode: "78703" },
  { name: "Rosalind Ibarra", line1: "1607 Holly St", postalCode: "78702" },
  { name: "Willa Hartman", line1: "6103 Shoal Creek Blvd", postalCode: "78757" },
  { name: "Daphne Reyes", line1: "4710 Rosedale Ave", postalCode: "78756" },
  { name: "Esther Vaughn", line1: "1205 Waller St", postalCode: "78702" },
  { name: "Freya Andersen", line1: "3410 Grooms St", postalCode: "78705" },
].map((row, index) => ({ ...row, phone: fictionalPhone("512", 80 + index) }));

/** Her regular cleaner from now on: works every weekday but Sunday in the central and north ZIPs. */
const CLEANER = "Sam Whitaker";
/** A 2 bed, 2 bath Standard home clean at Juniper's published price ($120 + $20 + $25), and Sam's 45% share. */
const PRICE_CENTS = 16500;
const PAY_CENTS = 7425;

async function state(kit: Kit) {
  return kit.ctx.runQuery(internal.presenterRetention.followThrough, { companyId: kit.companyId, customerId: kit.refs.customerId as Id<"customers">, jobId: kit.refs.jobId as Id<"jobs"> });
}

export const retentionScenario: Scenario = {
  id: "retention",
  title: "Retention: a first clean, a permitted follow-up, and a recurring plan offer",
  summary: "After a new client's first clean, Retention asks how it went (with her consent and your approval); she rates it five stars and Retention hands her to Sales for a recurring plan.",
  agents: ["Retention", "Sales"],
  setup: async (kit) => {
    const { ctx, companyId } = kit;
    for (const [action, level] of LEVELS) await ctx.runMutation(api.permissions.set, { companyId, action, level });
    const index = await ctx.runQuery(internal.presenterRetention.freshNumber, { companyId, phones: NEW_CLIENTS.map((row) => row.phone) });
    if (index === null) throw new Error("Every new client this scenario uses is already on record. Reset the demo to show it again.");
    const client = NEW_CLIENTS[index];
    const first = client.name.split(" ")[0];

    // The client, as the booking form made her: her home, her wishes, and her permission for service texts.
    const customerId = await ctx.runMutation(api.customers.create, { companyId, name: client.name, kind: "home", phone: client.phone, email: exampleEmail(client.name), preferences: "Fragrance-free products, please. A dog (Biscuit) stays in the back yard during the visit." });
    await ctx.runMutation(api.clients.update, { companyId, customerId, expectedRevision: 1, communication: { preferredChannel: "sms" } });
    const propertyId = await ctx.runMutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: client.line1, city: "Austin", region: "TX", postalCode: client.postalCode } });
    await ctx.runMutation(api.consent.record, { companyId, recipient: { kind: "customer", id: customerId }, channel: "sms", category: "operational", status: "granted", source: "web_form", evidence: "Ticked \"Text me about my visits\" on Juniper's booking form (fictional demo record)." });

    // Her first visit, yesterday (Saturday when yesterday was Sunday): a one-time Standard home clean.
    const sunday = new Date(kit.at(-1, 12 * 60)).getUTCDay() === 0;
    const day = sunday ? -2 : -1;
    const jobId = await ctx.runMutation(api.jobs.create, {
      companyId,
      customerId,
      propertyId,
      serviceType: "Standard home clean",
      scope: "2 bed, 2 bath standard home clean: kitchen, both bathrooms, dusting, floors and the living areas. First visit.",
      requiredSkills: [],
      priceCents: PRICE_CENTS,
      startsAt: kit.at(day, 9 * 60 + 30),
      endsAt: kit.at(day, 12 * 60),
    });
    const cleanerId = await kit.cleaner(CLEANER);
    await ctx.runMutation(internal.presenterRetention.recordFirstVisit, { companyId, jobId, cleanerId, payCents: PAY_CENTS });
    kit.remember("customerId", customerId);
    kit.remember("jobId", jobId);
    kit.remember("name", client.name);
    kit.remember("phone", client.phone);
    return `${client.name} is a new client: her first clean was ${sunday ? "Saturday" : "yesterday"} morning. She agreed to service texts on the booking form. ${CLEANER} reported the visit done; it waits for your review. ${first} has no recurring plan.`;
  },
  steps: [
    {
      key: "review",
      title: "You review her first visit and close it",
      who: "presenter",
      explain: "Open the visit (the review task in Approvals, or the client's Visits), read the crew's report and close the visit. Closing a reviewed first visit is what tells Retention.",
      open: (refs) => (refs.customerId ? `/app/clients/${refs.customerId}` : "/app/approvals"),
      done: async (kit) => (await state(kit)).job?.status === "completed",
    },
    {
      key: "drafted",
      title: "Retention drafts one feedback request",
      who: "agent",
      explain: "Retention opens a first-service follow-through, checks the scope and her preferences are on record, confirms she may be texted, and drafts one short feedback request. It waits for your approval.",
      open: () => "/app/agents/retention",
      done: async (kit) => {
        const found = await state(kit);
        const ask = found.follow?.actions.find((row) => row.kind === "request_feedback");
        if (found.follow) kit.remember("caseId", found.follow.id);
        return ask !== undefined && ask.status !== "proposed";
      },
    },
    {
      key: "approve",
      title: "You approve the feedback request",
      who: "presenter",
      explain: "Open Approvals, read the exact text Retention wants to send her, and approve it. Nothing is sent until you do.",
      open: () => "/app/approvals",
      done: async (kit) => {
        const ask = (await state(kit)).follow?.actions.find((row) => row.kind === "request_feedback");
        return ask?.status === "done" || ask?.status === "underway";
      },
    },
    {
      key: "asked",
      title: "The request goes out by text",
      who: "agent",
      explain: "The approved text, with her private feedback link, goes to her phone. On the demo it lands in the simulated outbox.",
      open: (refs) => (refs.caseId ? `/app/agents/retention?case=${refs.caseId}` : "/app/agents/retention"),
      done: async (kit) => {
        const token = await kit.linkToken(kit.refs.phone, "/c/care/");
        if (token) kit.remember("feedbackToken", token);
        return token !== null;
      },
    },
    {
      key: "feedback",
      title: "She answers: five stars",
      who: "external",
      explain: "Simulates the client opening the feedback link from her text and rating the clean five stars, with a comment.",
      run: async (kit) => {
        const token = kit.refs.feedbackToken ?? (await kit.linkToken(kit.refs.phone, "/c/care/"));
        if (!token) throw new Error("No feedback request has been texted yet. Approve it first, then advance again.");
        const page = await kit.ctx.runQuery(api.retentionCare.view, { token });
        if (!page || page.state !== "active") throw new Error(`The feedback page is not open (${page?.state ?? "not found"}). Restart the scenario.`);
        const comment = `${CLEANER.split(" ")[0]} was lovely and the kitchen has never looked better. Thank you for remembering the fragrance-free products!`;
        const answer = await kit.ctx.runMutation(api.retentionCare.submitFeedback, { token, rating: 5, comment, clientKey: `presenter-${kit.refs.jobId.slice(-12)}` });
        if (!answer.ok) throw new Error(`The feedback was not taken: ${answer.why}`);
        return `${kit.refs.name} opened her feedback link (simulated) and rated the clean 5 of 5: "${comment}"`;
      },
    },
    {
      key: "handoff",
      title: "Retention hands her to Sales for a recurring plan",
      who: "agent",
      explain: "Five stars, nothing wrong, a one-time client with no plan: Retention closes the follow-through and hands Sales a recurring-plan offer. It names no price; the price is Sales' and the price list's.",
      open: () => "/app/agents/retention/continuity-renewals",
      done: async (kit) => {
        const found = await state(kit);
        const task = found.salesTask;
        if (task) kit.remember("salesTaskId", task.id);
        return found.follow?.status === "closed" && task !== null && task.agent === "sales";
      },
    },
    {
      key: "offered",
      title: "You make the offer for Sales",
      who: "presenter",
      explain: "Open the Sales handoff (in Approvals, or the Sales page), offer her every-other-week service at the standard price, and mark it done with what she said. Retention then watches for the plan to start.",
      open: () => "/app/approvals",
      done: async (kit) => (await state(kit)).salesTask?.status === "done",
    },
  ],
};
