/**
 * Sales: a new inquiry becomes a booked, staffed visit (docs/presenter/scenarios-sales-retention.md).
 *
 * Someone who is not yet a client texts Juniper's number asking for a deep-clean price. The text arrives the way the
 * texting provider delivers it (internal.inbound.telnyx), so the product files the inquiry and the Sales agent reads
 * it (the rules reader, on the demo). The agent prices it from the published Deep clean and prepares the quote text.
 * Juniper's Owner asks to see every reply and quote before it goes ("Ask me first" on Reply and quote), so it waits
 * in Approvals until the presenter approves it there. The customer then opens the quote link from the simulated text
 * and accepts on the quote page (api.quotePage.*), choosing a time and giving the address. Sales books it through the
 * booking engine and hands the visit to Dispatch, which offers it to a cleaner, who accepts from their own offer link.
 *
 * Every restart texts in from a new fictional number as a new person, so nothing collides with an earlier run.
 */
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { fictionalPhone } from "../dataset";
import type { Kit, Scenario } from "../kit";

/**
 * What Juniper's Owner decided: Sales asks before any reply or quote goes (the presenter approves it), but follows up
 * and books an accepted quote on its own; Dispatch offers new visits on its own, as in the Dispatch scenario.
 */
const LEVELS = [
  ["sales.reply_and_quote", "propose"],
  ["sales.follow_up", "execute"],
  ["sales.confirm_booking", "execute"],
  ["dispatch.request_acceptance", "execute"],
  ["dispatch.send_replacement_offer", "execute"],
] as const;

/** People who are not Juniper's clients yet. Each start uses the first whose number has not texted in before. */
const PROSPECTS = [
  { name: "Nora Castillo", line1: "2207 Kenwood Ave", postalCode: "78704" },
  { name: "Elliot Brandt", line1: "4106 Avenue F", postalCode: "78751" },
  { name: "Imani Brooks", line1: "1811 Alameda Dr", postalCode: "78704" },
  { name: "Graham Whitley", line1: "3004 Bowman Ave", postalCode: "78703" },
  { name: "Sienna Albright", line1: "5512 Shoal Creek Blvd", postalCode: "78756" },
  { name: "Ravi Kapoor", line1: "907 Lambie St", postalCode: "78702" },
  { name: "Josie Lindgren", line1: "2603 Wilson St", postalCode: "78704" },
  { name: "Caleb Nguyen", line1: "4410 Avenue C", postalCode: "78751" },
  { name: "Fern Gallagher", line1: "1309 Northwood Rd", postalCode: "78703" },
  { name: "Owen Prescott", line1: "6007 Bullard Dr", postalCode: "78757" },
  { name: "Delia Marsh", line1: "2110 S 3rd St", postalCode: "78704" },
  { name: "Arturo Vance", line1: "5208 Teri Rd", postalCode: "78745" },
].map((row, index) => ({ ...row, phone: fictionalPhone("512", 60 + index) }));

const DAY = 86_400_000;

async function state(kit: Kit) {
  return kit.ctx.runQuery(internal.presenterSales.prospect, { companyId: kit.companyId, phone: kit.refs.phone });
}

async function crew(kit: Kit) {
  if (!kit.refs.jobId) return [];
  return kit.ctx.runQuery(internal.presenter.jobCrew, { companyId: kit.companyId, jobId: kit.refs.jobId as Id<"jobs"> });
}

const quoteAction = (found: Awaited<ReturnType<typeof state>>) => found?.actions?.find((row) => row.kind === "send_quote");

/** Deals the Owner runs by hand, already in Juniper's pipeline: what a working Sales page looks like on a normal day. */
const DEALS = [
  { title: "Brightpath Architects: add the second floor", segment: "office", client: "Brightpath Architects", stage: "quoting", estimateCents: 52000, nextAction: "Walk the second floor with their office manager, then send the revised price" },
  { title: "Maya Patel: move-out deep clean", segment: "residential", client: "Maya Patel", stage: "qualifying", estimateCents: 41000, nextAction: "Confirm the move-out date and whether the garage is included" },
  { title: "Lantern Yoga Studio: evening studio clean", segment: "commercial", client: null, stage: "new", estimateCents: 30000, nextAction: "Call back about three evenings a week; referred by Northloop Pilates" },
  { title: "Wei Zhang: add a monthly deep clean", segment: "residential", client: "Wei Zhang", stage: "won", estimateCents: 33500, nextAction: "Added to the plan from January" },
  { title: "Tower Five Lofts: lobby and gym contract", segment: "commercial", client: null, stage: "lost", estimateCents: 180000, nextAction: "Closed", closedReason: "Their building manager kept the current vendor for another year." },
] as const;

