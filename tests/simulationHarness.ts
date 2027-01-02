/**
 * A cleaning company's whole working week, for convex/companySimulations.test.ts (docs/launch/ENTERPRISE_READINESS.md,
 * "Simulated companies"). The Owner, the office, cleaners and clients do what they do through the functions their screens
 * call; the links come from the texts that were sent. Everything is made up, and Stripe, Autumn, the texting service and
 * the AI models are stand-ins: nothing leaves the machine.
 *
 * Convex's functions run one at a time here. "At once" means the calls are made together, so a later one sees what an
 * earlier one wrote; two calls really overlapping is Convex's own to settle, and isn't shown here.
 */
import { expect, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Doc, Id, TableNames } from "../convex/_generated/dataModel";
import { payToken } from "../convex/lib/finance/payLinks";
import { signForTests } from "../convex/lib/finance/stripe";
import { mockOutbox, setMockOutage } from "../convex/lib/messaging/provider";
import schema from "../convex/schema";
import { BOOKING_ENV, bookingCompany, cleanSpec, connectStripe, type BookingCompany } from "./bookingHarness";
import type { fakeStripe } from "./fakeStripe";
import { dispatchCleaner, HOUR, NOW, readyMessaging, type T } from "./harness";
import { billing } from "./setupBilling";

export const DAY = 24 * HOUR;
export const MINUTE = 60_000;

/** What one company sells and how much of it, in a week. The money a year is visits × price × 52. */
export type Workload = {
  name: string;
  handle: string;
  /** About what the workload comes to in a year, in dollars. */
  revenue: number;
  priceCents: number;
  cleaners: number;
  /** Visits in the week, by kind of work. Recurring homes are weekly plans that book themselves. */
  recurring: number;
  oneTime: number;
  rentals: number;
  offices: number;
};

export const WORKLOADS = {
  startup: { name: "Fresh Start Cleaning", handle: "fresh-start", revenue: 55_000, priceCents: 15_000, cleaners: 2, recurring: 2, oneTime: 4, rentals: 1, offices: 0 },
  quarterMillion: { name: "Maple Street Maids", handle: "maple-street", revenue: 250_000, priceCents: 16_500, cleaners: 5, recurring: 17, oneTime: 7, rentals: 3, offices: 2 },
  halfMillion: { name: "Harbor Home Care", handle: "harbor-home", revenue: 500_000, priceCents: 17_000, cleaners: 10, recurring: 32, oneTime: 10, rentals: 9, offices: 6 },
  million: { name: "Cityline Cleaning", handle: "cityline", revenue: 1_000_000, priceCents: 18_500, cleaners: 18, recurring: 58, oneTime: 18, rentals: 18, offices: 10 },
  /** Offices only, on monthly contracts: its shifts come from the contracts, so no visits are listed here. */
  commercial: { name: "Summit Building Services", handle: "summit-building", revenue: 403_000, priceCents: 20_000, cleaners: 18, recurring: 0, oneTime: 0, rentals: 0, offices: 0 },
} satisfies Record<string, Workload>;

export const WEBHOOK = BOOKING_ENV.STRIPE_CONNECT_WEBHOOK_SECRET!;
export type Simulation = Awaited<ReturnType<typeof open>>;
type Place = { customerId: Id<"customers">; propertyId: Id<"properties">; phone: string; kind: "home" | "short_term_rental" | "commercial" };

/** Runs what is due now and in the next few seconds. */
export async function soon(t: T, rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    vi.advanceTimersByTime(20);
    await t.finishInProgressScheduledFunctions();
  }
}

/** The jobs a deployment runs every few minutes that a visit, a message, a payment or an AI answer depends on. */
export async function everyFewMinutes(t: T) {
  for (const job of [internal.messaging.sweepStuck, internal.messaging.sweepWaiting, internal.dispatch.sweep, internal.assignments.expireDue, internal.dispatchOps.monitor, internal.bookingOps.sweep, internal.messagingBilling.sweep, internal.clientCareWork.sweep, internal.qualityWork.sweep, internal.retentionWork.sweep, internal.salesAgent.sweep, internal.billing.sweep, internal.stuckWork.sweep]) {
    await t.mutation(job as typeof internal.stuckWork.sweep, {});
    await soon(t, 1);
  }
  await t.mutation(internal.financeStripe.reconcile, {});
  await soon(t, 4);
}

