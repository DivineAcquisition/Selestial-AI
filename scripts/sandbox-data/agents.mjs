/**
 * Hands each line of agent-inputs.jsonl to the feature that handles that kind of work, once per `source`. What comes
 * back is what the app decided: a line that only refers to held or reference-only records is kept as held or
 * ineligible with the reason, never turned into a made-up task. Nothing here sends anything to anyone.
 */
import { atLocal, plusDays } from "./clock.mjs";
import { wordsOf } from "./core.mjs";
import { cover, places, priced } from "./visits.mjs";

const of = (s, kind) => s.batch.inputs.filter((input) => input.kind === kind);
const dayOf = (s, input) => plusDays(s.day, input.relativeDay);
const KIND = { "Office cleaning": "commercial", "Turnover clean": "short_term_rental" };

// ── Sales ────────────────────────────────────────────────────────────────────────────────────────

export async function sales(s) {
  const inputs = of(s, "sales.inquiry");
  const made = new Map();
  for (const input of inputs) {
    const entry = await s.once(input.source, async () => {
      const { opportunityId } = await s.m("salesInquiries:create", {
        name: input.contact,
        email: input.email,
        kind: KIND[input.service] ?? "residential",
        serviceKey: s.services[input.service].key,
        channel: "email",
        inquiry: `Sample inquiry from ${dayOf(s, input)}: ${input.contact} asked for ${input.service} (${input.frequency}) in ZIP ${input.postalCode}, hoping for ${input.desiredDate}.`,
        clientKey: input.source,
      });
      return { table: "salesOpportunities", id: opportunityId };
    });
    if (entry.id) made.set(input, entry.id);
  }
  await s.io.wait();

  const { crew } = await places(s);
  const served = new Set(crew.flatMap((row) => row.serviceAreas ?? []));
  const homes = (zip, type) => s.batch.rows.properties.find((row) => row.ZIP === zip && s.batch.customers.get(row["Customer ID"])["Customer type"] === type);
  const TYPE = { commercial: "Commercial", short_term_rental: "Short-term rental" };
  const like = (input) => homes(input.postalCode, TYPE[KIND[input.service]] ?? "Residential");
  const bookable = inputs.filter((input) => made.has(input) && served.has(input.postalCode) && like(input));
  const quotable = inputs.filter((input) => made.has(input) && like(input) && input !== bookable[0]);
  const draftFor = async (input, body) => {
    const row = like(input);
    const { opportunity } = await s.q("salesInquiries:opportunity", { opportunityId: made.get(input) });
    const draftId = await s.m("sales:startDraft", { mode: "booking", opportunityId: made.get(input), customerId: opportunity?.customerId, clientKey: input.source });
    // The inquiry gives only a ZIP. The size is that of a sample property in the same ZIP, and the line says it is a sample.
    let { draft } = await s.q("sales:draft", { draftId });
    if (!draft.propertyId) {
      const propertyId = await s.m("sales:addProperty", { draftId, address: { line1: `Sample address ${input.email.split("@")[0].split("-")[1]}`, city: row.City, region: row.State, postalCode: row.ZIP } });
      await s.m("sales:saveDraft", { draftId, revision: draft.revision, propertyId, body: draft.body });
      await s.m("sales:savePropertyDetails", { draftId, details: { squareFeet: Number(row["Square feet"]), ...(row.Bedrooms ? { bedrooms: Number(row.Bedrooms), bathrooms: Number(row.Bathrooms), ...(input.service === "Turnover clean" ? { beds: Number(row.Bedrooms) } : {}) } : {}) } });
      ({ draft } = await s.q("sales:draft", { draftId }));
    }
    const price = await priced(s, { row }, input.service);
    const { revision } = await s.m("sales:saveDraft", { draftId, revision: draft.revision, body: { ...draft.body, service: { key: s.services[input.service].key, input: price.input }, ...body(price) } });
    return { draftId, revision, price };
  };

  // One quote a person can still edit and send.
  if (quotable[0])
    await s.once(`${s.ns}-quote`, async () => {
      const { draftId, revision } = await draftFor(quotable[0], () => ({}));
      const saved = await s.m("sales:saveQuoteFromDraft", { draftId, revision, expiresInDays: 14 });
      return { table: "salesDrafts", id: draftId, why: `A saved, unsent quote for ${quotable[0].source}${saved?.quoteId ? "" : "."}` };
    });
  // One inquiry becomes a booking, the way the office books it: pay after the visit, no links sent.
  if (bookable[0])
    await s.once(`${s.ns}-converted`, async () => {
      const input = bookable[0];
      const price = await priced(s, { row: like(input) }, input.service);
      let slot = null;
      for (let i = 0; i < 21 && !slot; i += 1) {
        const day = plusDays(input.desiredDate, i);
        for (let minute = 8 * 60; minute + price.minutes <= 19 * 60 && !slot; minute += 60) {
          const startsAt = atLocal(day, minute, s.timezone);
          if (startsAt < s.io.now() + 24 * 3_600_000) continue;
          const room = await s.q("sales:capacity", { startsAt, minutes: price.minutes, crew: price.crew });
          if (room.state === "fits" && room.freeCleaners - room.promised >= price.crew) slot = { date: day, arrivalMinute: minute };
        }
      }
      if (!slot) return { outcome: "unsupported", why: "No crew is free in the three weeks after the date asked for." };
      const { draftId, revision } = await draftFor(input, () => ({ schedule: { ...slot, windowMinutes: 60 }, payment: { policy: "after_service" } }));
      const { bookingId } = await s.m("bookings:request", { draftId, revision, sendLinks: false });
      const { booking } = await s.q("bookings:get", { bookingId });
      if (booking.status !== "confirmed") await s.m("bookings:confirmNow", { bookingId });
      return { table: "bookings", id: bookingId, why: `Converted ${input.source}.` };
    });
  await s.io.wait();
}