export const salesScenario: Scenario = {
  id: "sales",
  title: "Sales: a text inquiry becomes a booked visit",
  summary: "A new prospect texts for a deep-clean price; Sales quotes it, the Owner approves, the customer accepts on the quote page, and the visit is booked and offered to a cleaner.",
  agents: ["Sales", "Dispatch"],
  seed: async (kit) => {
    let deals = 0;
    for (const deal of DEALS) {
      const client = deal.client ? await kit.customer(deal.client) : null;
      const opportunityId = await kit.ctx.runMutation(api.pipeline.create, {
        companyId: kit.companyId,
        title: deal.title,
        segment: deal.segment,
        ...(client ? { customerId: client.customerId } : {}),
        source: client ? "Existing client" : "Phone call",
        estimateCents: deal.estimateCents,
        nextAction: deal.nextAction,
        nextActionAt: kit.at(deal.stage === "won" || deal.stage === "lost" ? -2 : 2, 10 * 60),
      });
      if (deal.stage !== "new") await kit.ctx.runMutation(api.pipeline.update, { companyId: kit.companyId, opportunityId, stage: deal.stage, ...("closedReason" in deal ? { closedReason: deal.closedReason } : {}), ...(deal.stage === "won" || deal.stage === "lost" ? { nextActionAt: null } : {}) });
      deals += 1;
    }
    return { salesDeals: deals };
  },
  setup: async (kit) => {
    for (const [action, level] of LEVELS) await kit.ctx.runMutation(api.permissions.set, { companyId: kit.companyId, action, level });
    const index = await kit.ctx.runQuery(internal.presenterSales.freshNumber, { companyId: kit.companyId, phones: PROSPECTS.map((row) => row.phone) });
    if (index === null) throw new Error("Every prospect this scenario uses has already texted in. Reset the demo to show it again.");
    const prospect = PROSPECTS[index];
    kit.remember("phone", prospect.phone);
    kit.remember("name", prospect.name);
    kit.remember("line1", prospect.line1);
    kit.remember("postalCode", prospect.postalCode);
    return `${prospect.name} (${prospect.phone}) is not a Juniper client yet. Sales asks you before any reply or quote goes; it books accepted quotes on its own.`;
  },
  steps: [
    {
      key: "inquiry",
      title: "A new prospect texts for a price",
      who: "external",
      explain: "Simulates a text from someone who is not a client yet, arriving at Juniper's number the way the texting provider delivers it.",
      open: () => "/app/agents/sales/pipeline",
      run: async (kit) => {
        const first = kit.refs.name.split(" ")[0];
        const body = `Hi, this is ${first}. How much for a deep clean? 3 bedrooms, 2 bathrooms, house in ${kit.refs.postalCode}.`;
        await kit.text(kit.refs.phone, body, kit.refs.name);
        return `${kit.refs.name} texted Juniper (simulated): "${body}"`;
      },
    },
    {
      key: "drafted",
      title: "Sales prices it and drafts the quote",
      who: "agent",
      explain: "Sales files the inquiry, matches it to the published Deep clean, prices 3 bed / 2 bath from the price list, and prepares the quote text. It waits for your approval.",
      open: (refs) => (refs.opportunityId ? `/app/agents/sales/pipeline?open=${refs.opportunityId}` : "/app/agents/sales/pipeline"),
      done: async (kit) => {
        const found = await state(kit);
        if (!found?.opportunity) return false;
        kit.remember("opportunityId", found.opportunity.id);
        const action = quoteAction(found);
        return action !== undefined && action.status !== "prepared";
      },
    },
    {
      key: "approve",
      title: "You approve the quote",
      who: "presenter",
      explain: "Open Approvals, read the quote Sales wants to text (the price, the service and the link), and approve it. Sales sends nothing until you do.",
      open: () => "/app/approvals",
      done: async (kit) => {
        const action = quoteAction(await state(kit));
        return action?.status === "sent";
      },
    },
    {
      key: "quoted",
      title: "The quote goes out by text",
      who: "agent",
      explain: "The approved text, with its private quote link, goes to the prospect. On the demo it lands in the simulated outbox.",
      done: async (kit) => {
        const token = await kit.linkToken(kit.refs.phone, "/c/quote/");
        if (token) kit.remember("quoteToken", token);
        return token !== null;
      },
    },
    {
      key: "accepted",
      title: "The customer accepts on the quote page",
      who: "external",
      explain: "Simulates the prospect opening the quote link from the text, choosing one of the open times, giving the address and how to get in, and accepting.",
      run: async (kit) => {
        const token = kit.refs.quoteToken ?? (await kit.linkToken(kit.refs.phone, "/c/quote/"));
        if (!token) throw new Error("No quote has been texted yet. Approve it first, then advance again.");
        const page = await kit.ctx.runQuery(api.quotePage.view, { token });
        if (!page || page.state !== "open" || !page.quote.hash) throw new Error(`The quote page is not open (${page?.state ?? "not found"}). Restart the scenario.`);
        // The earliest open time from tomorrow on, inside the week Dispatch staffs ahead, so the visit is offered at once.
        const tomorrow = kit.at(1, 0);
        const time = page.times.find((row) => row.startsAt >= tomorrow && row.startsAt < Date.now() + 6 * DAY) ?? page.times[0];
        if (!time) throw new Error("The quote page shows no open time. Check cleaners' availability, then advance again.");
        const answer = await kit.ctx.runMutation(api.quotePage.accept, {
          token,
          hash: page.quote.hash,
          name: kit.refs.name,
          startsAt: time.startsAt,
          address: { line1: kit.refs.line1, city: "Austin", region: "TX", postalCode: kit.refs.postalCode },
          access: "Side gate is unlocked; the key is in the lockbox by the back door, code 4471.",
        });
        if (answer.status !== "accepted") throw new Error(`The quote was not accepted: ${"message" in answer ? answer.message : "unknown"}`);
        const when = new Date(time.startsAt).toLocaleString("en-US", { timeZone: kit.timezone, weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
        return `${kit.refs.name} opened the quote link from the text (simulated), accepted ${page.quote.totalCents !== null ? `$${(page.quote.totalCents / 100).toFixed(2)}` : "the quote"} and chose ${when}${answer.time === "chosen" ? "" : " (that time had just gone, so they are asked to choose again)"}.`;
      },
    },
    {
      key: "booked",
      title: "Sales books it and hands the visit to Dispatch",
      who: "agent",
      explain: "Sales asks the booking engine to hold the time, which checks capacity again, confirms the booking, creates the visit and texts the customer a confirmation. The deal moves to Won.",
      open: (refs) => (refs.customerId ? `/app/clients/${refs.customerId}` : "/app/agents/sales/pipeline"),
      done: async (kit) => {
        const found = await state(kit);
        if (!found || !("booking" in found) || !found.booking || found.booking.status !== "confirmed" || !found.booking.jobId) return false;
        kit.remember("customerId", found.customerId);
        kit.remember("bookingId", found.booking.id);
        kit.remember("jobId", found.booking.jobId);
        return found.opportunity?.stage === "won";
      },
    },
    {
      key: "offered",
      title: "Dispatch offers the new visit to a cleaner",
      who: "agent",
      explain: "Dispatch picks an eligible cleaner for the new visit (deep-clean skill, area, hours, no clash) and texts them an offer.",
      open: () => "/app/agents/dispatch/live-jobs",
      done: async (kit) => (await crew(kit)).some((row) => row.status === "offered" || row.status === "accepted"),
    },
    {
      key: "staffed",
      title: "The cleaner accepts",
      who: "external",
      explain: "Simulates the cleaner tapping Accept on the offer link in their text. The new client's first visit is booked and staffed.",
      run: async (kit) => {
        for (const row of await crew(kit)) {
          if (row.status === "accepted") return `${row.name} had already accepted the visit.`;
          if (row.status !== "offered" || !row.phone) continue;
          const token = await kit.linkToken(row.phone, "/c/offer/");
          if (!token) continue;
          await kit.ctx.runMutation(api.links.acceptOffer, { token });
          return `${row.name} tapped Accept in the offer text (simulated). ${kit.refs.name}'s first visit is booked and staffed.`;
        }
        throw new Error("No offer text has gone out yet. Wait a moment, then advance again.");
      },
    },
  ],
};
