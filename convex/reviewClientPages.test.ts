/** @vitest-environment edge-runtime */
/**
 * Platform review (P2-058 to P2-061, P3-044 to P3-046, P4-067): the client-facing pages and their backends. The quote
 * page respects minimum notice, offers times again after a cancelled booking and gets a late question to a person;
 * signing emails date the expiry on the company's clock and refuse signers who share an address; a client's documents
 * show the booked price; the contact portal names no clients; erasure closes the quote link. Each test failed before
 * its repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AREA, company, dispatchCleaner, HOUR, JOB_END, JOB_START, NOW, readyMessaging, start, withLinkSecret } from "../tests/harness";
import { accepted as acceptedJob, dispatchTestEnv, setup as dispatchSetup } from "../tests/dispatchHarness";
import { agentSetup, agentTestEnv, flush, homeSpec, PROSPECT, publish, quoteLink } from "../tests/salesHarness";
import { api } from "./_generated/api";
import { mockEmails } from "./lib/messaging/email";

type S = Awaited<ReturnType<typeof agentSetup>>;

/** A prospect who has been texted a quote by the Sales agent. */
async function quoted(s: S) {
  await s.text(PROSPECT.phone, `House cleaning please, 3 bed 2 bath, ${AREA}`, "evt-q");
  await flush(s.t);
  const opportunity = (await s.opportunities()).at(-1)!;
  return { opportunityId: opportunity._id, token: quoteLink(PROSPECT.phone) };
}