// ── Recruiter ────────────────────────────────────────────────────────────────────────────────────

const DAYS = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" };

const zipsOf = (s) => [...new Set(s.batch.rows.properties.map((row) => row.ZIP))].sort();

export async function recruiter(s) {
  const inputs = of(s, "recruiter.application");
  const roles = {};
  for (const role of [...new Set(inputs.map((input) => input.role))].sort()) {
    const office = /office/i.test(role);
    const cities = [...new Set(s.batch.rows.properties.map((row) => `${row.City}, ${row.State}`))].sort();
    const zips = zipsOf(s);
    const entry = await s.once(`${s.ns}-role-${office ? "office" : "residential"}`, async () => ({
      table: "hiringNeeds",
      id: await s.m("hiringNeeds:create", {
        title: role,
        location: cities[0],
        coverageAreas: zips,
        openings: 2,
        engagement: "employee",
        responsibilities: office ? "Clean offices after hours to the company's checklist and lock up." : "Clean homes to the company's checklist, arrive on time and report anything unusual at a visit.",
        requiredAvailability: office ? "Weekday evenings." : "At least three weekdays between 8 am and 5 pm.",
        questions: [{ key: "days", kind: "text", label: "Which days can you work?", required: true }],
      }),
    }));
    roles[role] = entry.id;
  }
  // Five for each role fill in the form themselves. The office adds the rest, and Recruiter routes them.
  const applied = new Set(Object.keys(roles).flatMap((role) => inputs.filter((input) => input.role === role).slice(0, 5)));
  const submitted = [];
  for (const input of inputs) {
    const entry = await s.once(input.source, async () => {
      const needId = roles[input.role];
      if (!needId) return { outcome: "failed", why: `The role ${input.role} could not be opened.` };
      if (applied.has(input)) {
        const { applicationId } = await s.m("sandboxSample:applicantForm", { key: input.source, needId, name: input.applicant, email: input.email, answers: applicantAnswers(s, input) });
        return { table: "applications", id: applicationId, why: "Applied through the application form. No link was sent." };
      }
      return { table: "applications", id: await s.m("applications:addManually", { needId, name: input.applicant, email: input.email }) };
    });
    if (entry.id && applied.has(input)) submitted.push({ input, id: entry.id });
  }
  await s.io.wait();
  // One decision made and one waiting: neither tells the applicant anything.
  const reviewable = [];
  for (const row of submitted) {
    const { stage } = await s.q("applications:get", { applicationId: row.id });
    if (["screening", "decision_pending"].includes(stage)) reviewable.push(row);
  }
  if (reviewable[0]) await s.once(`${s.ns}-hiring-decision`, async () => (await s.m("applications:decide", { applicationId: reviewable[0].id, decision: "hold", reason: "Compare with the other applicants for this role before interviewing.", tellApplicant: false }), { table: "applications", id: reviewable[0].id, why: "Held for a decision; the applicant was told nothing." }));
}