/** `ms` go by, with the sweeps every ten minutes of it, and what people do `meanwhile`. */
export async function pass(t: T, ms: number, every = 10 * MINUTE, meanwhile?: () => Promise<unknown>) {
  for (let left = ms; left > 0; left -= every) {
    vi.advanceTimersByTime(Math.min(left, every));
    await soon(t, 2);
    await everyFewMinutes(t);
    await meanwhile?.();
  }
}

/** Moves the clock to a moment that is still ahead. */
export async function until(t: T, at: number) {
  if (at > Date.now()) vi.advanceTimersByTime(at - Date.now());
  await soon(t, 4);
}

/** Cleaners paid by the hour rather than half of each visit, and the company's plan. */
type Pay = { hourlyCents?: number; plan?: "operate" | "expand" };

/** The company as its Owner leaves it after setting up: selling, taking cards, texting, its crew ready and Dispatch allowed to fill visits. */
export async function open(t: T, stripe: ReturnType<typeof fakeStripe>, load: Workload, index = 0, credits = 1000, { plan = "operate", ...pay }: Pay = {}) {
  const spec = cleanSpec({ addOns: [], pricing: { method: "fixed", amountCents: load.priceCents, laborMinutes: 120 } });
  const c: BookingCompany = await bookingCompany(t, { owner: `owner-${load.handle}`, account: `${load.name} LLC`, name: load.name, handle: load.handle, color: "#1f5fbf", phone: "(617) 555-0100", spec, cleaners: 0, everyDay: true });
  const { as, companyId } = c;
  billing.seed(companyId, { plan, grant: credits });
  await t.action(internal.billing.syncCompany, { companyId });
  const smsNumber = await readyMessaging(t, companyId, load.name);
  const accountId = await connectStripe(c, stripe, () => soon(t, 6));
  const crew: { cleanerId: Id<"cleaners">; phone: string }[] = [];
  for (let i = 0; i < load.cleaners; i += 1) {
    const cleanerId = await dispatchCleaner(as, companyId, `Cleaner ${load.handle} ${i + 1}`, { areas: ["02108", "02109", "02111"], ...pay });
    await as.mutation(api.availability.setWeek, { companyId, cleanerId, windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 7 * 60, endMinute: pay.hourlyCents ? 24 * 60 : 20 * 60 })) });
    const phone = `+1617${String(300 + index)}${String(1100 + i)}`;
    await as.mutation(api.cleaners.update, { companyId, cleanerId, phone });
    crew.push({ cleanerId, phone });
  }
  for (const action of ["dispatch.request_acceptance", "dispatch.send_replacement_offer", "dispatch.run_backup_coverage", "dispatch.send_reminder"]) await as.mutation(api.permissions.set, { companyId, action, level: "execute" });
  const service = await t.run(async (ctx) => (await ctx.db.query("services").collect()).find((row) => row.companyId === companyId)!);

  let clients = 0;
  const client = async (kind: Place["kind"], name: string): Promise<Place> => {
    clients += 1;
    const phone = `+1857${String(300 + index)}${String(2100 + clients)}`;
    const customerId = await as.mutation(api.customers.create, { companyId, name, kind: kind === "home" ? "home" : kind, phone, email: `client-${clients}@${load.handle}.example` } as never);
    await as.mutation(api.consent.record, { companyId, recipient: { kind: "customer", id: customerId }, channel: "sms", category: "operational", status: "granted", source: "web_form", evidence: "Booking form." });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind, address: { line1: `${clients} Beacon St`, city: "Boston", region: "MA", postalCode: "02108" } } as never);
    return { customerId, propertyId, phone, kind };
  };

  const rows = async <N extends TableNames>(table: N): Promise<Doc<N>[]> => (await t.run((ctx) => ctx.db.query(table).collect())).filter((row) => (row as { companyId?: unknown }).companyId === companyId) as Doc<N>[];
  const jobTokens = new Map<string, string>();
  const tried = new Set<string>();
  let keys = 0;
  const s = {
    credits, t, stripe, load, c, as, companyId, smsNumber, accountId, crew, service, client, rows, jobTokens,
    key: (what: string) => `${what}-${load.handle}-${String((keys += 1)).padStart(5, "0")}`,
    places: [] as Place[],
    /** A text from a phone to the company, as the texting service delivers it. */
    text: (from: string, body: string) => t.mutation(internal.inbound.telnyx, { eventId: `evt-${load.handle}-${(keys += 1)}`, to: smsNumber, from, body, receivedAt: Date.now() }),
    /** Every cleaner opens the offers on their phone and answers. `decline`: the ones who say no, by how many offers were answered so far. */
    async answerOffers(decline: (n: number) => boolean = () => false) {
      let accepted = 0;
      for (const text of [...mockOutbox]) {
        if (text.result !== "accepted" || !crew.some((row) => text.to.endsWith(row.phone.slice(-10)))) continue;
        const token = /\/c\/offer\/([A-Za-z0-9_.-]+)/.exec(text.body)?.[1];
        if (!token || tried.has(token)) continue;
        tried.add(token);
        const offer = await t.query(api.links.offer, { token }).catch(() => null);
        if (!offer || offer.state !== "open") continue;
        if (decline(tried.size)) {
          await t.mutation(api.links.declineOffer, { token });
          continue;
        }
        const answer = await t.mutation(api.links.acceptOffer, { token });
        if (answer.jobToken) {
          const { link } = (await t.run(async (ctx) => ({ link: (await ctx.db.query("actionLinks").collect()).filter((row) => row.companyId === companyId && row.purpose === "job").at(-1) })))!;
          jobTokens.set(link!.assignmentId, answer.jobToken);
          accepted += 1;
        }
      }
      await soon(t, 4);
      return accepted;
    },
    /** Keeps Dispatch and the cleaners going until nothing more is being asked. Texts leave at most 60 a minute, so minutes pass. */
    async staff(decline?: (n: number) => boolean) {
      for (let i = 0; i < 12; i += 1) {
        vi.advanceTimersByTime(MINUTE);
        await soon(t, 4);
        const answered = await s.answerOffers(decline);
        await t.mutation(internal.dispatch.sweep, {});
        await soon(t, 4);
        if (!answered && i > 1) return;
      }
    },
    /** The texting service stops taking texts, or takes them again. */
    outage: (down: boolean) => setMockOutage(down),
    visits: async () => (await rows("jobs")).sort((a, b) => a.startsAt - b.startsAt),
    accepted: async () => (await rows("assignments")).filter((row) => row.status === "accepted"),
    /** The cleaner's visit, from the door to "done". */
    async clean(assignment: Doc<"assignments">, job: Doc<"jobs">, options: { incomplete?: string } = {}) {
      const token = jobTokens.get(assignment._id);
      if (!token) throw new Error("the cleaner has no link to this visit");
      vi.setSystemTime(Math.max(Date.now(), job.startsAt + 2 * MINUTE));
      await t.mutation(api.links.checkInJob, { token });
      const list = (await t.query(api.links.job, { token, asOf: Date.now() } as never)).detail!.checklist;
      for (const item of list) if (!item.requiresPhoto) await t.mutation(api.links.setChecklistItem, { token, itemId: item.id, state: "done" });
      await t.mutation(api.links.submitJob, { token, incomplete: Boolean(options.incomplete), ...(options.incomplete ? { note: options.incomplete } : {}) } as never);
    },
    /** The office reviews the visit and closes it. */
    async close(jobId: Id<"jobs">) {
      for (const report of (await rows("jobReports")).filter((row) => row.jobId === jobId && row.status === "awaiting_decision")) await as.mutation(api.dispatchOps.decideReport, { companyId, reportId: report._id, decision: "acknowledged" });
      await as.mutation(api.jobs.reviewCompletion, { companyId, jobId, decision: "close" });
    },
    /** The Owner bills the visit, twice over, as a double press does: it is one invoice. */
    async bill(jobId: Id<"jobs">) {
      const made = await as.mutation(api.finance.createInvoice, { companyId, jobId });
      const again = await as.mutation(api.finance.createInvoice, { companyId, jobId });
      expect(again).toEqual({ invoiceId: made.invoiceId, existing: true });
      const invoice = (await t.run((ctx) => ctx.db.get(made.invoiceId)))!;
      if (invoice.status === "draft") await as.mutation(api.finance.issueInvoice, { companyId, invoiceId: invoice._id, revision: invoice.revision, dueDate: null });
      return made.invoiceId;
    },
    /** The client opens the pay link and pays. Returns the payment and Stripe's record of it, before it settles. */
    async startPaying(invoiceId: Id<"invoices">) {
      const invoice = (await t.run((ctx) => ctx.db.get(invoiceId)))!;
      const token = (await payToken(invoice))!;
      const started = await t.mutation(api.pay.start, { token, amountCents: invoice.totals.balanceCents, tipCents: 0, clientKey: s.key("pay") });
      if (!started.paymentId) throw new Error(JSON.stringify(started));
      await soon(t, 4);
      const intent = stripe.intentsFor(started.paymentId)[0];
      return { paymentId: started.paymentId, intent };
    },
    /** Stripe's signed notice about a payment, as many times as Stripe sends it. */
    async notice(intentId: string, type = "payment_intent.succeeded", times = 1) {
      const body = JSON.stringify({ id: `evt_${intentId}_${type}`, type, account: accountId, livemode: false, data: { object: { id: intentId, object: "payment_intent" } } });
      for (let i = 0; i < times; i += 1) {
        const reply = await t.fetch("/webhooks/stripe", { method: "POST", headers: { "content-type": "application/json", "stripe-signature": await signForTests(WEBHOOK, body, Math.floor(Date.now() / 1000)) }, body });
        expect(reply.status).toBe(200);
      }
      await soon(t, 4);
    },
  };
  return s;
}