describe("Quote page", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
  });
  afterEach(() => undo());

  it("offers only times that respect the Playbook's minimum notice", async () => {
    // Scenario: the Playbook says "Earliest a visit may start: 24 hours from the moment of booking" (the default).
    // The customer opens the quote page on Monday at 3 PM Chicago time.
    // Expected: no time before Tuesday 3 PM is offered. Before the repair: Tuesday 9 AM, 11 AM and 1 PM are offered
    // (18 to 22 hours away), because only the notice's *date* is used to pick the first day.
    const s = await agentSetup({ autonomous: true });
    const { token } = await quoted(s);
    // Monday March 1, 2027, 15:00 in Chicago.
    const now = Date.UTC(2027, 2, 1, 21, 0);
    vi.setSystemTime(now);
    const page = (await s.t.query(api.quotePage.view, { token }))!;
    expect(page.state).toBe("open");
    expect(page.times.length).toBeGreaterThan(0);
    const tooSoon = page.times.filter((time) => time.startsAt < now + 24 * HOUR);
    expect(tooSoon.map((time) => new Date(time.startsAt).toISOString())).toEqual([]);
  });

  it("gets a question asked on the page after the booking is confirmed to someone", async () => {
    // Scenario: the customer accepts, the booking confirms (the deal is won), then they use the page's
    // "Have a question?" box. The page answers "Thanks. We'll reply shortly." and shows
    // "<company> has your question and will reply."
    // Expected: someone owes an answer: a Sales run, a task, or the conversation marked unanswered.
    // Before the repair: the question is filed on the won opportunity; no run (won/lost deals are skipped), no task, and
    // Sales › Conversations never marks a won or lost deal unanswered. Nobody is told.
    const s = await agentSetup({ autonomous: true });
    const { token, opportunityId } = await quoted(s);
    const page = (await s.t.query(api.quotePage.view, { token }))!;
    const accepted = await s.t.mutation(api.quotePage.accept, { token, hash: page.quote.hash!, name: "Maria Lopez", startsAt: page.times[0].startsAt, address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: AREA }, access: "Key under the mat." });
    expect(accepted).toMatchObject({ status: "accepted", time: "chosen" });
    await flush(s.t);
    expect((await s.t.run((ctx) => ctx.db.get(opportunityId)))!.stage).toBe("won");

    const askedAt = Date.now();
    const answer = await s.t.mutation(api.quotePage.ask, { token, question: "Will you bring your own vacuum, or should I leave ours out?" });
    expect(answer).toEqual({ ok: true, message: "Thanks. We'll reply shortly." });
    await flush(s.t);

    const message = await s.t.run(async (ctx) => (await ctx.db.query("salesMessages").collect()).find((row) => row.body.startsWith("Will you bring")));
    expect(message).toBeDefined();
    const runs = await s.t.run(async (ctx) => (await ctx.db.query("salesRuns").collect()).filter((row) => row.messageId === message!._id));
    const openTasks = await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.companyId === s.companyId && row.createdAt >= askedAt && row.status !== "done" && row.status !== "cancelled"));
    const conversation = (await s.as.query(api.salesConversations.list, { companyId: s.companyId })).find((row) => row.opportunityId === opportunityId)!;
    const pickedUp = runs.length > 0 || openTasks.length > 0 || conversation.unanswered;
    expect(pickedUp, `runs for the question: ${runs.length}, open tasks since: ${openTasks.length}, marked unanswered: ${conversation.unanswered}`).toBe(true);
  });

  it("stops serving an erased customer's own words through their quote link", async () => {
    // Scenario: a prospect asks a question and then declines on the quote page, in their own words. Later the
    // Owner erases the customer (Settings › Data rights), which reports "the words of N messages and what the
    // customer told Sales removed" and "Customers have no action links".
    // Expected: what the customer wrote is gone everywhere, including from the public quote link. Before the repair: the
    // link still opens and serves the question and the decline reason word for word (copies kept on the quote,
    // which erasure never touches), and the pipeline's closed reason keeps the decline reason too.
    const s = await agentSetup({ autonomous: true });
    const { token, opportunityId } = await quoted(s);
    await s.t.mutation(api.quotePage.ask, { token, question: "Our gate code is 4512 and the dog Biscuit stays in the yard. Is that OK?" });
    await s.t.mutation(api.quotePage.decline, { token, reason: "My husband just lost his job, so we can't afford it right now." });
    await flush(s.t);
    const customerId = (await s.t.run((ctx) => ctx.db.get(opportunityId)))!.customerId!;
    await s.as.mutation(api.dataRights.eraseCustomer, { companyId: s.companyId, customerId, confirm: "ERASE" });
    const thread = await s.t.run(async (ctx) => (await ctx.db.query("salesMessages").collect()).filter((row) => row.opportunityId === opportunityId));
    expect(thread.every((row) => row.body === "Erased.")).toBe(true);

    const shown = JSON.stringify(await s.t.query(api.quotePage.view, { token }));
    const closedReason = (await s.t.run((ctx) => ctx.db.get(opportunityId)))!.closedReason ?? "";
    expect({
      quotePageShowsQuestion: shown.includes("4512"),
      quotePageShowsDeclineReason: shown.includes("lost his job"),
      pipelineKeepsDeclineReason: closedReason.includes("lost his job"),
    }).toEqual({ quotePageShowsQuestion: false, quotePageShowsDeclineReason: false, pipelineKeepsDeclineReason: false });
  });

  it("offers times again once the booking that held the chosen time is cancelled", async () => {
    // Scenario: the Playbook asks for a $50 deposit. The customer accepts and chooses Tuesday 9 AM; the agent's
    // booking waits for the payment link. The Owner cancels that booking (its hold is released).
    // Expected (quotePage.view: "Times are offered ... after acceptance until the booking holds one"): the page
    // offers times again and the customer can choose one. Before the repair: the cancelled booking still counts, so no
    // times are offered, the page reads the cancelled booking as "We're holding Tuesday at 9:00 AM for you",
    // and choosing a time is refused with "Your booking is already in progress."
    const s = await agentSetup({ autonomous: true });
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.get(s.companyId))!;
      await ctx.db.patch(s.companyId, { sales: { ...row.sales, booking: { agreementRequired: false, deposit: { kind: "fixed", cents: 5000 }, holdMinutes: 120, minimumNoticeHours: 24 } } });
    });
    const { token, opportunityId } = await quoted(s);
    const page = (await s.t.query(api.quotePage.view, { token }))!;
    const chosen = page.times[0];
    await s.t.mutation(api.quotePage.accept, { token, hash: page.quote.hash!, name: "Maria Lopez", startsAt: chosen.startsAt, address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: AREA }, access: "Key under the mat." });
    await flush(s.t);
    const bookingId = (await s.t.run((ctx) => ctx.db.get(opportunityId)))!.bookingId!;
    expect((await s.as.query(api.bookings.get, { companyId: s.companyId, bookingId })).booking.status).not.toBe("confirmed");
    await s.as.mutation(api.bookings.cancel, { companyId: s.companyId, bookingId, reason: "The time no longer works for us." });

    const after = (await s.t.query(api.quotePage.view, { token }))!;
    expect(after.booking).toMatchObject({ status: "cancelled", startsAt: chosen.startsAt });
    // The released time, chosen again.
    const answer = await s.t.mutation(api.quotePage.finish, { token, startsAt: chosen.startsAt });
    expect({ timesOffered: after.times.length > 0, finish: answer.message }).toEqual({ timesOffered: true, finish: "Thanks. We'll confirm your booking shortly." });
  });
});

