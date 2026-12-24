/**
 * The working calendar around the import. Imported schedules stay held for the Owner's review, so these are visits of
 * their own for the same customers: finished ones in this period and the one before, and planned ones for the coming
 * week. Which customer, day, service and crew comes from the batch, the catalog and who is free; the app sets every
 * price and pay amount. None falls on a day the batch already has a visit at that address.
 */
import { atLocal, localDay, localClock, plusDays, weekdayOf } from "./clock.mjs";
import { optedOut } from "./batch.mjs";
import { Refused, wordsOf } from "./core.mjs";

const HOUR = 3_600_000;
/** Days from the anchor. The first six fall in the period before the last thirty days. */
const DONE_PRIOR = [-52, -49, -45, -41, -38, -35];
const DONE_RECENT = [-24, -21, -17, -14, -10, -8, -6, -3, -2, -1];
const PLANNED = [0, 1, 1, 4, 5, 6, 6, 7];
/** Left with no crew on purpose: nobody ready works in these ZIPs, which is why they are open. */
const OPEN = [1, 4, 6];
/** Visits don't all begin at eight: each looks for room from its own hour first. */
const HOURS = [8, 13, 10, 9, 14, 11];
const fromHour = (index, minutes) => [...minutes].sort((a, b) => ((a - HOURS[index % HOURS.length] * 60 + 1440) % 1440) - ((b - HOURS[index % HOURS.length] * 60 + 1440) % 1440));

/** The last weekday on or before a day. */
function weekday(day) {
  let out = day;
  while ([0, 6].includes(weekdayOf(out))) out = plusDays(out, -1);
  return out;
}

export async function places(s) {
  const crew = await s.q("cleaners:list");
  if (!crew.length) throw new Refused("No cleaner is ready to work, so no visit can be covered. Make at least one cleaner ready first.");
  const served = new Set(crew.flatMap((row) => row.serviceAreas ?? []));
  const planned = new Set([...s.batch.rows.bookings, ...s.batch.rows.recurring].map((row) => row["Property ID"]));
  const taken = new Map();
  const take = (property, day) => taken.set(property, [...(taken.get(property) ?? []), day]);
  for (const row of s.batch.rows.history) take(row["Property ID"], row["Completed date"]);
  for (const row of s.batch.rows.bookings) take(row["Property ID"], row["Booking date"]);
  for (const row of s.batch.rows.recurring) take(row["Property ID"], row["Next visit"]);
  const all = s.batch.rows.properties
    .filter((row) => !optedOut(s.batch.customers.get(row["Customer ID"])))
    .map((row) => ({ row, id: row["Property ID"], customerId: s.ids.customers.get(row["Customer ID"])?.id, propertyId: s.ids.properties.get(row["Property ID"])?.id, type: s.batch.customers.get(row["Customer ID"])["Customer type"], held: planned.has(row["Property ID"]) }))
    .filter((row) => row.customerId && row.propertyId);
  return { crew, taken, near: all.filter((row) => served.has(row.row.ZIP)), far: all.filter((row) => !served.has(row.row.ZIP) && !row.held) };
}

export function serviceFor(place, turn) {
  if (place.type === "Commercial") return "Office cleaning";
  if (place.type === "Short-term rental") return "Turnover clean";
  return turn % 4 === 3 ? "Deep clean" : "Standard clean";
}

/** An answer for every question the service must have before it can price a visit, from the property's own row. */
export function answersFor(questions, row) {
  const area = Number(row["Square feet"]);
  const answers = {};
  for (const question of questions) {
    if (!question.required) continue;
    if (question.kind === "number") answers[question.id] = /sq ?ft|size/i.test(question.label) ? area : /bed/i.test(question.label) ? Number(row.Bedrooms) : /restroom|bath/i.test(question.label) ? Number(row.Bathrooms) || Math.max(1, Math.round(area / 1500)) : 0;
    else if (question.kind === "yes_no") answers[question.id] = question.walkthroughIf?.equals === "yes" ? "no" : "yes";
    else if (question.kind === "choice") answers[question.id] = question.options.find((option) => option !== question.walkthroughIf?.equals) ?? "";
    else answers[question.id] = "Not on file. The office confirms it before the visit.";
  }
  return answers;
}

/** What Services charges for this service at this property, and how long it takes. */
export async function priced(s, place, service) {
  const row = place.row;
  s.questions ??= {};
  s.questions[service] ??= (await s.q("services:service", { serviceId: s.services[service].id })).live.spec.questions;
  const rooms = row.Bedrooms ? { bedrooms: Number(row.Bedrooms), bathrooms: Number(row.Bathrooms), ...(service === "Turnover clean" ? { beds: Number(row.Bedrooms) } : {}) } : {};
  const input = { area: Number(row["Square feet"]), ...rooms, answers: answersFor(s.questions[service], row) };
  const { quote } = await s.q("services:quote", { serviceId: s.services[service].id, input, from: "live" });
  if (quote.totalCents === null || !["firm", "estimate"].includes(quote.outcome)) throw new Error(`${service} has no price for this property: ${quote.reasons.join(" ")}`);
  return { input, cents: quote.totalCents, minutes: Math.ceil(quote.time.elapsedMinutes / 15) * 15, crew: quote.time.crewSize };
}

export const visitArgs = (s, place, service, price, startsAt) => ({ customerId: place.customerId, propertyId: place.propertyId, serviceId: s.services[service].key, quoteInput: price.input, expectedTotalCents: price.cents, startsAt, endsAt: startsAt + price.minutes * 60_000, requiredCrew: price.crew });