/** Answers to the standard questions, from the input alone. The form keeps the ones it asks and drops the rest. */
function applicantAnswers(s, input) {
  const days = input.days.map((day) => DAYS[day]);
  const cities = [...new Set(s.batch.rows.properties.map((row) => `${row.City}, ${row.State}`))].sort();
  const home = cities[Number(input.source.slice(-4)) % cities.length];
  return {
    fullName: input.applicant,
    email: input.email,
    city: home,
    experienceYears: Math.floor(input.experienceMonths / 12),
    experienceSummary: `${input.experienceMonths} months of cleaning work. Sample answer.`,
    availableDays: days,
    hoursPerWeek: days.length * 8,
    serviceAreas: [zipsOf(s)[Number(input.source.slice(-4)) % zipsOf(s).length]],
    "q.days": days.join(", "),
  };
}

// ── Dispatch ─────────────────────────────────────────────────────────────────────────────────────

/**
 * The imported bookings these lines name are held until the Owner releases them, and a held visit is not staffed.
 * Each line is worked on a working visit instead: the first by approving what Dispatch proposed, where it proposed
 * somebody (with live AI off and a model key set it leaves a task), the next few by the office offering it, the last
 * two left for the Owner to cover, and the ones nobody serves left open.
 */
export async function dispatch(s) {
  const inputs = of(s, "dispatch.coverage");
  const open = s.visits.filter((row) => row.kind === "open" && row.id);
  const planned = s.visits.filter((row) => row.kind === "planned" && row.id);
  const waiting = planned.slice(-2);
  const covered = planned.slice(0, -2);
  const work = [...covered.slice(0, inputs.length - waiting.length - open.length), ...waiting, ...open];
  for (const row of covered) {
    await s.once(`${row.key}:crew`, async () => {
      if (row === covered[0]) {
        const pending = (await s.q("approvals:list", { status: "pending" })).filter((one) => one.jobId === row.id || one.proposal?.jobId === row.id || one.about?.id === row.id);
        for (const one of pending) {
          await s.m("approvals:decide", { approvalId: one._id ?? one.id, decision: "approved", note: "Approved for the sample schedule." });
          await s.io.wait();
        }
        const { assignments } = await s.q("jobs:get", { jobId: row.id });
        for (const one of assignments ?? []) if (one.status === "offered") await s.m("assignments:recordAnswer", { assignmentId: one._id ?? one.id, answer: "accepted" });
      }
      const result = await cover(s, row.id);
      return result.covered ? { table: "jobs", id: row.id } : { outcome: "unsupported", table: "jobs", id: row.id, why: result.why };
    });
  }
  await s.io.wait();
  for (const [index, input] of inputs.entries()) {
    await s.once(input.source, async () => {
      const held = s.ids.bookings.get(input.booking);
      const instead = work[index];
      const how = !instead ? "" : open.includes(instead) ? " left open, because nobody ready serves its ZIP" : waiting.includes(instead) ? " left for the Owner to cover" : " covered";
      return { outcome: "held", table: "jobs", id: held.id, why: `The imported booking is held for the Owner's review.${instead ? ` The working visit ${instead.key.slice(s.ns.length + 1)} was handled instead:${how}.` : ""}` };
    });
  }
}

// ── Retention ────────────────────────────────────────────────────────────────────────────────────

