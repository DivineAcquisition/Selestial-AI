/**
 * @vitest-environment edge-runtime
 *
 * Branches and who works with which (docs/commercial/06-branches.md): two branches, a client with a site in each, and people
 * limited to one. Each tries to read and change the other through the same functions the screens call.
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, begin, contractOf, FIXED, priced, setup, shifts, type As, type S } from "../tests/commercialHarness";
import { addMember, company, NOW, readyCleaner, refusal, staffWith, start, withLinkSecret } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { notifyMembers } from "./lib/notify/route";

let n = 0;
const key = () => `press-${(n += 1).toString().padStart(6, "0")}`;
const memberNamed = async (s: S, name: string) => (await s.as.query(api.members.list, { companyId: s.companyId })).find((row) => row.name === name)!.id;

/** Cobalt Cleaning in Austin and Dallas. Northwind has a site in each; Dallas also has its own client and cleaner. */
async function twoBranches() {
  const s = await setup("expand");
  const { as, companyId, t } = s;
  const { draftId, rows } = await priced(s, ["hq", "annex"], FIXED);
  const { setupId } = await accept(s, draftId);
  await begin(s, setupId, "hq", "2027-03-29");
  await begin(s, setupId, "annex", "2027-03-29");
  const [hq, annex] = [rows[0]!.propertyId, rows[1]!.propertyId];
  const dallas = await as.mutation(api.branches.add, { companyId, name: "Dallas", mainName: "Austin" });
  const austin = (await as.query(api.branches.list, { companyId })).branches.find((row) => row.main)!.id;
  await as.mutation(api.branches.place, { companyId, branchId: dallas, propertyIds: [annex] });
  const dallasClient = await as.mutation(api.customers.create, { companyId, name: "Lone Star Dental", kind: "commercial", email: "ops@lonestar.example" });
  await as.mutation(api.branches.place, { companyId, branchId: dallas, customerIds: [dallasClient] });
  const dee = await readyCleaner(as, companyId, "Dee");
  await as.mutation(api.branches.placeCleaner, { companyId, cleanerId: dee, branchIds: [dallas] });
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("cleaners").collect()) {
      await ctx.db.patch(row._id, { pay: { kind: "hourly", hourlyCents: 2_000 } });
      for (let weekday = 0; weekday < 7; weekday += 1) await ctx.db.insert("availabilityWindows", { companyId, cleanerId: row._id, weekday, startMinute: 0, endMinute: 1_440 });
    }
  });
  const plans = await t.run(async (ctx) => (await ctx.db.get(setupId))!.sites.map((site) => site.planId!));
  const person = async (name: string, role: "manager" | "office", scope: { branchIds: Id<"branches">[]; propertyIds: Id<"properties">[] }) => {
    const who = await addMember(t, as, companyId, name, role);
    await as.mutation(api.branches.setAccess, { companyId, memberId: await memberNamed(s, name), scope });
    return who;
  };
  return { ...s, setupId, contractId: await contractOf(s, setupId), hq, annex, dallas, austin, dallasClient, dee, plans, person };
}
/** Everything a list of reads answers, as one string, to look for what must not be in it. */
const words = async (reads: Promise<unknown>[]) => JSON.stringify(await Promise.all(reads));

type V = { type: string; value?: never; tableName?: string; members?: V[]; fields?: Record<string, { fieldType: V; optional: boolean }> };
/** A value a caller could send, with the other branch's ids wherever one fits. Undefined: nothing here fits. */
const fill = (v: V, name: string, every: boolean, ids: Record<string, string>): unknown => {
  if (v.type === "id") return ids[v.tableName!];
  if (v.type === "number") return /limit|count/i.test(name) ? 20 : NOW;
  if (v.type === "boolean") return true;
  if (v.type === "string") return /month/i.test(name) ? "2027-03" : /day|date|from|to/i.test(name) ? "2027-03-29" : "Lone";
  if (v.type === "literal") return v.value;
  if (v.type === "null") return null;
  if (v.type === "array") return [];
  if (v.type === "union") return (v as unknown as { value: V[] }).value.map((row) => fill(row, name, every, ids)).find((row) => row !== undefined);
  if (v.type === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, field] of Object.entries((v as unknown as { value: Record<string, { fieldType: V; optional: boolean }> }).value)) {
      if (key === "companyId" || key === "supportSessionId" || key === "viewBranchId") continue;
      if (field.optional && !every) continue;
      const value = fill(field.fieldType, key, every, ids);
      if (value !== undefined && value !== null) out[key] = value;
      else if (!field.optional && value === undefined) return undefined;
      else if (!field.optional) out[key] = value;
    }
    return out;
  }
  return undefined;
};