/** Who could have worked those hours, by their usual week. The backend still refuses anyone who was on another visit. */
function freeCrews(crew, weeks, zip, startsAt, endsAt, timezone, size) {
  const from = localClock(startsAt, timezone);
  const until = from + (endsAt - startsAt) / 60_000;
  const day = weekdayOf(localDay(startsAt, timezone));
  const able = crew.filter((row) => (row.serviceAreas ?? []).includes(zip) && row.pay && weeks.get(row._id).some((w) => w.weekday === day && w.startMinute <= from && w.endMinute >= until));
  return able.length < size ? [] : able.map((_, i) => Array.from({ length: size }, (_, k) => able[(i + k) % able.length]._id));
}

export async function visits(s) {
  const { crew, taken, near, far } = await places(s);
  if (!near.length) throw new Refused("No sample address is in a ZIP a ready cleaner serves.");
  const weeks = new Map();
  for (const row of crew) weeks.set(row._id, (await s.q("availability:forCleaner", { cleanerId: row._id, from: s.io.now() })).windows);
  const out = [];
  const clear = (place, day, gap) => (taken.get(place.id) ?? []).every((other) => Math.abs(Date.parse(other) - Date.parse(day)) >= gap * 86_400_000);
  const take = (place, day) => taken.set(place.id, [...(taken.get(place.id) ?? []), day]);
  let turn = 0;
  const pick = (pool, day, gap) => {
    for (let i = 0; i < pool.length; i += 1) {
      const place = pool[(turn + i) % pool.length];
      if (!clear(place, day, gap)) continue;
      turn += i + 1;
      take(place, day);
      return place;
    }
    return null;
  };

  for (const [index, offset] of [...DONE_PRIOR, ...DONE_RECENT].entries()) {
    const day = weekday(plusDays(s.day, offset));
    const place = pick(near, day, 2);
    if (!place) continue;
    const service = serviceFor(place, index);
    const key = `${s.ns}-done:${offset}`;
    const entry = await s.once(key, async () => {
      const price = await priced(s, place, service);
      let last = "No cleaner's usual hours fit.";
      for (const minute of fromHour(index, [8 * 60, 9 * 60, 10 * 60 + 30, 13 * 60, 15 * 60])) {
        const startsAt = atLocal(day, minute, s.timezone);
        for (const cleanerIds of freeCrews(crew, weeks, place.row.ZIP, startsAt, startsAt + price.minutes * 60_000, s.timezone, price.crew)) {
          try {
            // The latest two stay open for the Owner's review, as a visit does when its crew has just finished.
            const made = await s.m("sandboxSample:visit", { key, visit: visitArgs(s, place, service, price, startsAt), done: { cleanerIds, reviewed: offset < -2 } });
            return { table: "jobs", id: made.jobId };
          } catch (error) {
            last = wordsOf(error);
            if (!/was on another visit/.test(last)) throw error;
          }
        }
      }
      return { outcome: "unsupported", why: last };
    });
    out.push({ ...entry, kind: "done", day, place, service });
  }

  const plan = async (key, day, place, service, kind, index) => {
    const entry = await s.once(key, async () => {
      const price = await priced(s, place, service);
      let startsAt = null;
      const minutes = Array.from({ length: 24 }, (_, i) => 8 * 60 + i * 30).filter((minute) => minute + price.minutes <= 20 * 60);
      for (const minute of fromHour(index, minutes)) {
        if (startsAt !== null) break;
        const at = atLocal(day, minute, s.timezone);
        if (at < s.io.now() + 2 * HOUR) continue;
        const room = kind === "open" ? { state: "fits", freeCleaners: price.crew } : await s.q("sales:capacity", { startsAt: at, minutes: price.minutes, crew: price.crew });
        if (room.state === "fits" && room.freeCleaners - (room.promised ?? 0) >= price.crew) startsAt = at;
      }
      if (startsAt === null) return { outcome: "unsupported", why: `No crew of ${price.crew} is free on ${day}.` };
      const made = await s.m("sandboxSample:visit", { key, visit: visitArgs(s, place, service, price, startsAt) });
      return { table: "jobs", id: made.jobId };
    });
    out.push({ ...entry, kind, day, place, service });
  };
  const free = [...near.filter((row) => !row.held), ...near.filter((row) => row.held)];
  turn = 0;
  for (const [index, offset] of PLANNED.entries()) {
    const day = plusDays(s.day, offset);
    const place = pick(free, day, 3);
    if (place) await plan(`${s.ns}-planned:${offset}:${index}`, day, place, serviceFor(place, index), "planned", index);
  }
  turn = 0;
  for (const [index, offset] of OPEN.entries()) {
    const day = plusDays(s.day, offset);
    const pool = index === 1 ? far.filter((row) => row.type === "Short-term rental") : far;
    const place = pick(pool.length ? pool : far, day, 3);
    if (place) await plan(`${s.ns}-open:${offset}:${index}`, day, place, serviceFor(place, index), "open", index);
  }
  await s.io.wait();
  s.visits = out;
  return out;
}

/** Offers a visit to the best people Dispatch ranks for it, and records that they said yes. */
export async function cover(s, jobId) {
  for (;;) {
    const view = await s.q("dispatch:candidates", { jobId });
    if (view.coverage === "covered" || view.coverage === "accepted" || view.staffing?.open === 0) return { covered: true, view };
    const next = view.candidates.find((row) => row.pay);
    if (!next) return { covered: false, view, why: view.excluded[0]?.reason ?? "Dispatch found nobody for it." };
    const { job } = await s.q("jobs:get", { jobId });
    const assignmentId = await s.m("assignments:offer", { jobId, cleanerId: next.cleanerId, payCents: next.pay.payCents, respondBy: Math.min(job.startsAt, s.io.now() + 12 * HOUR) });
    await s.m("assignments:recordAnswer", { assignmentId, answer: "accepted" });
  }
}