export async function retention(s) {
  const recent = s.visits.filter((row) => row.kind === "done" && row.id && row.day >= plusDays(s.day, -14));
  // Everything decided on an earlier run: Retention isn't asked to look through the customers again.
  if (of(s, "retention.review").every((input) => (s.known.get(input.source)?.outcome ?? "failed") !== "failed")) return;
  await s.m("retentionAgent:reconcileNow");
  await s.io.wait();
  const { candidates } = await s.q("retentionAgent:reengagement", { asOf: s.io.now() });
  const plans = new Set(s.batch.rows.recurring.map((row) => row["Customer ID"]));
  const booked = new Set(s.batch.rows.bookings.map((row) => row["Customer ID"]));
  let asked = 0;
  for (const input of of(s, "retention.review")) {
    await s.once(input.source, async () => {
      const id = s.ids.customers.get(input.customer).id;
      const visit = recent.find((row) => row.place.customerId === id);
      if (visit && asked < 4) {
        const made = await s.m("retentionAgent:requestFeedback", { jobId: visit.id });
        asked += 1;
        return { table: "retentionCases", id: made.caseId, why: `A feedback request for the visit on ${visit.day} was prepared (${made.status}).` };
      }
      const listed = candidates.find((row) => row.customerId === id);
      if (listed) return { outcome: "held", table: "customers", id, why: "Listed under Win back. A return offer needs the customer's permission to be contacted, and none is on record." };
      const why = plans.has(input.customer) ? "has a recurring service on file" : booked.has(input.customer) ? "has a visit booked" : "is an active customer, and Retention lists nobody only because time has passed";
      return { outcome: "ineligible", table: "customers", id, why: `Last visit ${input.lastVisit}. The customer ${why}.` };
    });
  }
}

// ── Marketing ────────────────────────────────────────────────────────────────────────────────────

export async function marketing(s) {
  const KINDS = { "Deep clean": "residential_one_time", "Standard clean": "residential_recurring", "Office cleaning": "office", "Turnover clean": "short_term_rental" };
  const WHO = { "Deep clean": "Homeowners getting ready for guests or a season change", "Standard clean": "Busy households who want a regular clean", "Office cleaning": "Office managers of small workplaces", "Turnover clean": "Hosts who need a clean between guests" };
  for (const input of of(s, "marketing.brief")) {
    await s.once(input.source, async () => {
      const goal = /weekday|open/i.test(input.goal) ? "fill_open_dates" : /repeat|recurring/i.test(input.goal) ? "more_recurring" : "promote_service";
      const name = `${input.service} in ${input.city}: ${input.goal.toLowerCase()} (${input.source.slice(-5)})`;
      const before = (await s.q("marketing:campaigns", { view: "all" })).campaigns?.find((row) => row.name === name);
      const made = before ?? (await s.m("marketing:createCampaign", { name, goal, serviceKind: KINDS[input.service], channel: "organic" }));
      const campaignId = made.campaignId ?? made.id ?? made._id ?? made;
      const save = async (stage, value) => {
        const { current } = await s.q("marketing:campaign", { campaignId });
        await s.m("marketing:saveStage", { campaignId, versionId: current.id, revision: current.revision, edit: { stage, value } });
      };
      await save("goal", { goal, serviceKind: KINDS[input.service], serviceKeys: [s.services[input.service].key], why: input.goal });
      await save("audience", { postalCodes: [], cities: [input.city], who: WHO[input.service], exclusions: [] });
      await save("offer", { kind: "fast_quote", headline: `${input.service} in ${input.city}`, terms: "", problem: "Finding a dependable cleaner takes time.", promise: "A clear price before the visit.", proof: [], callToAction: "Ask for a quote" });
      return { table: "marketingCampaigns", id: campaignId };
    });
  }
}

// ── Prospector ───────────────────────────────────────────────────────────────────────────────────

export async function prospector(s) {
  const inputs = of(s, "prospector.target");
  await s.once(`${s.ns}-prospects`, async () => {
    await s.m("prospector:start");
    const name = `Sample targets ${s.ns}`;
    const { campaigns = [] } = (await s.q("prospectorCampaigns:home")) ?? {};
    const before = campaigns.find((row) => row.name === name);
    const made = before ?? (await s.m("prospectorCampaigns:create", { name, source: "upload" }));
    const id = made.id ?? made._id ?? made;
    await s.m("prospectorCampaigns:saveWho", { id, name, source: "upload", targets: ["office"], roles: ["office_manager", "facilities_manager"], places: [...new Set(inputs.map((input) => `${input.city}, ${input.state}`))].sort(), exclusions: [], next: true });
    const result = await s.m("prospectorImports:importRows", { key: `${s.ns}-prospects`, fileName: `${s.ns}_prospects.csv`, dryRun: false, campaignId: id, rows: inputs.map((input) => ({ name: input.business, website: input.domain, city: input.city, state: input.state })) });
    return { table: "prospectorCampaigns", id, why: `${result.kept} of ${result.rows} businesses kept; ${result.duplicates} already on record.` };
  });
  const list = s.known.get(`${s.ns}-prospects`);
  const rows = [];
  for (let page = 0, pages = list?.id ? 1 : 0; page < pages; page += 1) {
    const found = await s.q("prospectorCampaigns:audience", { id: list.id, page });
    pages = found.pages;
    rows.push(...found.rows);
  }
  for (const input of inputs) {
    await s.once(input.source, async () => {
      const row = rows.find((one) => (one.domain ?? one.website ?? "").includes(input.domain) || one.name === input.business);
      if (!row) return { outcome: list?.id ? "reused" : "failed", why: list?.id ? "In the imported list; its business was matched to one already on record." : "The list was not imported." };
      return { table: "prospectorOrganizations", id: row.organizationId ?? row.id ?? row._id, why: "In a draft campaign. No research or outreach was started." };
    });
  }
}