describe("branches", () => {
  beforeAll(async () => void (await company(start(), "warm-up", "Warm Up")), 30_000);
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.UNRELEASED_FEATURES = "team_governance,commercial_supplies";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.UNRELEASED_FEATURES;
  });

  it("aren't open until released, and are counted against the plan", async () => {
    delete process.env.UNRELEASED_FEATURES;
    const s = await setup("expand");
    const { as, companyId } = s;
    expect(await refusal(as.mutation(api.branches.add, { companyId, name: "Dallas", mainName: "Austin" }))).toMatch(/not available yet/);
    expect(await as.query(api.branches.list, { companyId })).toMatchObject({ open: false, canEdit: false, branches: [] });
    await addMember(s.t, as, companyId, "sam", "office");
    expect(await refusal(as.mutation(api.members.setRole, { companyId, memberId: await memberNamed(s, "sam"), role: "supervisor" }))).toMatch(/not available yet/);

    process.env.UNRELEASED_FEATURES = "team_governance";
    expect(await refusal(as.mutation(api.branches.add, { companyId, name: "Dallas" }))).toMatch(/Name the branch you already have/);
    const dallas = await as.mutation(api.branches.add, { companyId, name: "Dallas", mainName: "Austin" });
    expect(await refusal(as.mutation(api.branches.add, { companyId, name: "dallas" }))).toMatch(/already a branch/);
    await as.mutation(api.branches.add, { companyId, name: "Houston" });
    // Expand has three locations, once team limits are in force.
    await staffWith(s.t, { subject: "staff-1", email: "staff-1@example.com", name: "Ops" }, []);
    await s.t.run(async (ctx) => void (await ctx.db.insert("planReleases", { plan: "essentials", state: "public", changedAt: NOW, changedBy: (await ctx.db.query("staff").first())!._id, reason: "test", firstPublicAt: NOW })));
    expect(await refusal(as.mutation(api.branches.add, { companyId, name: "Waco" }))).toMatch(/allowance|locations/i);
    await as.mutation(api.branches.place, { companyId, branchId: dallas, customerIds: [s.customerId] });
    expect(await refusal(as.mutation(api.branches.close, { companyId, branchId: dallas }))).toMatch(/still has 1 client/);
    const operate = await setup("operate");
    expect(await refusal(operate.as.mutation(api.branches.add, { companyId: operate.companyId, name: "Dallas", mainName: "Austin" }))).toMatch(/isn't part of the Operate plan/);
  });

  it("show a limited person their branch in every list, and none of the others", async () => {
    await withLinkSecret(async () => {
      const b = await twoBranches();
      const { companyId, as } = b;
      const from = Date.parse("2027-03-28T00:00:00Z");
      const reads = (who: As, extra: object = {}) => [
        who.query(api.customers.list, { companyId, ...extra } as never),
        who.query(api.clients.overview, { companyId, ...extra } as never),
        who.query(api.cleaners.list, { companyId, ...extra } as never),
        who.query(api.jobs.list, { companyId, from, to: from + 14 * 86_400_000, ...extra } as never).catch(() => null),
        who.query(api.commercialFacilities.board, { companyId, asOf: Date.parse("2027-03-29T12:00:00Z"), ...extra } as never),
        who.query(api.commercialBilling.contracts, { companyId, ...extra } as never),
        who.query(api.overview.sidebar, { companyId, asOf: Date.now(), ...extra } as never),
      ];
      const whole = await words(reads(as));
      for (const name of ["Lone Star Dental", "Dee", "1 Main St", "2 Main St", "Ana"]) expect(whole, name).toContain(name);

      const austin = await b.person("austin", "manager", { branchIds: [b.austin], propertyIds: [] });
      const seen = await words(reads(austin));
      for (const name of ["Northwind Offices", "1 Main St", "Ana"]) expect(seen, name).toContain(name);
      for (const name of ["Lone Star", "Dee", "2 Main St", b.annex, b.dallasClient, b.dee]) expect(seen, name).not.toContain(name);

      const dallas = await b.person("dallas", "office", { branchIds: [b.dallas], propertyIds: [] });
      const theirs = await words(reads(dallas));
      for (const name of ["Lone Star Dental", "Dee", "2 Main St"]) expect(theirs, name).toContain(name);
      for (const name of ["1 Main St", "Ana", b.hq]) expect(theirs, name).not.toContain(name);

      // The Owner looks at one branch, and back at all of them.
      const looking = await words(reads(as, { viewBranchId: b.dallas }));
      expect(looking).toContain("Lone Star Dental");
      expect(looking).not.toContain("1 Main St");
      // Looking never widens: someone limited to Austin who asks for Dallas gets nothing of it.
      const tried = await words(reads(austin, { viewBranchId: b.dallas }));
      expect(tried).not.toMatch(/Lone Star|2 Main St|Dee/);
      expect(tried).not.toContain("1 Main St");
    });
  });

  it("refuse a limited person the other branch by id, whatever they ask to do with it", async () => {
    await withLinkSecret(async () => {
      const b = await twoBranches();
      const { companyId, as, t } = b;
      const austin = await b.person("austin", "manager", { branchIds: [b.austin], propertyIds: [] });
      const annexJob = (await shifts(b, b.plans[1]!))["2027-03-29"]!.jobId;
      const hqJob = (await shifts(b, b.plans[0]!))["2027-03-29"]!.jobId;
      const ana = await t.run(async (ctx) => (await ctx.db.query("cleaners").collect()).find((row) => row.name === "Ana")!._id);
      const asOf = Date.now();
      const never = async (what: string, work: Promise<unknown>) => expect(await refusal(work), what).toBe("Not found.");
      await never("read a client", austin.query(api.customers.get, { companyId, customerId: b.dallasClient } as never));
      await never("read a site's inspections", austin.query(api.commercialInspections.forProperty, { companyId, propertyId: b.annex, asOf }));
      await never("read a site", austin.query(api.commercialFacilities.view, { companyId, propertyId: b.annex, asOf }));
      await never("offer a shift", austin.mutation(api.commercialFacilities.ask, { companyId, jobId: annexJob, cleanerId: ana }));
      await never("offer to a cleaner", austin.mutation(api.commercialFacilities.ask, { companyId, jobId: hqJob, cleanerId: b.dee }));
      await never("name a cleaner deep in a team", austin.mutation(api.commercialFacilities.save, { companyId, propertyId: b.hq, revision: 0, teams: [{ regularIds: [ana, b.dee], backupIds: [] }] }));
      await never("move a client", austin.mutation(api.branches.place, { companyId, branchId: b.austin, customerIds: [b.dallasClient] }));
      await never("move to a branch", austin.mutation(api.branches.place, { companyId, branchId: b.dallas, propertyIds: [b.hq] }));
      // The same things in their own branch work.
      await austin.mutation(api.commercialFacilities.save, { companyId, propertyId: b.hq, revision: 0, teams: [{ regularIds: [ana], backupIds: [] }] });
      expect((await austin.mutation(api.commercialFacilities.ask, { companyId, jobId: hqJob, cleanerId: ana })).respondBy).toBeGreaterThan(0);

      // What covers the whole company isn't theirs to change, and Chat and connected assistants read across it.
      expect(await refusal(austin.mutation(api.commercialSupplies.saveItem, { companyId, name: "Liners", unit: "case" }))).toMatch(/whole company/);
      expect(await refusal(austin.mutation(api.agentChat.send, { companyId, agent: "dispatch", text: "Show me every client" } as never))).toMatch(/whole company/);
      expect(await refusal(austin.query(api.hiringNeeds.list, { companyId } as never))).toMatch(/Recruiting/);

      // A client they add is in their branch, so they don't lose sight of it. The Owner's goes where the Owner is looking.
      const added = await austin.mutation(api.customers.create, { companyId, name: "Barton Books", kind: "commercial" });
      expect((await t.run((ctx) => ctx.db.get(added)))!.branchId).toBe(b.austin);
      const placed = await as.mutation(api.customers.create, { companyId, name: "Trinity Legal", kind: "commercial", viewBranchId: b.dallas } as never);
      expect((await t.run((ctx) => ctx.db.get(placed as Id<"customers">)))!.branchId).toBe(b.dallas);

      // The plan may change; the limit doesn't.
      delete process.env.UNRELEASED_FEATURES;
      await never("read a client later", austin.query(api.customers.get, { companyId, customerId: b.dallasClient } as never));
      await as.mutation(api.branches.setAccess, { companyId, memberId: await memberNamed(b, "austin"), scope: null }).catch(() => null);
    });
  });

  it("let a Supervisor run their buildings and nothing with a price, and never decide on their own exception", async () => {
    await withLinkSecret(async () => {
      const b = await twoBranches();
      const { companyId, as, t } = b;
      const sup = await b.person("sup", "office", { branchIds: [], propertyIds: [b.hq] });
      await as.mutation(api.members.setRole, { companyId, memberId: await memberNamed(b, "sup"), role: "supervisor" });
      const asOf = Date.parse("2027-03-28T18:00:00Z");
      const board = await sup.query(api.commercialFacilities.board, { companyId, asOf });
      expect(board!.allowed && board!.rows.map((row) => row.name)).toEqual(["1 Main St"]);
      const view = await sup.query(api.commercialFacilities.view, { companyId, propertyId: b.hq, asOf });
      expect(view).toMatchObject({ canManage: true, canEditDetails: false });
      expect(await refusal(sup.query(api.commercialFacilities.view, { companyId, propertyId: b.annex, asOf }))).toBe("Not found.");

      // Closed to them by default: money, terms, people, settings, and anything nobody opened.
      const closed = /isn't part of a Supervisor's work|not allowed|don't have/i;
      for (const work of [
        () => sup.query(api.commercialBilling.contracts, { companyId }),
        () => sup.query(api.commercialBilling.month, { companyId, contractId: b.contractId }),
        () => sup.query(api.customers.list, { companyId } as never),
        () => sup.query(api.cleaners.list, { companyId } as never),
        () => sup.query(api.members.list, { companyId }),
        () => sup.query(api.proposals.setup, { companyId, setupId: b.setupId }),
        () => sup.query(api.approvals.list, { companyId } as never),
        () => sup.mutation(api.agentChat.send, { companyId, agent: "dispatch", text: "hello" } as never),
        () => sup.mutation(api.branches.place, { companyId, branchId: b.austin, propertyIds: [b.hq] }),
      ])
        expect(await refusal(work())).toMatch(closed);
      const read = JSON.stringify([board, view, await sup.query(api.commercialContracts.forSetup, { companyId, setupId: b.setupId })]);
      expect(read).not.toMatch(/priceCents|payCents":\d|margin|feeCents|"cents"/);

      // Shifts and crews are theirs. The building's own details aren't.
      const ana = await t.run(async (ctx) => (await ctx.db.query("cleaners").collect()).find((row) => row.name === "Ana")!._id);
      const { revision } = await sup.mutation(api.commercialFacilities.save, { companyId, propertyId: b.hq, revision: 0, teams: [{ regularIds: [ana], backupIds: [] }], closures: [{ from: "2027-03-31", to: "2027-03-31", reason: "Inventory day" }] });
      const details = { billingContactId: null, managerContactId: null, supervisorId: null, alertHours: 4, requiredSkills: [] };
      expect(await refusal(sup.mutation(api.commercialFacilities.save, { companyId, propertyId: b.hq, revision, details }))).toMatch(/Owner or Manager/);
      const days = await shifts(b, b.plans[0]!);
      expect(await sup.mutation(api.commercialFacilities.ask, { companyId, jobId: days["2027-03-29"]!.jobId, cleanerId: ana })).toMatchObject({ needsManager: null });
      // A shift on a day the building is closed is a Manager's to offer: asking tells them, once, and offers nothing.
      for (let i = 0; i < 2; i += 1) expect(await sup.mutation(api.commercialFacilities.ask, { companyId, jobId: days["2027-03-31"]!.jobId, cleanerId: ana })).toMatchObject({ respondBy: null, needsManager: expect.stringMatching(/closed then: Inventory day/) });
      expect(await t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.key?.startsWith("shift-exception:")).length)).toBe(1);
      expect(await t.run(async (ctx) => (await ctx.db.query("assignments").collect()).filter((row) => row.jobId === days["2027-03-31"]!.jobId).length)).toBe(0);

      const own = await sup.mutation(api.commercialWorkOrders.create, { companyId, propertyId: b.hq, kind: "other", title: "Fix the lobby light", key: key() });
      const decide = (who: As, orderId: Id<"workOrders">) => who.mutation(api.commercialWorkOrders.decide, { companyId, orderId, revision: 1, approve: true, assigneeId: null, dueAt: null });
      expect(await refusal(decide(sup, own.orderId))).toMatch(/You asked for this one/);
      const other = await as.mutation(api.commercialWorkOrders.create, { companyId, propertyId: b.hq, kind: "other", title: "Replace the mat", key: key() });
      await decide(sup, other.orderId);
      const elsewhere = await as.mutation(api.commercialWorkOrders.create, { companyId, propertyId: b.annex, kind: "other", title: "Annex mat", key: key() });
      expect(await refusal(decide(sup, elsewhere.orderId))).toBe("Not found.");
    });
  });

  it("tell a limited person only about their own branch, and send them no company-wide digest", async () => {
    await withLinkSecret(async () => {
      const b = await twoBranches();
      const { companyId, t } = b;
      await b.person("austin", "manager", { branchIds: [b.austin], propertyIds: [] });
      const austin = await memberNamed(b, "austin");
      const annexJob = (await shifts(b, b.plans[1]!))["2027-03-29"]!.jobId;
      const hqJob = (await shifts(b, b.plans[0]!))["2027-03-29"]!.jobId;
      const reached = (input: object) => t.run(async (ctx) => {
        const { planned, skipped } = await notifyMembers(ctx as never, { companyId, ...input } as never);
        return [...planned, ...skipped].map((row) => row.memberId);
      });
      expect(await reached({ event: "dispatch_escalation", ref: hqJob, key: "a" })).toContain(austin);
      const others = await reached({ event: "dispatch_escalation", ref: annexJob, key: "b" });
      expect(others).not.toContain(austin);
      expect(others.length).toBeGreaterThan(0);
      expect(await reached({ event: "weekly_digest", key: "c" })).not.toContain(austin);
    });
  });

  it("answer nothing from the other branch in any read there is", async () => {
    await withLinkSecret(async () => {
      const b = await twoBranches();
      const { companyId, as, t } = b;
      const annexJob = (await shifts(b, b.plans[1]!))["2027-03-29"]!.jobId;
      const [task, invoice] = await t.run(async (ctx) => [
        await ctx.db.insert("tasks", { companyId, agent: "dispatch", title: "Call Lone Star Dental", about: { table: "customers", id: b.dallasClient }, completionCondition: "Called", status: "open", nextAction: "Call them", dueAt: NOW, createdAt: NOW }),
        await ctx.db.insert("invoices", { companyId, customerId: b.dallasClient, status: "open", lines: [], taxRateBps: 0, totals: { subtotalCents: 9_900, discountCents: 0, taxCents: 0, totalCents: 9_900, paidCents: 0, refundedCents: 0, creditedCents: 0, balanceCents: 9_900, processingCents: 0 }, revision: 1, createdAt: NOW, updatedAt: NOW }),
      ]);
      await t.run(async (ctx) => void (await ctx.db.insert("clientNotes", { companyId, customerId: b.dallasClient, text: "Lone Star likes mornings", createdBy: (await ctx.db.query("members").first())!._id, createdAt: NOW } as never).catch(() => null)));
      const austin = await b.person("austin", "manager", { branchIds: [b.austin], propertyIds: [] });
      const ids: Record<string, string> = { customers: b.dallasClient, properties: b.annex, jobs: annexJob, cleaners: b.dee, recurringPlans: b.plans[1]!, tasks: task, invoices: invoice, branches: b.dallas };
      const leaks: string[] = [];
      let asked = 0;
      let whole = 0;
      const marks = [/Lone Star/, /\bDee\b/, /2 Main St/, new RegExp(b.annex), new RegExp(b.dallasClient), new RegExp(b.dee), new RegExp(annexJob)];
      for (const [path, load] of Object.entries(import.meta.glob("./*.ts"))) {
        if (path.includes(".test.") || /schema|http|crons|\.config/.test(path)) continue;
        const file = path.slice(2, -3);
        for (const [name, fn] of Object.entries((await load()) as Record<string, { isQuery?: boolean; isPublic?: boolean; exportArgs?: () => string }>)) {
          if (!fn?.isQuery || !fn.isPublic || !fn.exportArgs) continue;
          const shape = JSON.parse(fn.exportArgs()) as V;
          const fields = (shape as unknown as { value: Record<string, unknown> }).value;
          if (!fields?.companyId || !fields.viewBranchId) continue;
          const ref = (api as unknown as Record<string, Record<string, typeof api.customers.list>>)[file]![name]!;
          // With every filter it takes, and with none of them.
          for (const every of [true, false]) {
            const args = fill(shape, "", every, ids);
            if (args === undefined) continue;
            asked += 1;
            const read = (who: As, extra: object = {}) => who.query(ref, { companyId, ...(args as object), ...extra } as never).then((value) => JSON.stringify(value) ?? "", () => "");
            const named = (words: string) => marks.filter((mark) => mark.test(words)).map(String).join(" ").slice(0, 160);
            const owners = named(await read(as));
            // Where the Owner is told about Dallas, leaving it out means something.
            if (!owners) continue;
            whole += 1;
            const limited = named(await read(austin));
            if (limited) leaks.push(`limited ${file}.${name}: ${limited}`);
            const looking = named(await read(as, { viewBranchId: b.austin }));
            if (looking) leaks.push(`looking ${file}.${name}: ${looking}`);
          }
        }
      }
      if (process.env.SWEEP_COUNTS) process.stderr.write(`READS ${asked} asked, ${whole} naming Dallas\n`);
      expect({ leaks, enough: asked > 500 && whole > 60 }, `${asked} asked, ${whole} where the Owner is told about Dallas`).toEqual({ leaks: [], enough: true });
    });
  }, 60_000);

  it("let nobody change the other branch through any change there is", async () => {
    await withLinkSecret(async () => {
      const b = await twoBranches();
      const { companyId, t } = b;
      const annexJob = (await shifts(b, b.plans[1]!))["2027-03-29"]!.jobId;
      const austin = await b.person("austin", "manager", { branchIds: [b.austin], propertyIds: [] });
      const ids: Record<string, string> = { customers: b.dallasClient, properties: b.annex, jobs: annexJob, cleaners: b.dee, recurringPlans: b.plans[1]!, branches: b.dallas };
      const theirs = Object.values(ids);
      const state = () =>
        t.run(async (ctx) => {
          const out: Record<string, unknown> = {};
          for (const id of theirs) out[id] = await ctx.db.get(id as Id<"customers">);
          return JSON.stringify(out);
        });
      const before = await state();
      const done: string[] = [];
      let tried = 0;
      for (const [path, load] of Object.entries(import.meta.glob("./*.ts"))) {
        if (path.includes(".test.") || /schema|http|crons|\.config/.test(path)) continue;
        const file = path.slice(2, -3);
        for (const [name, fn] of Object.entries((await load()) as Record<string, { isMutation?: boolean; isPublic?: boolean; exportArgs?: () => string }>)) {
          if (!fn?.isMutation || !fn.isPublic || !fn.exportArgs) continue;
          const shape = JSON.parse(fn.exportArgs()) as V;
          if (!(shape as unknown as { value: Record<string, unknown> }).value?.viewBranchId) continue;
          for (const every of [true, false]) {
            const args = fill(shape, "", every, ids);
            if (args === undefined || !theirs.some((id) => JSON.stringify(args).includes(id))) continue;
            tried += 1;
            const ref = (api as unknown as Record<string, Record<string, typeof api.customers.create>>)[file]![name]!;
            await austin.mutation(ref, { companyId, ...(args as object) } as never).then(
              () => done.push(`${file}.${name}`),
              () => null,
            );
          }
        }
      }
      if (process.env.SWEEP_COUNTS) process.stderr.write(`CHANGES ${tried} tried\n`);
      expect({ done, same: (await state()) === before, enough: tried > 80 }, `${tried} tried`).toEqual({ done: [], same: true, enough: true });
    });
  }, 60_000);

  it.runIf(process.env.BRANCH_SCREENS_OUT)("records what each new screen reads", async () => {
    await withLinkSecret(async () => {
      const b = await twoBranches();
      const { companyId, as } = b;
      await b.person("Morgan", "manager", { branchIds: [b.dallas], propertyIds: [] });
      const sup = await b.person("Riley", "office", { branchIds: [], propertyIds: [b.hq, b.annex] });
      await as.mutation(api.members.setRole, { companyId, memberId: await memberNamed(b, "Riley"), role: "supervisor" });
      await addMember(b.t, as, companyId, "Sam", "office");
      const ana = await b.t.run(async (ctx) => (await ctx.db.query("cleaners").collect()).filter((row) => row.name !== "Dee").map((row) => row._id));
      await sup.mutation(api.commercialFacilities.save, { companyId, propertyId: b.hq, revision: 0, teams: [{ regularIds: [ana[0]!], backupIds: [ana[1]!] }] });
      const asOf = Date.parse("2027-03-28T18:00:00Z");
      vi.setSystemTime(asOf);
      const job = (await shifts(b, b.plans[0]!))["2027-03-29"]!.jobId;
      await sup.mutation(api.commercialFacilities.ask, { companyId, jobId: job, cleanerId: ana[0]! });
      const view = await sup.query(api.commercialFacilities.view, { companyId, propertyId: b.hq, asOf });
      writeFileSync(
        process.env.BRANCH_SCREENS_OUT!,
        `${JSON.stringify(
          {
            recordedAt: asOf,
            propertyId: b.hq,
            customerId: b.customerId,
            jobId: job,
            "branches:setup": await as.query(api.branches.setup, { companyId }),
            "branches:list": await as.query(api.branches.list, { companyId }),
            "branches:of": await as.query(api.branches.of, { companyId, record: { kind: "client", id: b.customerId } }),
            "members:list": await as.query(api.members.list, { companyId }),
            supervisor: {
              "branches:list": await sup.query(api.branches.list, { companyId }),
              "commercialFacilities:board": await sup.query(api.commercialFacilities.board, { companyId, asOf }),
              "commercialFacilities:view": view,
              "commercialFacilities:work": await sup.query(api.commercialFacilities.work, { companyId, jobId: job, asOf }),
              "commercialFacilities:happened": await sup.query(api.commercialFacilities.happened, { companyId, propertyId: b.hq, asOf }),
              "commercialFacilities:replacements": await sup.query(api.commercialFacilities.replacements, { companyId, jobId: job, asOf }),
              "commercialContracts:forSetup": await sup.query(api.commercialContracts.forSetup, { companyId, setupId: b.setupId }),
              "commercialContracts:month": await sup.query(api.commercialContracts.month, { companyId, contractId: b.contractId, siteKey: "hq", month: "2027-03" }),
              "commercialInspections:forProperty": await sup.query(api.commercialInspections.forProperty, { companyId, propertyId: b.hq, asOf }),
              "commercialSupplies:overview": await sup.query(api.commercialSupplies.overview, { companyId }),
              "commercialSupplies:forPlace": await sup.query(api.commercialSupplies.forPlace, { companyId, propertyId: b.hq }),
              "commercialWorkOrders:list": await sup.query(api.commercialWorkOrders.list, { companyId }),
            },
          },
          null,
          1,
        )}\n`,
      );
    });
  });
});
