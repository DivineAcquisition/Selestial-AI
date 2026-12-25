/**
 * The rest of the working week: a recurring client, a cancelled visit, an inspection on the calendar, invoice drafts
 * and the crew's pay as Finance works it out. No money is recorded as received and nobody is paid.
 */
import { atLocal, plusDays, weekdayOf } from "./clock.mjs";
import { cover, places, priced, serviceFor, visitArgs } from "./visits.mjs";

const HOUR = 3_600_000;

export async function ops(s) {
  const { crew, near } = await places(s);
  const used = new Set(s.visits.map((row) => row.place.id));
  const spare = near.filter((row) => !used.has(row.id));
  const homes = [...spare, ...near].filter((row) => row.type === "Residential");
  const next = (day) => (weekdayOf(day) === 0 ? plusDays(day, 1) : weekdayOf(day) === 6 ? plusDays(day, 2) : day);

  // A client on a plan, started today: its first visits are made by the plan itself.
  await s.once(`${s.ns}-recurring`, async () => {
    const place = homes[0];
    if (!place) return { outcome: "unsupported", why: "No sample home is in a ZIP a ready cleaner serves." };
    const price = await priced(s, place, "Standard clean");
    const made = await s.m("servicePlans:create", { customerId: place.customerId, propertyId: place.propertyId, serviceId: s.services["Standard clean"].id, kind: "recurring", cadence: "every_14_days", startsOn: next(plusDays(s.day, 5)), startTime: "13:00", arrivalWindowMinutes: 60, quoteInput: price.input, start: true });
    return { table: "servicePlans", id: made?.planId ?? made };
  });

  // Booked, then called off by the customer.
  await s.once(`${s.ns}-cancelled`, async () => {
    const place = near.filter((row) => row.type === "Commercial")[0] ?? homes[1];
    const service = serviceFor(place, 0);
    const price = await priced(s, place, service);
    const { jobId } = await s.m("sandboxSample:visit", { key: `${s.ns}-cancelled:visit`, visit: visitArgs(s, place, service, price, atLocal(next(plusDays(s.day, 9)), 13 * 60, s.timezone)) });
    await s.m("jobs:cancel", { jobId, reason: "The customer asked to skip this visit." });
    return { table: "jobs", id: jobId };
  });

  // Somebody from the office looks in on a covered visit.
  await s.once(`${s.ns}-inspection`, async () => {
    const visit = s.visits.find((row) => row.kind === "planned" && row.id && row.day > s.day);
    if (!visit) return { outcome: "unsupported", why: "No planned visit to inspect." };
    const { job } = await s.q("jobs:get", { jobId: visit.id });
    const { owner } = await s.io.query("sandboxSample:target", { companyId: s.companyId });
    const id = await s.m("calendarEvents:create", { kind: "inspection", title: `Inspection: ${visit.service}`, startsAt: job.endsAt, endsAt: job.endsAt + HOUR / 2, memberIds: [owner], cleanerIds: [], jobId: visit.id, clientKey: `${s.ns}-inspection` });
    return { table: "calendarEvents", id };
  });

  const done = s.visits.filter((row) => row.kind === "done" && row.id);
  for (const visit of done.slice(-6, -3)) {
    await s.once(`${visit.key}:invoice`, async () => ({ table: "invoices", id: (await s.m("finance:createInvoice", { jobId: visit.id })).invoiceId, why: "A draft. Nobody was sent it." }));
  }
  await s.m("teamPay:refresh");
  await s.io.wait();
  s.crew = crew;
}

/**
 * One more day of ordinary work, once per local day: an inquiry, a visit with its crew, one left for Dispatch, and a
 * customer's message. Sample visits whose time has passed are closed. Everything from before stays as it is.
 */