describe("A client's documents", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("shows the price a visit was booked at, not the engine's price before an approved change", async () => {
    // Scenario: the Owner books a one-time visit and changes the engine's $185.00 to $150.00 ("Returning
    // customer"). The booking confirms and the visit is made at $150.00, which is what is invoiced.
    // Expected: Client › Quotes & Proposals › "Prices visits were booked at" shows $150.00.
    // Before the repair: it shows $185.00 labelled "Priced by the engine", because the stored service quote wins over
    // the visit's own price.
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(as, companyId, homeSpec());
    await dispatchCleaner(as, companyId, "Rosa");
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: "one_time" });
    const { revision } = await as.mutation(api.sales.saveDraft, {
      companyId,
      draftId,
      revision: 0,
      body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "after_service" }, override: { priceCents: 15000, reason: "Returning customer" } },
    });
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const booking = (await as.query(api.bookings.get, { companyId, bookingId })).booking;
    expect(booking).toMatchObject({ status: "confirmed", override: { state: "approved" } });
    const job = (await t.run((ctx) => ctx.db.get(booking.jobId!)))!;
    expect(job.priceCents).toBe(15000);

    const docs = await as.query(api.clientDocuments.proposals, { companyId, customerId });
    expect(docs.quotes.find((row) => row.jobId === job._id)).toMatchObject({ totalCents: 15000 });
  });
});

// ── Hosted signing ───────────────────────────────────────────────────────────────────────────────

const ANSWERS = {
  counterpartySigner: "Dana Whitfield",
  companySigner: "Pat Owner, Owner",
  governingState: "TX",
  serviceName: "Standard clean",
  scopeSummary: "Kitchen, bathrooms, floors and dusting",
  exclusions: "Inside appliances",
  serviceStandard: "Completed checklist and photos",
  frequency: "one time",
  serviceWindow: "weekdays 9 AM to 1 PM",
  visitDurationHours: 3,
  startDate: "2027-03-20",
  pricePerVisitCents: 18000,
  paymentDueDays: 7,
  paymentMethod: "card on file with the payment provider",
  depositCents: 0,
  suppliesBy: "company",
  specialProducts: "None",
  accessMethod: "Lockbox",
  alarmPets: "A friendly dog",
  rescheduleNoticeHours: 24,
  lateCancelFeeCents: 2500,
  lockoutFeeCents: 2500,
  concernWindowHours: 48,
  correctiveRemedy: "A return visit at no charge",
  additionalWorkApproval: "written approval before any extra work",
  damageReportHours: 24,
};

/** A Chicago company's customer agreement, filled, with these signers, approved and sent for Selestial-hosted signing. */
async function sentForSigning(signers: { name: string; email: string }[]) {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Elm Cleaning");
  // An address to send email from, so the signing emails go out (through the mock email service).
  await readyMessaging(t, companyId, "Elm Cleaning");
  await t.run(async (ctx) => {
    const profile = (await ctx.db.query("complianceProfiles").collect()).find((row) => row.companyId === companyId)!;
    await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, emailFromAddress: "hello@elm.example" } });
  });
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
  await as.mutation(api.consent.record, { companyId, recipient: { kind: "customer", id: customerId }, channel: "email", category: "operational", status: "granted", source: "web_form", evidence: "Booking form." });
  const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
  const agreementId = await as.mutation(api.companyAgreements.create, { companyId, docType: "one_time_residential", links: [{ table: "customers", id: customerId }, { table: "properties", id: propertyId }] });
  let detail = await as.query(api.companyAgreements.get, { companyId, agreementId });
  const answered = await as.mutation(api.companyAgreements.answer, { companyId, agreementId, baseVersion: detail.currentVersion, answers: ANSWERS });
  if (!answered.ok) throw new Error(JSON.stringify(answered));
  await as.mutation(api.companyAgreements.setParties, { companyId, agreementId, parties: signers.map((row, i) => ({ role: i === 0 ? "company" : "customer", name: row.name, email: row.email, signer: true, order: i + 1 })) });
  detail = await as.query(api.companyAgreements.get, { companyId, agreementId });
  await as.mutation(api.companyAgreements.approveVersion, { companyId, agreementId, version: detail.currentVersion, hash: detail.version.hash });
  await as.mutation(api.agreementSigning.send, { companyId, agreementId });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  return { t, as, companyId, agreementId };
}