/** The week's visits: three start times a day, Tuesday to Saturday, and as many at one time as there are cleaners free for it. */
export async function fillWeek(s: Simulation) {
  const { load, as, companyId } = s;
  const total = load.recurring + load.oneTime + load.rentals + load.offices;
  const starts = [9, 12, 15];
  const slot = (i: number) => {
    const at = i % (5 * starts.length);
    return NOW + Math.floor(at / starts.length) * DAY + DAY - 6 * HOUR + starts[at % starts.length]! * HOUR;
  };
  for (let i = 0; i < total; i += 1) {
    const kind = i < load.recurring + load.oneTime ? "home" : i < load.recurring + load.oneTime + load.rentals ? "short_term_rental" : "commercial";
    const place = await s.client(kind, `${kind === "home" ? "Home" : kind === "commercial" ? "Office" : "Rental"} client ${i + 1}`);
    s.places.push(place);
    const startsAt = slot(i);
    if (i < load.recurring) {
      const local = new Date(startsAt - 6 * HOUR).toISOString();
      const made = await as.mutation(api.servicePlans.create, { companyId, customerId: place.customerId, propertyId: place.propertyId, serviceId: s.service._id, kind: "recurring", cadence: "every_7_days", startsOn: local.slice(0, 10), startTime: local.slice(11, 16), arrivalWindowMinutes: 30, quoteInput: {}, start: true } as never);
      expect((made as { problems: unknown[] }).problems).toEqual([]);
    } else {
      await as.mutation(api.jobs.create, { companyId, customerId: place.customerId, propertyId: place.propertyId, serviceType: kind === "home" ? "Standard clean" : kind === "commercial" ? "Office cleaning" : "Turnover", scope: "As agreed", startsAt, endsAt: startsAt + 2 * HOUR, priceCents: load.priceCents });
    }
    if (i % 10 === 9) await soon(s.t, 2);
  }
  await soon(s.t, 6);
}