export async function day(s, today) {
  const turn = Math.round((Date.parse(today) - Date.parse(s.day)) / 86_400_000);
  if (turn < 1) return { day: today, why: `The first load already covers ${s.day}. Add a day from ${plusDays(s.day, 1)} on.` };
  const key = (what) => `${s.ns}-day:${today}:${what}`;
  const { near, far } = await places(s);
  const made = [];

  // Visits this loader booked that have been and gone, with a crew: worked, and closed by the office.
  for (const entry of [...s.known.values()]) {
    if (entry.table !== "jobs" || !/-(planned|day):/.test(entry.key) || /:crew$|:closed$/.test(entry.key) || !entry.id) continue;
    const { job, assignments } = await s.q("jobs:get", { jobId: entry.id });
    if (job.endsAt > s.io.now() || job.status !== "scheduled" || !assignments.some((row) => row.status === "accepted")) continue;
    made.push(await s.once(`${entry.key}:closed`, async () => {
      await s.m("jobs:start", { jobId: entry.id });
      await s.m("jobs:closeWithoutReview", { jobId: entry.id, reason: "A sample visit whose time has passed. No crew worked it." });
      return { table: "jobs", id: entry.id };
    }));
  }

  const from = Date.parse(today) - 86_400_000;
  const booked = new Set((await s.q("jobs:list", { from, to: from + 15 * 86_400_000 })).map((row) => (row.job ?? row).propertyId));
  const pick = (pool) => {
    const free = pool.filter((row) => !booked.has(row.propertyId));
    const place = free[(turn * 7) % (free.length || 1)];
    if (place) booked.add(place.propertyId);
    return place;
  };
  const book = async (what, place, offset, staffed) => {
    if (!place) return;
    const service = serviceFor(place, turn);
    made.push(await s.once(key(what), async () => {
      const price = await priced(s, place, service);
      for (let ahead = offset; ahead < offset + 7; ahead += 1) {
        for (let minute = 8 * 60; minute + price.minutes <= 18 * 60; minute += 60) {
          const startsAt = atLocal(plusDays(today, ahead), minute, s.timezone);
          if (staffed) {
            const room = await s.q("sales:capacity", { startsAt, minutes: price.minutes, crew: price.crew });
            if (room.state !== "fits" || room.freeCleaners - room.promised < price.crew) continue;
          }
          const { jobId } = await s.m("sandboxSample:visit", { key: key(what), visit: visitArgs(s, place, service, price, startsAt) });
          if (staffed) {
            await s.io.wait();
            await cover(s, jobId);
          }
          return { table: "jobs", id: jobId };
        }
      }
      return { outcome: "unsupported", why: "No crew is free that week." };
    }));
  };
  await book("covered", pick(near), 2, true);
  await book("open", pick(far), 3, false);

  const inquiries = s.batch.inputs.filter((input) => input.kind === "sales.inquiry");
  const asked = inquiries[turn % inquiries.length];
  made.push(await s.once(key("inquiry"), async () => {
    const local = asked.email.split("@")[0];
    const { opportunityId } = await s.m("salesInquiries:create", { name: asked.contact, email: `${local}-${today.replaceAll("-", "")}@example.invalid`, kind: { "Office cleaning": "commercial", "Turnover clean": "short_term_rental" }[asked.service] ?? "residential", serviceKey: s.services[asked.service].key, channel: "email", inquiry: `Sample inquiry from ${today}: ${asked.contact} asked for ${asked.service} (${asked.frequency}) in ZIP ${asked.postalCode}.`, clientKey: key("inquiry") });
    return { table: "salesOpportunities", id: opportunityId };
  }));
  const messages = s.batch.inputs.filter((input) => input.kind === "care.inbound");
  const wrote = messages[turn % messages.length];
  made.push(await s.once(key("message"), async () => {
    const received = await s.m("sandboxSample:clientMessage", { key: key("message"), customerId: s.ids.customers.get(wrote.customer).id, text: wrote.text });
    return received.taken ? { table: "careMessages", id: received.messageId } : { outcome: "failed", why: received.why };
  }));
  await s.io.wait();
  await s.m("teamPay:refresh");
  return { day: today, made };
}