// ── Care ─────────────────────────────────────────────────────────────────────────────────────────

export async function care(s) {
  for (const input of of(s, "care.inbound")) {
    await s.once(input.source, async () => {
      const received = await s.m("sandboxSample:clientMessage", { key: input.source, customerId: s.ids.customers.get(input.customer).id, text: input.text });
      if (!received.taken) return { outcome: "failed", why: received.why };
      return { table: "careMessages", id: received.messageId };
    });
  }
  await s.io.wait();
}

// ── Quality ──────────────────────────────────────────────────────────────────────────────────────

export async function quality(s) {
  const done = s.visits.filter((row) => row.kind === "done" && row.id && row.service === "Standard clean").slice(-4);
  await s.once(`${s.ns}-standard`, async () => {
    const { standardId, id } = await s.m("quality:createDraft", { level: "service", ref: "Standard clean", template: "residential_recurring", name: "Standard clean" });
    await s.m("quality:publish", { standardId: standardId ?? id });
    return { table: "qualityStandards", id: standardId ?? id };
  });
  const review = async (visit) => {
    const { reviewId, result } = await s.m("quality:reviewNow", { jobId: visit.id });
    if (!reviewId) throw new Error(result);
    return reviewId;
  };
  if (done[0])
    await s.once(`${s.ns}-inspection-passed`, async () => {
      const reviewId = await review(done[0]);
      const row = await s.q("quality:review", { reviewId });
      for (const check of row.results.filter((one) => one.outcome === "unverifiable" || one.outcome === "missing")) await s.m("quality:recordCheck", { reviewId, requirementId: check.requirementId, note: "Walked the property with the checklist; it was done." });
      await s.m("quality:decideReview", { reviewId, outcome: "approved", note: "Inspected in person: every item on the standard was met." });
      return { table: "qualityReviews", id: reviewId };
    });
  if (done[1])
    await s.once(`${s.ns}-inspection-issue`, async () => {
      const { caseId } = await s.m("quality:reportConcern", { jobId: done[1].id, words: "The shower glass still had soap marks at the inspection.", origin: "owner_report" });
      const { findingId } = await s.m("quality:addFinding", { caseId, category: "service_miss", statement: "Soap marks were visible on the shower glass at the inspection after the visit.", areas: ["bathroom"] });
      await s.m("quality:proposeCorrectionAction", { caseId, findingIds: [findingId], areas: ["bathroom"], scope: "targeted", minutes: 45, afterPhotos: 2, checklistLabels: ["Clean shower glass"], inspection: true });
      return { table: "qualityCases", id: caseId };
    });
  for (const input of of(s, "quality.review")) {
    await s.once(input.source, async () => {
      const visit = done.slice(2).find((row) => row.place.id === input.property);
      if (visit) return { table: "qualityReviews", id: await review(visit), why: `Reviewed the finished visit on ${visit.day} at the same property.` };
      return { outcome: "ineligible", table: "importedHistory", id: s.ids.history.get(input.visit).id, why: "The visit is reference history from the import. Quality reviews visits worked in Selestial, so it stays read-only." };
    });
  }
}

export const AGENTS = { sales, recruiter, dispatch, retention, marketing, prospector, care, quality };

/** Runs one agent's lines. A line that fails is recorded and the rest go on. */
export async function agents(s, only = Object.keys(AGENTS)) {
  for (const name of only) {
    try {
      await AGENTS[name](s);
    } catch (error) {
      s.log(`${name}: ${wordsOf(error)}`);
      (s.trouble ??= []).push(`${name}: ${wordsOf(error)}`);
      if (error.constructor.name === "Refused") throw error;
    }
  }
}