describe("Hosted signing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    delete process.env.SIGNATURE_PROVIDER;
    process.env.EMAIL_PROVIDER = "mock";
    mockEmails.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.EMAIL_PROVIDER;
  });

  it("tells the signer the day their link expires on the company's clock", async () => {
    // Scenario: a Chicago company sends an agreement for signature at 8:30 PM on Monday, March 1, 2027.
    // The request stays open 14 days: until 2027-03-16T02:30Z, which is 9:30 PM on Monday, March 15 in Chicago.
    // Expected: the signing email says "It expires March 15". Before the repair: "It expires March 16", the UTC date, so a
    // signer who waits until the 16th finds the link already expired.
    vi.setSystemTime(Date.UTC(2027, 2, 2, 2, 30));
    await withLinkSecret(async () => {
      const { t } = await sentForSigning([{ name: "Pat Owner", email: "pat@example.com" }, { name: "Dana Whitfield", email: "dana@example.com" }]);
      const request = await t.run(async (ctx) => (await ctx.db.query("agreementSignatureRequests").collect())[0]);
      const localDay = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric" }).format(new Date(request.expiresAt));
      expect(localDay).toBe("March 15");
      const sent = mockEmails.find((row) => row.to === "dana@example.com" && row.subject.startsWith("Please review and sign"));
      expect(sent!.text).toContain("It expires March 15.");
    });
  });

  it("never sends an agreement two signers can't both sign because they share an email address", async () => {
    // Scenario: a couple both sign the cleaning agreement and share one family email; the company signs too.
    // Before: links, emails and signing reports were keyed by address, so the two customers shared one link; once
    // it was used and the company signed, nobody held an open link, and the agreement stayed "partially signed"
    // until it expired. Now: a signer is known by their own address, so sending is refused until each signer has
    // one, with the reason, and nothing is sent.
    vi.setSystemTime(NOW);
    await withLinkSecret(async () => {
      let refused = "";
      try {
        await sentForSigning([
          { name: "Pat Owner", email: "pat@example.com" },
          { name: "Dana Whitfield", email: "home@whitfield.example" },
          { name: "Sam Whitfield", email: "Home@Whitfield.example" },
        ]);
      } catch (error) {
        refused = error instanceof Error ? error.message : String(error);
      }
      expect(refused).toContain("Dana Whitfield and Sam Whitfield have the same email address. Each signer needs their own address to sign.");
      expect(mockEmails.filter((row) => row.subject.startsWith("Please review and sign"))).toHaveLength(0);
    });
  });
});

// ── A subcontractor company's contact ────────────────────────────────────────────────────────────

describe("Subcontractor contact portal", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("does not show the contact the clients' names when they say a worker will be away", async () => {
    // Scenario: Lena works through Bright Crew LLC and has accepted Dana Whitfield's Tuesday visit. Bright Crew's
    // contact opens their portal (which names the service and the street, never the client) and says Lena will
    // be away on Tuesday. Expected (contactPortal.ts: "their upcoming work, and nothing about anyone else"):
    // the clash is described without the client. Before the repair: the answer, shown on the page as "It touches: …",
    // is "standard for Dana Whitfield, Tue, Mar 2 10:00 AM overlaps time away".
    const s = await dispatchSetup(["Lena"]);
    await acceptedJob(s);
    const subcontractorId = await s.as.mutation(api.subcontractors.create, { companyId: s.companyId, name: "Bright Crew LLC", contact: { name: "Ana Ortiz", email: "ana@brightcrew.example" } });
    await s.as.mutation(api.cleanerProfile.changeEngagementType, { companyId: s.companyId, cleanerId: s.cleaners.Lena, engagement: "subcontractor", subcontractorId, reason: "She now works through Bright Crew." });
    const { linkId } = await s.as.mutation(api.portalAccess.inviteContact, { companyId: s.companyId, subcontractorId });
    const token = (await s.as.mutation(api.portalAccess.reveal, { companyId: s.companyId, linkId })).url.split("/c/portal/")[1];

    const view = await s.t.query(api.contactPortal.view, { token, asOf: NOW });
    if (view.state !== "active") throw new Error(view.state);
    expect(view.jobs).toHaveLength(1);
    expect(JSON.stringify(view)).not.toContain("Whitfield");

    const { impact } = await s.t.mutation(api.contactPortal.addTimeAway, { token, cleanerId: s.cleaners.Lena, startsAt: JOB_START - HOUR, endsAt: JOB_END + HOUR, note: "Family matter" });
    expect(impact).toHaveLength(1);
    expect(impact[0]).not.toContain("Whitfield");
  });
});