// ── What must be true afterwards, whatever happened ─────────────────────────────────────────────────────

/** Work that is being done right now, in any table. None of it may still be there once time has passed and the sweeps have run. */
const BUSY = new Set(["running", "working", "reading", "checking", "processing", "generating", "answering", "writing", "sending", "reserving", "reserved", "starting", "connecting", "building", "preparing", "submitting", "queued", "claimed", "drawing", "rendering", "creating", "unknown", "asked"]);

/** Where "pending" and "waiting" are a machine's to end. Elsewhere they wait for a person: an approval, an invitation, a client's answer. */
const ALSO_BUSY: Record<string, string[]> = {
  "numberSearches.status": ["pending"],
  "billingCardChecks.status": ["pending", "releasing"],
  "agreementFiles.extraction.state": ["pending"],
  "expenseReceipts.reading.state": ["pending"],
  "bookings.handoff.state": ["pending"],
  "aiExecutions.state": ["pending"],
  "messagingCharges.state": ["pending"],
  "metaEvents.status": ["pending", "retry"],
  "webhookDeliveries.status": ["pending"],
  "trustRequests.notify.state": ["pending"],
};
/** Lists that keep what something went through before. */
const PAST = new Set(["history", "log", "events", "attempts"]);

/** Everything in any table that says it is under way, however deep it says it: "table.field=value". */
export async function underway(t: T, companyId?: Id<"companies">): Promise<string[]> {
  const found = new Set<string>();
  const walk = (value: unknown, path: string) => {
    if (Array.isArray(value)) for (const item of value) walk(item, `${path}[]`);
    else if (value && typeof value === "object")
      for (const [name, item] of Object.entries(value)) {
        const at = `${path}.${name}`;
        if (PAST.has(name)) continue;
        if (typeof item !== "string") walk(item, at);
        else if (/^(status|state|phase|processing)$/.test(name) && (BUSY.has(item) || ALSO_BUSY[at]?.includes(item))) found.add(`${at}=${item}`);
      }
  };
  for (const table of Object.keys(schema.tables) as TableNames[])
    for (const row of (await t.run((ctx) => ctx.db.query(table).collect())) as Record<string, unknown>[]) if (!companyId || row.companyId === companyId) walk(row, table);
  return [...found].sort();
}

