/** @vitest-environment edge-runtime */
/**
 * Platform review (P4-037 to P4-043): client records and migration. Opt-outs from every imported row, bi-monthly
 * never guessed, undo keeping what people changed, archive checks, and phone extensions. Each test failed before its
 * repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, seedVisit, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { analyze, type RowIn } from "./lib/migration/analyze";
import { parseFrequency } from "./lib/migration/rules";
import { blankSpec, type Spec } from "./lib/services/spec";

const notice = { required: false, note: "" };
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
type As = Awaited<ReturnType<typeof company>>["as"];

function homeSpec(): Spec {
  return {
    ...blankSpec("residential"),
    name: "Standard clean",
    summary: "A full clean.",
    included: [{ id: "counters", label: "Wipe kitchen counters", section: "Kitchen", requiresPhoto: false }],
    pricing: { method: "fixed", amountCents: 15000, laborMinutes: 120 },
  };
}

async function publish(as: As, companyId: Id<"companies">, spec: Spec) {
  const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: spec.category, spec, origin: "manual" });
  const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Launch.", customerNotice: notice, contractReview: notice });
  const change = await as.query(api.services.change, { companyId, changeId });
  await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
  return serviceId;
}

async function upload(t: T, as: As, companyId: Id<"companies">, name: string, csv: string) {
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob([csv], { type: "text/csv" })));
  const fileId = await as.mutation(api.migration.addFile, { companyId, storageId, name });
  await settle(t);
  return fileId;
}

async function confirmAll(t: T, as: As, companyId: Id<"companies">) {
  const view = (await as.query(api.migration.view, { companyId }))!;
  for (const file of view.files) await as.mutation(api.migration.setMapping, { companyId, fileId: file.id, mapping: file.mapping, confirm: true });
  await settle(t);
  const revision = (await as.query(api.migration.view, { companyId }))!.migration.revision;
  await as.mutation(api.migration.save, { companyId, revision, timezoneConfirmed: true });
  await settle(t);
}

async function importNow(t: T, as: As, companyId: Id<"companies">) {
  await as.mutation(api.migration.startImport, { companyId });
  await settle(t);
}

const rowsOf = async (as: As, companyId: Id<"companies">, kind: "customers" | "recurring" | "bookings") => (await as.query(api.migration.rows, { companyId, kind, filter: "all", offset: 0, limit: 100 })).rows;

describe("Migration and client imports", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // ── 1. A documented opt-out in the file is dropped when the row matches a client already on file ──
  it("keeps a documented opt-out from the file when the owner keeps the existing client it matched", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-optout", "Optout Cleaning");
    await as.mutation(api.clients.create, { companyId, type: "person", name: "Sam Existing", kind: "home", contact: { name: "Sam Existing", email: "sam@example.com", phone: "512-555-0199" }, addAnyway: true });
    await as.mutation(api.migration.open, { companyId });
    await as.mutation(api.migration.save, { companyId, revision: 1, source: "jobber" });
    await upload(t, as, companyId, "clients.csv", "J-ID,First Name,Last Name,Main Phone #s,E-mails,Do Not Contact\n104,Sam,Existing,512-555-0199,sam@example.com,Yes\n");
    const [sam] = await rowsOf(as, companyId, "customers");
    expect(sam.state).toBe("duplicate");
    // The owner says this is the client already on file (the default choice for a row imported before, too).
    await as.mutation(api.migration.decide, { companyId, rowIds: [sam.id], choice: "keep_existing" });
    await settle(t);
    await confirmAll(t, as, companyId);
    await importNow(t, as, companyId);
    expect((await rowsOf(as, companyId, "customers"))[0].result).toMatchObject({ outcome: "linked" });
    const suppressions = await t.run((ctx) => ctx.db.query("suppressions").collect());
    // The person opted out of all messages in the old system: Selestial must not be able to text or email them.
    expect(suppressions.map((s) => [s.channel, s.address]).sort()).toEqual([["email", "sam@example.com"], ["sms", "+15125550199"]]);
  });

  it("keeps a new opt-out when the same export is imported again after the client opted out in the old system", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-optout2", "Optout Two Cleaning");
    await as.mutation(api.migration.open, { companyId });
    await as.mutation(api.migration.save, { companyId, revision: 1, source: "jobber" });
    await upload(t, as, companyId, "clients.csv", "J-ID,First Name,Last Name,Main Phone #s,E-mails,Do Not Contact\n201,Ana,Ruiz,512-555-0201,ana@example.com,No\n");
    await confirmAll(t, as, companyId);
    await importNow(t, as, companyId);
    // A week later Ana replied STOP in the old system; the owner brings the fresh export over.
    await as.mutation(api.migration.reopen, { companyId });
    await upload(t, as, companyId, "clients-later.csv", "J-ID,First Name,Last Name,Main Phone #s,E-mails,Do Not Contact\n201,Ana,Ruiz,512-555-0201,ana@example.com,Yes\n");
    await confirmAll(t, as, companyId);
    await importNow(t, as, companyId);
    const rows = await rowsOf(as, companyId, "customers");
    expect(rows.map((r) => r.result?.outcome)).toEqual(["created", "linked"]);
    expect(await t.run(async (ctx) => (await ctx.db.query("customers").collect()).length)).toBe(1);
    const suppressions = await t.run((ctx) => ctx.db.query("suppressions").collect());
    expect(suppressions.map((s) => [s.channel, s.address]).sort()).toEqual([["email", "ana@example.com"], ["sms", "+15125550201"]]);
  });

  // ── 2. "Bi-monthly" is silently read as once a month ──
  it("never guesses what bi-monthly means when it is written with a hyphen or a space", () => {
    for (const words of ["Bi-monthly", "Bi Monthly", "bi-monthly"]) expect(parseFrequency(words)).toMatchObject({ error: expect.stringContaining("Choose") });
    const rows: RowIn[] = [
      { id: "c1", kind: "customers", index: 0, values: { externalId: "A1", name: "Ann Lee", line1: "1 Oak St", city: "Austin", region: "TX", postalCode: "78701" } },
      { id: "r1", kind: "recurring", index: 0, values: { customerRef: "A1", service: "Standard clean", frequency: "Bi-Monthly", nextVisit: "2027-03-05", time: "9:00 AM" } },
    ];
    const result = analyze({ rows, existing: { customers: [], contacts: [], properties: [], plans: [], jobs: [], links: [], services: [{ id: "s1", name: "Standard clean" }] }, context: { today: "2027-03-01", dateOrder: null, serviceMap: [], groups: [] } });
    const plan = result.rows.find((r) => r.id === "r1")!;
    // Read as once a month it would book half (or double) the visits the client pays for.
    expect(plan.parsed.schedule).not.toBe("once_per_month");
    expect(plan.state).toBe("error");
  });

  // ── 3. Undo removes an imported visit a person changed after the import ──
  it("keeps an imported visit on undo once a person has changed it", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-undo", "Undo Cleaning");
    await publish(as, companyId, homeSpec());
    await as.mutation(api.migration.open, { companyId });
    await as.mutation(api.migration.save, { companyId, revision: 1, source: "spreadsheet" });
    await upload(t, as, companyId, "clients.csv", "Customer ID,First Name,Last Name,Email,Street,City,State,Zip\nA1,Ann,Lee,ann@example.com,1 Oak St,Austin,TX,78701\n");
    await upload(t, as, companyId, "visits.csv", "Booking ID,Customer ID,Service,Date,Start Time,End Time,Price\nV1,A1,Standard clean,2027-03-03,9:00 AM,11:00 AM,$150\n");
    await confirmAll(t, as, companyId);
    await importNow(t, as, companyId);
    const [job] = await t.run((ctx) => ctx.db.query("jobs").collect());
    expect(job.migration?.held).toBe(true);
    // The client called: the office agrees a new price and adds instructions to the imported visit.
    await as.mutation(api.jobs.edit, { companyId, jobId: job._id, expectedStartsAt: job.startsAt, priceCents: 19500, instructions: "Client added inside the fridge; gate code is 4411." });
    expect(await t.run(async (ctx) => (await ctx.db.get(job._id))?.priceCents)).toBe(19500);
    const preview = (await as.query(api.migration.undoPreview, { companyId }))!;
    expect(preview.kinds.bookings.kept).toHaveLength(1);
    await as.mutation(api.migration.undo, { companyId, confirm: true, kinds: ["bookings"] });
    await settle(t);
    const after = await t.run((ctx) => ctx.db.get(job._id));
    expect(after?.priceCents).toBe(19500);
  });

  // ── 4. Undo deletes a client a person recorded consent for after the import ──
  it("keeps an imported client on undo once a person has recorded their consent", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-undo2", "Undo Two Cleaning");
    await as.mutation(api.migration.open, { companyId });
    await as.mutation(api.migration.save, { companyId, revision: 1, source: "spreadsheet" });
    await upload(t, as, companyId, "clients.csv", "Customer ID,First Name,Last Name,Email,Phone\nA1,Ann,Lee,ann@example.com,512-555-0301\n");
    await confirmAll(t, as, companyId);
    await importNow(t, as, companyId);
    const [ann] = await t.run((ctx) => ctx.db.query("customers").collect());
    // The office records Ann's signed permission for service texts, with where the paper is kept.
    await as.mutation(api.consent.record, { companyId, recipient: { kind: "customer", id: ann._id }, channel: "sms", category: "operational", status: "granted", source: "paper_form", evidence: "Signed service agreement, office binder." });
    expect(await t.run(async (ctx) => (await ctx.db.query("contactPermissions").collect()).map((p) => p.status))).toEqual(["granted"]);
    const preview = (await as.query(api.migration.undoPreview, { companyId }))!;
    expect(preview.kinds.customers.kept.map((k) => k.name)).toEqual(["Ann Lee"]);
    await as.mutation(api.migration.undo, { companyId, confirm: true, kinds: ["customers"] });
    await settle(t);
    expect(await t.run((ctx) => ctx.db.get(ann._id))).not.toBeNull();
  });

  // ── 6. A phone number with an extension is texted as a different, foreign number ──
  it("never turns an imported phone number with an extension into a different number to text", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-ext", "Ext Cleaning");
    const done = await as.mutation(api.clientImports.commit, { companyId, importKey: "ext-1", source: "jobber", label: "Jobber export", rows: [{ index: 0, row: { name: "Harbor Dental LLC", type: "Commercial", phone: "(512) 555-0100 ext. 4", externalId: "J-9" } }], addAnyway: [], skip: [] });
    expect(done.created).toBe(1);
    const customerId = done.results[0].customerId!;
    const composer = await as.query(api.clientConversations.composer, { companyId, customerId });
    const address = composer.recipients[0].sms.address;
    // Either the office's real number, or none: never +512555010004, someone else's phone abroad.
    expect([null, "+15125550100"]).toContain(address);
  });
});

describe("Clients and properties", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // ── 5. Archiving a client ignores a Sales recurring plan that is still paused or running ──
  it("won't archive a client while their recurring plan is paused or running, whichever kind of plan it is", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-arch", "Arch Cleaning");
    const made = await as.mutation(api.clients.create, { companyId, type: "person", name: "Dana Whitfield", kind: "home", contact: { name: "Dana Whitfield", email: "dana@example.com" }, property: { address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" }, kind: "home" }, addAnyway: true });
    if (!made.created) throw new Error("not created");
    const customerId = made.customerId;
    const propertyId = await t.run(async (ctx) => (await ctx.db.query("properties").collect())[0]._id);
    // Dana's every-two-weeks plan, sold through Sales, is paused while she travels: no visit is booked right now.
    await t.run((ctx) => ctx.db.insert("recurringPlans", { companyId, customerId, propertyId, status: "paused", currentVersion: 1, timezone: "America/Chicago", horizonDays: 28, startDate: "2027-02-01", pause: { from: "2027-03-01", reason: "Travelling" }, billing: "per_visit", createdAt: NOW, updatedAt: NOW }));
    // The directory already counts it as her recurring service.
    const profile = await as.query(api.clients.profile, { companyId, customerId });
    const preview = await as.query(api.clients.archivePreview, { companyId, customerId });
    expect(preview.blockers.join(" ")).toMatch(/plan/);
    expect(await refusal(as.mutation(api.clients.archive, { companyId, customerId, expectedRevision: profile.revision, reason: "Moved away" }))).toMatch(/plan/);
  });

  // ── 7. The older property update archives a property with visits and plans, for any role ──
  it("doesn't let anyone archive a property with a visit still to come through the plain property update", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-prop", "Prop Cleaning");
    const { propertyId, jobId } = await seedVisit(as, companyId);
    const office = await addMember(t, as, companyId, "desk-prop", "office");
    // The guarded path refuses: office staff can't archive, and a visit is still to come.
    expect(await refusal(office.mutation(api.clientProperties.archive, { companyId, propertyId, expectedRevision: 1 }))).toBe("Not allowed.");
    const refused = await refusal(office.mutation(api.properties.update, { companyId, propertyId, status: "archived" })).catch(() => "accepted");
    expect(refused).not.toBe("accepted");
    const [property, job] = await t.run(async (ctx) => [await ctx.db.get(propertyId), await ctx.db.get(jobId)] as const);
    expect(property?.status).toBe("active");
    expect(job?.status).toBe("scheduled");
  });
});
