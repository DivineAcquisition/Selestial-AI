/** @vitest-environment edge-runtime */
import { expect, it } from "vitest";

import { company, HOUR, NOW } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { MINUTE, open, pass, reconcile, strays, underway, WORKLOADS } from "../tests/simulationHarness";
import { simulated } from "../tests/simulationWeek";
import { api } from "./_generated/api";
import type { Doc, TableNames } from "./_generated/dataModel";
import { mockOutbox } from "./lib/messaging/provider";

/**
 * The simulated companies are only worth something if their checks notice a fault, so one of each kind is planted here. Each
 * must be named by the check meant for it (docs/launch/ENTERPRISE_READINESS.md, "Simulated companies").
 */
const world = simulated();

it("every kind of planted fault is caught, and a company without one passes", async () => {
  const { t, stripe } = world;
  const s = await open(t, stripe, WORKLOADS.startup);
  const place = await s.client("home", "Home client");
  const visit = (hours: number) => s.as.mutation(api.jobs.create, { companyId: s.companyId, customerId: place.customerId, propertyId: place.propertyId, serviceType: "Standard clean", scope: "As agreed", startsAt: NOW + (24 + hours) * HOUR, endsAt: NOW + (26 + hours) * HOUR, priceCents: 15_000 });
  await visit(0);
  await visit(4);
  await s.staff();
  const [job, other] = await s.visits();
  const [accepted] = await s.accepted();
  await s.bill(job!._id);
  await pass(t, 30 * MINUTE);
  const stranger = await company(t, "someone-else", "Other Co");
  const theirs = await stranger.as.mutation(api.customers.create, { companyId: stranger.companyId, name: "Not yours", kind: "home" });

  const check = async () => {
    await reconcile(s);
    expect(await underway(t), "still under way").toEqual([]);
    expect(await strays(t), "points at another company").toEqual([]);
  };
  await check();

  /** Puts a changed copy of a row in, expects the check to say `words`, and takes it out again. */
  const row = async <N extends TableNames>(like: Doc<N>, table: N, change: Partial<Doc<N>>, words: RegExp) => {
    const { _id, _creationTime, ...rest } = { ...like, ...change };
    const id = await t.run((ctx) => ctx.db.insert(table, rest as never));
    await expect(check(), words.source).rejects.toThrow(words);
    await t.run((ctx) => ctx.db.delete(id));
    void [_id, _creationTime];
  };
  const text = mockOutbox.find((sent) => sent.result === "accepted")!;
  const sent = async (change: Partial<typeof text>, words: RegExp) => {
    mockOutbox.push({ ...text, ...change });
    await expect(check(), words.source).rejects.toThrow(words);
    mockOutbox.pop();
  };

  // The schedule: the same cleaner at two homes at once, more crew than asked for, an offer nobody closed.
  await t.run((ctx) => ctx.db.patch(other!._id, { startsAt: job!.startsAt, endsAt: job!.endsAt, requiredCrew: 3 }));
  await row(accepted!, "assignments", { jobId: accepted!.jobId === job!._id ? other!._id : job!._id }, /two visits at one time/);
  await t.run((ctx) => ctx.db.patch(other!._id, { startsAt: other!.startsAt, endsAt: other!.endsAt, requiredCrew: other!.requiredCrew }));
  await row(accepted!, "assignments", { cleanerId: s.crew.find((c) => c.cleanerId !== accepted!.cleanerId)!.cleanerId }, /crew on|two visits/);
  await row(accepted!, "assignments", { status: "offered", respondBy: Date.now() - HOUR }, /offers still open past their time/);

  // The books: billed again, by itself and on a monthly invoice.
  const [invoice] = await s.rows("invoices");
  await row(invoice!, "invoices", { number: "X-1", publicId: "x1" }, /billed twice/);
  await row(invoice!, "invoices", { number: "X-2", publicId: "x2", jobId: undefined, coveredJobIds: [job!._id] }, /billed twice/);

  // Messages: handed over again, the same words under another name, someone who only booked online, and two that never end.
  await sent({}, /handed over twice/);
  await sent({ idempotencyKey: "another" }, /same words/);
  mockOutbox.push({ ...text, to: "+15085553100", idempotencyKey: "first" });
  await sent({ to: "+15085553100", idempotencyKey: "second" }, /same words/);
  mockOutbox.pop();
  await sent({ idempotencyKey: "theirs", body: "Hello", from: "+15005550001" }, /another company's number/);
  const [message] = await s.rows("messages");
  await row(message!, "messages", { status: "sending" }, /messages still going/);
  await row(message!, "messages", { status: "held", nextTryAt: undefined }, /held with nobody coming/);

  // AI work: a credit taken with nothing to show for it.
  billing.customerFor(`company_${s.companyId}`)!.usage += 1;
  await expect(check()).rejects.toThrow(/credits left/);
  billing.customerFor(`company_${s.companyId}`)!.usage -= 1;

  // Anything that says it is under way, however deep it says it, and a row that points at someone else's client.
  const search = await t.run((ctx) => ctx.db.insert("numberSearches", { companyId: s.companyId, areaCode: "617", status: "pending", createdAt: NOW }));
  await expect(check()).rejects.toThrow(/numberSearches\.status=pending/);
  await t.run((ctx) => ctx.db.delete(search));
  const [member] = await s.rows("members");
  const notice = await t.run((ctx) => ctx.db.insert("mobileNotices", { companyId: s.companyId, audience: { kind: "member", memberId: member!._id }, audienceId: member!._id, kind: "approval", title: "x", body: "y", target: { kind: "schedule" }, dedupeKey: "d", push: { state: "queued", attempts: 0, tickets: [] }, createdAt: NOW } as never));
  await expect(check()).rejects.toThrow(/mobileNotices\.push\.state=queued/);
  await t.run((ctx) => ctx.db.delete(notice));
  await row(other!, "jobs", { customerId: theirs, startsAt: NOW + 300 * HOUR, endsAt: NOW + 301 * HOUR }, /points at another company/);

  await check();
});
