/**
 * @vitest-environment edge-runtime
 *
 * A sample company for Retention's screens, built through the real backend (convex-test): a serious concern, a correction
 * waiting for the crew's pay, one waiting to hear back, one confirmed, a plan with no visit, a paid visit that was cancelled, a
 * renewal and a former client. The test checks what the screens' queries return; with RETENTION_SCREENS_OUT set it also writes
 * those answers to that file, which the visual harness draws (tests/visual/app-entry.tsx).
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { addMember, dispatchJob } from "../tests/harness";
import { careLink, DAY, flush, HOUR, JOB_START, mailingAddress, retentionSetup } from "../tests/retentionHarness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

let undo: () => void;
beforeEach(() => {
  undo = dispatchTestEnv();
});
afterEach(() => {
  delete process.env.EMAIL_PROVIDER;
  undo();
});

const day = (at: number) => new Date(at - 6 * HOUR).toISOString().slice(0, 10);
const SCOPE = "A full clean of the home.\n- Bathroom: Clean the shower\n- Kitchen: Wipe kitchen counters\nNot included: Inside the oven.";
const list = (skipped: string | null) =>
  ["Clean the shower", "Wipe kitchen counters"].map((label) => (label === skipped ? { label, state: "skipped" as const, skipReason: "Ran out of time" } : { label, state: "done" as const }));

describe("Retention's screens", () => {
  it("say what is waiting, in the client's words, and the one step each case waits for", async () => {
    const s = await retentionSetup();
    const { as, companyId, t } = s;
    const client = async (name: string, line1: string, phone: string, kind: "home" | "commercial" = "home") => {
      const customerId = await as.mutation(api.customers.create, { companyId, name, kind, phone });
      const propertyId = await as.mutation(api.properties.create, {
        companyId,
        customerId,
        kind: kind === "home" ? "home" : "office",
        address: { line1, city: "Austin", region: "TX", postalCode: "78701" },
      } as never);
      await as.mutation(api.consent.record, {
        companyId,
        recipient: { kind: "customer", id: customerId },
        channel: "sms",
        category: "operational",
        status: "granted",
        source: "web_form",
        evidence: "Booking form.",
      });
      return { customerId, propertyId };
    };
    const report = async (who: { customerId: Id<"customers"> }, jobId: Id<"jobs">, description: string) => {
      const r = await as.mutation(api.retentionAgent.openCase, { companyId, customerId: who.customerId, jobId, description, origin: "conversation" });
      await flush(t);
      return r.caseId;
    };
    await t.run(async (ctx) => {
      await ctx.db.patch(s.place.customerId, { name: "Dana Whitfield" });
    });
    const key = await publish(as, companyId, homeSpec());
    const plan = async (who: { customerId: Id<"customers">; propertyId: Id<"properties"> }, visits: number[], cadence: number, state = "active") => {
      const planId = await t.run(async (ctx) => {
        const service = (await ctx.db.query("services").collect()).find((row) => row.companyId === companyId && row.key === key)!;
        return ctx.db.insert("servicePlans", {
          companyId,
          customerId: who.customerId,
          propertyId: who.propertyId,
          serviceId: service._id,
          kind: "recurring",
          state,
          cadence: cadence === 7 ? "every_7_days" : "every_14_days",
          startsOn: day(JOB_START),
          startTime: "10:00",
          durationMinutes: 120,
          arrivalWindowMinutes: 0,
          crewSize: 1,
          quoteInput: "{}",
          priceCents: 16000,
          firstVisit: null,
          scopeNote: "",
          preferredCleanerIds: [],
          skipped: [],
          revision: 1,
          createdBy: { kind: "system" },
          createdAt: Date.now(),
          updatedAt: Date.now(),
        } as never);
      });
      for (const startsAt of visits) {
        const jobId = await dispatchJob(as, companyId, who, { startsAt, endsAt: startsAt + 2 * HOUR });
        await t.run(async (ctx) => ctx.db.patch(jobId, { planId, planDate: day(startsAt) } as never));
      }
      await flush(t);
      return planId;
    };
    const theo = await client("Theo Grant", "22 Birch Ave", "+15550107001");
    const priya = await client("Priya Nair", "4 Oak Ave", "+15550107002");
    const hannah = await client("Hannah Morales", "418 Alder St", "+15550107003");
    const lee = await client("Lee Chen", "9 Cedar Ct", "+15550107004");
    const okafor = await client("Sam Okafor", "77 Maple Dr", "+15550107005");
    const marcus = await client("Marcus Reed", "31 Elm St", "+15550107006");
    const erin = await client("Erin Lane", "5 Pine Rd", "+15550107007");
    const lake = await client("Lakeview Dental Group", "200 Lake St", "+15550107008", "commercial");
    await (async () => {
      await s.completed({ customerId: erin.customerId, propertyId: erin.propertyId, scope: SCOPE, checklist: list(null) });
      await s.approveAll();
      await as.mutation(api.consent.record, {
        companyId,
        recipient: { kind: "customer", id: erin.customerId },
        channel: "email",
        category: "marketing",
        status: "granted",
        source: "web_form",
        evidence: "Newsletter form.",
      });
      await as.mutation(api.customers.update, { companyId, customerId: erin.customerId, email: "erin@example.com" });
      await t.run(async (ctx) => {
        await ctx.db.patch(erin.customerId, { communication: { preferredChannel: "email" } } as never);
      });
      process.env.EMAIL_PROVIDER = "mock";
      await mailingAddress(t, companyId);
      await t.run(async (ctx) => {
        const p = (await ctx.db.query("complianceProfiles").collect()).find((r) => r.companyId === companyId)!;
        await ctx.db.patch(p._id, { messaging: { ...p.messaging, emailFromAddress: "hello@harbor.example" } });
      });
      const c2 = await t.run(async (ctx) => (await ctx.db.get(erin.customerId))!);
      await as.mutation(api.clients.setRelationship, { companyId, customerId: erin.customerId, expectedRevision: c2.revision ?? 0, relationship: "former", note: "Moving, back in spring." });
    })();
    const fixed = async (who: typeof theo, words: string, confirm: string | null) => {
      const job = await s.completed({ startsAt: Math.max(JOB_START, Date.now() + DAY), customerId: who.customerId, propertyId: who.propertyId, scope: SCOPE, checklist: list("Clean the shower") });
      await s.approveAll();
      const caseId = await report(who, job, words);
      await s.setPay(3000);
      await s.approveAll();
      const correction = (await s.actions()).find((a) => a.caseId === caseId && a.kind === "correction_visit");
      if (!correction?.visit?.jobId) throw new Error("no correction " + JSON.stringify(correction));
      await s.finish(correction.visit.jobId);
      await s.approveAll();
      if (confirm) await t.mutation(api.retentionCare.confirmCorrection, { token: careLink(confirm), answer: "resolved" });
      await flush(t);
    };
    await fixed(theo, "The shower was missed.", "+15550107001");
    await fixed(priya, "The shower still had soap marks.", null);
    await (async () => {
      await plan({ customerId: s.place.customerId, propertyId: s.place.propertyId }, [Date.now() + 4 * DAY, Date.now() + 11 * DAY], 7);
    })();
    await (async () => {
      await plan(okafor, [], 14);
    })();
    await (async () => {
      const jobId = await dispatchJob(as, companyId, marcus, { startsAt: Date.now() + 2 * DAY, endsAt: Date.now() + 2 * DAY + 2 * HOUR });
      await t.run(async (ctx) => {
        await ctx.db.insert("invoices", {
          companyId,
          customerId: marcus.customerId,
          jobId,
          number: "INV-1001",
          status: "paid",
          lines: [],
          taxRateBps: 0,
          totals: { subtotalCents: 16000, discountCents: 0, taxCents: 0, totalCents: 16000, paidCents: 16000, refundedCents: 0, creditedCents: 0, balanceCents: 0, processingCents: 0 },
          revision: 0,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        } as never);
      });
      await as.mutation(api.jobs.cancel, { companyId, jobId, reason: "No cleaner available" });
    })();
    await (async () => {
      const today = day(Date.now());
      const plus = (d: number) => new Date(Date.parse(`${today}T00:00:00Z`) + d * DAY).toISOString().slice(0, 10);
      await t.run(async (ctx) => {
        const member = (await ctx.db.query("members").collect()).find((r) => r.companyId === companyId)!;
        await ctx.db.patch(lake.customerId, { type: "business", kind: "commercial" } as never);
        await ctx.db.insert("agreements", {
          companyId,
          title: "Office cleaning agreement",
          docType: "commercial_service",
          category: "customer",
          access: "company",
          workflow: "signed",
          lifecycle: { effectiveOn: plus(-330), termMonths: 12, renewalOn: plus(41) },
          currentVersion: 1,
          terms: { autoRenew: true, renewalNoticeDays: 30 },
          skipped: [],
          assumptions: [],
          sources: {},
          parties: [{ role: "customer", name: "Lakeview Dental Group", signer: true, record: { table: "customers", id: lake.customerId } }],
          kit: { clauses: [] },
          origin: "manual",
          provenance: "externally_signed",
          searchText: "office",
          createdBy: member._id,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        } as never);
      });
      await s.completed({ startsAt: Date.now() + DAY, customerId: lake.customerId, propertyId: lake.propertyId, scope: "Office clean." });
      await s.approveAll();
    })();
    await (async () => {
      const j = await s.completed({ startsAt: Date.now() + DAY, customerId: lee.customerId, propertyId: lee.propertyId, scope: SCOPE, checklist: list(null) });
      await s.approveAll();
      await report(lee, j, "Your cleaner broke a lamp in the hallway.");
    })();
    await (async () => {
      const j = await s.completed({ startsAt: Date.now() + DAY, customerId: hannah.customerId, propertyId: hannah.propertyId, scope: SCOPE, checklist: list("Clean the shower") });
      await s.approveAll();
      await report(hannah, j, "Lovely crew, but the shower was not cleaned.");
    })();
    await s.reconcile();
    const now = Date.now();
    const q = { companyId, asOf: now };
    const view = (v: string) => as.query(api.retentionAgent.cases, { ...q, view: v as never });
    const out = {
      now,
      overview: await as.query(api.retentionAgent.overview, q),
      cases: {
        attention: await view("attention"),
        recovery: await view("recovery"),
        continuity: await view("continuity"),
        renewals: await view("renewals"),
        reactivation: await view("reactivation"),
        closed: await view("closed"),
      },
      signals: await as.query(api.retentionAgent.signals, q),
      continuity: await as.query(api.retentionAgent.continuity, q),
      reengagement: await as.query(api.retentionAgent.reengagement, q),
      outcomes: await as.query(api.retentionAgent.outcomes, q),
      details: {} as Record<string, unknown>,
    };
    for (const c of await s.cases()) out.details[c._id] = await s.detail(c._id);

    const press = Object.fromEntries(out.overview.needsOwner.map((c) => [c.customer, [c.said, c.press]]));
    expect(press).toEqual({
      "Lee Chen": ["Your cleaner broke a lamp in the hallway.", "take"],
      "Hannah Morales": ["Lovely crew, but the shower was not cleaned.", "set_pay"],
      "Lakeview Dental Group": [null, null],
    });
    // Under way is told apart: a correction waiting to hear back, and the first visits asked about.
    expect(out.overview.counts).toMatchObject({ needsOwner: 3, working: 4, recovering: 1, firstVisits: 3, signals: 2, renewals: 1 });
    expect(
      out.signals
        .filter((x) => x.status === "open")
        .map((x) => [x.customer, x.kind])
        .sort(),
    ).toEqual([
      ["Marcus Reed", "paid_without_service"],
      ["Sam Okafor", "plan_missing_visit"],
    ]);
    expect(out.reengagement.candidates.map((x) => [x.name, x.eligible])).toEqual([["Erin Lane", true]]);

    const to = process.env.RETENTION_SCREENS_OUT;
    if (to) writeFileSync(to, JSON.stringify(out, null, 1));

    // Taking a serious concern leaves nothing to press for, and it stays with the person.
    const lee_ = out.overview.needsOwner.find((c) => c.customer === "Lee Chen")!;
    const manager = await addMember(t, as, companyId, "manager-a", "manager");
    await manager.mutation(api.retentionAgent.takeOver, { companyId, caseId: lee_.caseId });
    const after = await as.query(api.retentionAgent.overview, q);
    expect(after.needsOwner.find((c) => c.customer === "Lee Chen")).toMatchObject({ press: null, held: true });
    // Setting the pay books the correction, and the case no longer asks for it.
    await s.setPay(3000);
    expect((await as.query(api.retentionAgent.overview, q)).working.find((c) => c.customer === "Hannah Morales" && c.kind === "recovery")).toMatchObject({ press: null, status: "action_underway" });
  }, 60_000);
});