/** Every id in a company's rows that points at another company's row: "table.field -> other table". */
export async function strays(t: T): Promise<string[]> {
  const owner = new Map<string, unknown>();
  const all: [string, Record<string, unknown>][] = [];
  for (const table of Object.keys(schema.tables) as TableNames[]) {
    for (const row of (await t.run((ctx) => ctx.db.query(table).collect())) as Record<string, unknown>[]) {
      if (row.companyId !== undefined) owner.set(row._id as string, row.companyId);
      all.push([table, row]);
    }
  }
  const found = new Set<string>();
  const walk = (value: unknown, path: string, mine: unknown) => {
    if (typeof value === "string") {
      const theirs = owner.get(value);
      if (theirs !== undefined && theirs !== mine) found.add(path);
    } else if (Array.isArray(value)) for (const item of value) walk(item, `${path}[]`, mine);
    else if (value && typeof value === "object") for (const [name, item] of Object.entries(value)) walk(item, `${path}.${name}`, mine);
  };
  for (const [table, row] of all) if (row.companyId !== undefined) walk(Object.fromEntries(Object.entries(row).filter(([name]) => name !== "_id")), table, row.companyId);
  return [...found].sort();
}

/** The books, the schedule and the messages agree with each other and with the stand-ins for Stripe, Autumn and the texting service. */
export async function reconcile(s: Simulation) {
  const [jobs, assignments, invoices, payments, messages, executions, customers] = await Promise.all([s.rows("jobs"), s.rows("assignments"), s.rows("invoices"), s.rows("payments"), s.rows("messages"), s.rows("aiExecutions"), s.rows("customers")]);
  /** Long enough for the sweeps, which run every ten minutes, to have come by twice. */
  const overdue = Date.now() - 20 * MINUTE;
  // Nobody is in two places at once.
  const byCleaner = new Map<string, { from: number; to: number; jobId: string }[]>();
  for (const a of assignments.filter((row) => row.status === "accepted")) {
    const job = jobs.find((row) => row._id === a.jobId)!;
    if (job.status === "cancelled") continue;
    byCleaner.set(a.cleanerId, [...(byCleaner.get(a.cleanerId) ?? []), { from: job.startsAt, to: job.endsAt, jobId: job._id }]);
  }
  const clashes = [...byCleaner.values()].flatMap((rows) => rows.sort((a, b) => a.from - b.from).filter((row, i) => i > 0 && rows[i - 1]!.to > row.from));
  expect(clashes, "a cleaner was given two visits at one time").toEqual([]);
  // No visit has more crew than it asked for.
  for (const job of jobs) expect(assignments.filter((row) => row.jobId === job._id && row.status === "accepted").length, `crew on ${job._id}`).toBeLessThanOrEqual(job.requiredCrew ?? 1);
  // An offer nobody answered was closed at its time, so the visit could be offered to someone else.
  expect(assignments.filter((row) => row.status === "offered" && row.respondBy < overdue).length, "offers still open past their time").toBe(0);
  // One live invoice for a visit, a monthly one that covers it included, and what it says was paid is what was paid.
  const live = invoices.filter((row) => row.status !== "void");
  const billed = live.flatMap((row) => [...new Set([...(row.jobId ? [row.jobId] : []), ...(row.coveredJobIds ?? [])])]);
  expect(new Set(billed).size, "a visit was billed twice").toBe(billed.length);
  for (const invoice of live) {
    const paid = payments.filter((row) => row.invoiceId === invoice._id && row.status === "succeeded").reduce((sum, row) => sum + row.amountCents, 0);
    expect(invoice.totals.paidCents, `paid on ${invoice.number}`).toBe(paid);
    expect(invoice.totals.paidCents, `${invoice.number} was overpaid`).toBeLessThanOrEqual(invoice.totals.totalCents);
  }
  const took = [...s.stripe.state.intents.values()].filter((row) => row.account === s.accountId && row.status === "succeeded").reduce((sum, row) => sum + row.amount, 0);
  const booked = payments.filter((row) => row.source === "stripe" && row.status === "succeeded").reduce((sum, row) => sum + row.amountCents, 0);
  expect(booked, "what Stripe took is what the books say").toBe(took);
  // No message reached anyone twice, and none is left without an end.
  const sent = mockOutbox.filter((row) => row.result === "accepted" && row.from === s.smsNumber);
  const phones = new Set([...s.crew.map((row) => row.phone), ...customers.flatMap((row) => (row.phone ? [row.phone] : []))]);
  expect(mockOutbox.filter((row) => phones.has(row.to) && row.from !== s.smsNumber).length, "a text left from another company's number").toBe(0);
  expect(new Set(sent.map((row) => row.idempotencyKey)).size, "one message was handed over twice").toBe(sent.length);
  // Each says its own visit, offer or invoice, so the same words twice are the same message under another name.
  const words = sent.map((row) => `${row.to} ${row.body}`);
  expect(words.filter((row, i) => words.indexOf(row) !== i), "the same words reached one phone twice").toEqual([]);
  expect(messages.filter((row) => row.status === "sending").length, "messages still going").toBe(0);
  expect(messages.filter((row) => row.status === "held" && (row.nextTryAt ?? 0) < overdue).length, "messages held with nobody coming for them").toBe(0);
  // AI work is paid for once, or not at all, and no credit is still held.
  expect(executions.filter((row) => ["pending", "reserving", "reserved"].includes(row.state)).length, "AI work still open").toBe(0);
  const customer = billing.customerFor(`company_${s.companyId}`);
  const charged = executions.reduce((sum, row) => sum + (row.charged ?? 0), 0);
  expect(billing.remaining(customer), "credits left is what was granted less what was charged").toBe(s.credits - charged);
  expect(billing.remaining(customer), "more was used than the company had").toBeGreaterThanOrEqual(0);
  return { jobs, assignments, invoices: live, payments, messages, executions, charged };
}
