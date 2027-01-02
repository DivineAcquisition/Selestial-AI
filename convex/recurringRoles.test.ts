/**
 * R13: who may do what in Recurring (docs/recurring/10-roles.md). Two companies and every kind of person in them, against every
 * function Recurring has: what opens, what is refused, and that a refusal wrote nothing. Every public function must be listed
 * here, so a new one fails until somebody decides who it is for.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { addMember, company, person, staffWith } from "../tests/harness";
import { client, clientsPlan, prepared, recurringEnv, salesPlan, settle, shop, type As, type Shop } from "../tests/recurringHarness";
import { api } from "./_generated/api";

let restore: () => void;
beforeEach(() => void (restore = recurringEnv()));
afterEach(() => restore());

/** everyone: any member. office: day-to-day work. manager_looks: a Manager reading, whatever their areas. manager. books: the Owner, or whoever was given Revenue. owner. */
type Who = "everyone" | "office" | "manager_looks" | "manager" | "books" | "owner";
const MATRIX: Record<string, Who> = {
  "recurring.access": "everyone",
  "recurring.prepare": "manager",
  "recurring.overview": "everyone",
  "recurring.issues": "everyone",
  "recurring.takeIssue": "office",
  "recurring.setIssueAside": "manager",
  "recurring.plans": "everyone",
  "recurring.plan": "everyone",
  "recurring.planVisits": "everyone",
  "recurring.planActivity": "everyone",
  "recurring.visits": "everyone",
  "recurring.undecidedDays": "everyone",
  "recurring.nextDays": "everyone",
  "recurringChanges.preview": "everyone",
  "recurringControls.list": "everyone",
  "recurringControls.set": "owner",
  "recurringEnroll.save": "manager",
  "recurringEnroll.drop": "manager",
  "recurringEnroll.open": "manager_looks",
  "recurringEnroll.get": "manager_looks",
  "recurringEnroll.review": "manager",
  "recurringEnroll.start": "manager",
  "recurringMoney.summary": "books",
  "recurringMoney.prepareMoney": "books",
  "recurringMoney.series": "books",
  "recurringMoney.bills": "books",
  "recurringMoney.scheduled": "books",
  "recurringMoney.bill": "books",
  "recurringMoney.askBank": "books",
  "recurringMoney.forPlan": "books",
  "recurringMoney.stopCard": "owner",
  "recurringMoney.runCheck": "books",
  "recurringMoney.checks": "books",
  "recurringMoney.settleDifference": "owner",
  "memberships.offers": "everyone",
  "memberships.saveOffer": "owner",
  "memberships.publishOffer": "owner",
  "memberships.archiveOffer": "owner",
  "memberships.forPlan": "everyone",
  "memberships.members": "everyone",
  "memberships.adjust": "owner",
  "memberships.useFor": "manager",
  "memberships.stopUsing": "manager",
  "memberships.settleRefunded": "owner",
  "memberships.changeVersion": "manager",
  "memberships.current": "everyone",
  "planLinks.forPlan": "everyone",
  "planLinks.make": "manager",
  "planLinks.address": "manager",
  "planLinks.end": "manager",
  "planLinks.answer": "manager",
};
const OPEN_TO_A_LINK = ["planLinks.view", "planLinks.ask"];
const STAFF = ["recurringHealth.overview", "recurringHealth.tryAgain"];

it("lists every function Recurring opens to anyone", () => {
  const found: string[] = [];
  for (const file of readdirSync(join(process.cwd(), "convex")).filter((name) => /^(recurring|memberships|planLinks)\w*\.ts$/.test(name))) {
    const source = readFileSync(join(process.cwd(), "convex", file), "utf8");
    for (const match of source.matchAll(/^export const (\w+) = (\w+)\(\{/gm)) if (!match[2]!.startsWith("internal") && /(Query|Mutation|Action)$/.test(match[2]!)) found.push(`${file.slice(0, -3)}.${match[1]}`);
  }
  expect(found.sort()).toEqual([...Object.keys(MATRIX), ...OPEN_TO_A_LINK, ...STAFF].sort());
});

async function world() {
  const s = await shop();
  const where = await client(s);
  const ref = `service:${await clientsPlan(s, where)}`;
  await salesPlan(s, where);
  await settle(s.t);
  await prepared(s);
  await s.as.mutation(api.recurringControls.set, { companyId: s.companyId, control: "memberships", on: true, reason: "Trying" });
  const beta = await company(s.t, "owner-b", "Beta Cleaning");
  const terms = { name: "Two a month", summary: "", serviceId: s.serviceId, alsoServiceIds: [], cadence: "every_14_days" as const, monthlyCents: 100, visits: 1, extraVisitDiscountBps: 0, firstClean: null, propertyKinds: [], rolloverMonths: 0, mostHeld: 0, minimumMonths: 0, cancellation: "Tell us", atEnd: "expire" as const };
  const ids = await s.t.run(async (ctx) => {
    const base = { companyId: s.companyId, customerId: where.customerId };
    const now = Date.now();
    const member = (await ctx.db.query("members").collect())[0]!;
    const invoiceId = await ctx.db.insert("invoices", { ...base, propertyId: where.propertyId, status: "open", lines: [], taxRateBps: 0, totals: { subtotalCents: 0, discountCents: 0, taxCents: 0, totalCents: 0, paidCents: 0, processingCents: 0, refundedCents: 0, creditedCents: 0, balanceCents: 0 }, revision: 1, createdAt: now, updatedAt: now } as never);
    const paymentId = await ctx.db.insert("payments", { ...base, invoiceId, amountCents: 100, method: "cash", source: "manual", status: "succeeded", clientKey: "roles-key-0001", refundedCents: 0, createdAt: now, updatedAt: now } as never);
    const plan = (await ctx.db.query("servicePlans").collect())[0]!;
    const offerId = await ctx.db.insert("membershipOffers", { companyId: s.companyId, status: "draft", draft: terms, revision: 1, createdBy: member._id, createdAt: now, updatedAt: now });
    const versionId = await ctx.db.insert("membershipVersions", { companyId: s.companyId, offerId, version: 1, terms, hash: "x", publishedBy: member._id, publishedAt: now });
    const membershipId = await ctx.db.insert("memberships", { ...base, propertyId: where.propertyId, planId: plan._id, offerId, versionId, state: "active", startsOn: "2027-03-02", anchorDay: 2, nextPeriodOn: "2027-04-02", revision: 1, createdBy: member._id, createdAt: now, updatedAt: now } as never);
    const lotId = await ctx.db.insert("membershipLots", { ...base, membershipId, versionId, periodFrom: "2027-03-02", periodThrough: "2027-04-01", expiresOn: "2027-04-01", given: 1, reserved: 0, spent: 0, expired: 0, adjusted: 0, createdAt: now, updatedAt: now } as never);
    const differenceId = await ctx.db.insert("moneyDifferences", { ...base, key: "roles", invoiceId, kind: "totals", expectedCents: 0, foundCents: 1, evidence: "", status: "open", firstSeenAt: now, lastSeenAt: now });
    return { offerId, membershipId, lotId, differenceId, invoiceId, paymentId, jobId: (await ctx.db.query("jobs").collect())[0]!._id, memberId: member._id };
  });
  const issue = (await s.as.query(api.recurring.issues, { companyId: s.companyId })).rows[0];
  const draft = await s.as.mutation(api.recurringEnroll.save, { companyId: s.companyId, step: 1 });
  const link = await s.as.mutation(api.planLinks.make, { companyId: s.companyId, ref, can: { skip: true, move: true, pause: true, end: true, extra: true, money: false }, days: 30 });
  const askId = await s.t.run((ctx) => ctx.db.insert("planAsks", { companyId: s.companyId, linkId: link.linkId, customerId: where.customerId, ref, key: "roles-ask-0001", ask: { kind: "extra", words: "Windows" }, state: "waiting", createdAt: Date.now(), updatedAt: Date.now() }));
  const page = { paginationOpts: { numItems: 5, cursor: null } };
  const ARGS: Record<string, Record<string, unknown>> = {
    "recurring.overview": { asOf: Date.now() },
    "recurring.takeIssue": { issueId: issue!.id, memberId: null },
    "recurring.setIssueAside": { issueId: issue!.id, reason: "Looked into" },
    "recurring.plans": page,
    "recurring.plan": { ref },
    "recurring.planVisits": { ref },
    "recurring.planActivity": { ref },
    "recurring.visits": { ...page, from: Date.now(), to: Date.now() + 86_400_000 },
    "recurring.undecidedDays": {},
    "recurring.nextDays": { ref, from: "2027-04-01" },
    "recurringChanges.preview": { ref, change: { kind: "pause", from: "2027-03-20" } },
    "recurringControls.set": { control: "create", on: true, reason: "Trying" },
    "recurringEnroll.save": { step: 1 },
    "recurringEnroll.drop": { draftId: draft.draftId },
    "recurringEnroll.get": { draftId: draft.draftId },
    "recurringEnroll.review": { draftId: draft.draftId, hash: "x" },
    "recurringEnroll.start": { draftId: draft.draftId, hash: "x" },
    "recurringMoney.summary": {},
    "recurringMoney.series": { range: "30" },
    "recurringMoney.bills": { ...page, tab: "drafts" },
    "recurringMoney.scheduled": page,
    "recurringMoney.bill": { invoiceId: ids.invoiceId },
    "recurringMoney.askBank": { paymentId: ids.paymentId },
    "recurringMoney.forPlan": { ref },
    "recurringMoney.stopCard": { ref },
    "recurringMoney.settleDifference": { differenceId: ids.differenceId, resolution: "Looked into" },
    "memberships.saveOffer": { terms },
    "memberships.publishOffer": { offerId: ids.offerId, expectedRevision: 1 },
    "memberships.archiveOffer": { offerId: ids.offerId, archived: true },
    "memberships.forPlan": { planId: ref.slice(8) },
    "memberships.adjust": { lotId: ids.lotId, units: 1, reason: "Goodwill", key: "roles-key-0001" },
    "memberships.useFor": { membershipId: ids.membershipId, jobId: ids.jobId },
    "memberships.stopUsing": { jobId: ids.jobId },
    "memberships.settleRefunded": { lotId: ids.lotId, invoiceId: ids.invoiceId, keep: true, reason: "Looked" },
    "memberships.changeVersion": { membershipId: ids.membershipId, expectedRevision: 1, versionId: null, agreed: "" },
    "memberships.current": { offerIds: [] },
    "planLinks.forPlan": { ref },
    "planLinks.make": { ref, can: { skip: true, move: true, pause: true, end: true, extra: true, money: false }, days: 30 },
    "planLinks.address": { linkId: link.linkId },
    "planLinks.end": { linkId: link.linkId },
    "planLinks.answer": { askId, done: true },
  };
  return { s, where, ref, beta, ids, ARGS };
}
type World = Awaited<ReturnType<typeof world>>;

/** "open" when it was let in, whatever it then said about the record; "refused" when the person was the reason. */
async function call(w: World, as: As, name: string, companyId = w.s.companyId): Promise<string> {
  const [file, fn] = name.split(".") as [string, string];
  const source = readFileSync(join(process.cwd(), "convex", `${file}.ts`), "utf8");
  const builder = new RegExp(`^export const ${fn} = (\\w+)\\(`, "m").exec(source)![1]!;
  const ref = (api as unknown as Record<string, Record<string, never>>)[file]![fn]!;
  const args = { companyId, ...(w.ARGS[name] ?? {}) };
  try {
    if (/Query$/.test(builder)) await as.query(ref, args as never);
    else await as.mutation(ref, args as never);
    return "open";
  } catch (error) {
    const data = (error as { data?: { code?: string; message?: string } | string }).data;
    const words = typeof data === "string" ? data : (data?.message ?? "");
    const code = typeof data === "string" ? "" : (data?.code ?? "");
    // Not an answer of the app's: this test asked wrongly.
    if (!data) return `broken (${String(error).slice(0, 160)})`;
    return /forbidden|not_allowed|unauthori[sz]ed|unauthenticated|signed_out/.test(code) || /Only the Owner|Only an? |Owner or a Manager|doesn't include|don't have|aren't a member|can't do this|look at|Sign in/i.test(words) || (words === "Not found." && as !== w.s.as) ? "refused" : "open";
  }
}

describe("Every function, for each kind of person", () => {
  const ALLOWED: Record<string, readonly Who[]> = {
    owner: ["everyone", "office", "manager_looks", "manager", "books", "owner"],
    manager: ["everyone", "office", "manager_looks", "manager"],
    office: ["everyone", "office"],
    /** A Manager given Revenue and nothing else: looks at clients and visits, and works the books. */
    "a bookkeeper": ["everyone", "manager_looks", "books"],
    nobody: [],
  };

  it.each(["manager", "office", "a bookkeeper"])("%s", async (kind) => {
    const w = await world();
    const as = kind === "a bookkeeper" ? await addMember(w.s.t, w.s.as, w.s.companyId, "books-1", "manager") : await addMember(w.s.t, w.s.as, w.s.companyId, `${kind}-1`, kind as "manager");
    if (kind === "a bookkeeper") {
      const memberId = (await w.s.t.run((ctx) => ctx.db.query("members").collect())).find((row) => row.userId === "books-1")!._id;
      await w.s.as.mutation(api.members.setAreas, { companyId: w.s.companyId, memberId, areas: ["finance"] });
    }
    const wrong: string[] = [];
    for (const [name, who] of Object.entries(MATRIX)) {
      const answer = await call(w, as, name);
      const want = ALLOWED[kind]!.includes(who) ? "open" : "refused";
      if (answer !== want) wrong.push(`${name}: ${answer}, expected ${want}`);
    }
    expect(wrong).toEqual([]);
  });

  it("nobody from outside: another company's Owner, someone who left, a cleaner's sign-in, and no sign-in", async () => {
    const w = await world();
    const left = await addMember(w.s.t, w.s.as, w.s.companyId, "left-1", "manager");
    await w.s.t.run(async (ctx) => {
      const row = (await ctx.db.query("members").collect()).find((one) => one.userId === "left-1")!;
      await ctx.db.patch(row._id, { status: "removed" } as never).catch(() => ctx.db.delete(row._id));
    });
    const before = await w.s.t.run(async (ctx) => JSON.stringify([await ctx.db.query("recurringControls").collect(), await ctx.db.query("recurringDrafts").collect(), await ctx.db.query("planLinks").collect(), await ctx.db.query("recurringIssues").collect()]));
    const wrong: string[] = [];
    for (const [who, as] of [["another Owner", w.beta.as], ["someone who left", left], ["a cleaner", w.s.t.withIdentity(person("cleaner-1"))], ["no one", w.s.t as unknown as As]] as const)
      for (const name of Object.keys(MATRIX)) {
        const [file, fn] = name.split(".") as [string, string];
        const builder = new RegExp(`^export const ${fn} = (\\w+)\\(`, "m").exec(readFileSync(join(process.cwd(), "convex", `${file}.ts`), "utf8"))![1]!;
        const ref = (api as unknown as Record<string, Record<string, never>>)[file]![fn]!;
        const args = { companyId: w.s.companyId, ...(w.ARGS[name] ?? {}) };
        const answer = await (/Query$/.test(builder) ? as.query(ref, args as never) : as.mutation(ref, args as never)).then(() => "open", () => "refused");
        if (answer !== "refused") wrong.push(`${who}: ${name}`);
      }
    expect(wrong).toEqual([]);
    const after = await w.s.t.run(async (ctx) => JSON.stringify([await ctx.db.query("recurringControls").collect(), await ctx.db.query("recurringDrafts").collect(), await ctx.db.query("planLinks").collect(), await ctx.db.query("recurringIssues").collect()]));
    expect(after).toBe(before);
  }, 60_000);

  it("an Owner asking with another company's plan, bill, draft and page gets nothing of theirs", async () => {
    const w = await world();
    const wrong: string[] = [];
    for (const name of Object.keys(w.ARGS)) {
      const args = w.ARGS[name]!;
      if (!("ref" in args || "invoiceId" in args || "draftId" in args || "linkId" in args || "paymentId" in args || "planId" in args)) continue;
      const [file, fn] = name.split(".") as [string, string];
      const builder = new RegExp(`^export const ${fn} = (\\w+)\\(`, "m").exec(readFileSync(join(process.cwd(), "convex", `${file}.ts`), "utf8"))![1]!;
      const ref = (api as unknown as Record<string, Record<string, never>>)[file]![fn]!;
      const answer = await (/Query$/.test(builder) ? w.beta.as.query(ref, { companyId: w.beta.companyId, ...args } as never) : w.beta.as.mutation(ref, { companyId: w.beta.companyId, ...args } as never)).then((value: unknown) => JSON.stringify(value), () => null);
      if (answer !== null && /Dana|Elm|12 Elm/.test(answer)) wrong.push(name);
      // The only ones that answer at all say there is nothing here.
      if (answer !== null && !["planLinks.forPlan"].includes(name)) wrong.push(`${name} answered ${answer.slice(0, 80)}`);
    }
    expect(wrong).toEqual([]);
  });

  it("someone limited to one address sees that plan and not the other, and no company-wide count", async () => {
    const w = await world();
    const other = await client(w.s, "Ravi Patel", "90 Oak Ave");
    const theirs = `service:${await clientsPlan(w.s, other, { startsOn: "2027-03-10" })}`;
    await settle(w.s.t);
    const as = await addMember(w.s.t, w.s.as, w.s.companyId, "limited-1", "manager");
    await w.s.t.run(async (ctx) => {
      const row = (await ctx.db.query("members").collect()).find((one) => one.userId === "limited-1")!;
      await ctx.db.patch(row._id, { scope: { branchIds: [], propertyIds: [w.where.propertyId] } });
    });
    const rows = (await as.query(api.recurring.plans, { companyId: w.s.companyId, paginationOpts: { numItems: 50, cursor: null } })).page;
    expect(rows.length).toBe(2);
    expect(JSON.stringify(rows)).not.toMatch(/Ravi|Oak/);
    expect((await as.query(api.recurring.overview, { companyId: w.s.companyId, asOf: Date.now() })).plans).toBeNull();
    const answer = await as.query(api.recurring.plan, { companyId: w.s.companyId, ref: theirs }).then(() => "open", () => "refused");
    expect(answer).toBe("refused");
    expect(JSON.stringify(await as.query(api.recurring.issues, { companyId: w.s.companyId }))).not.toMatch(/Ravi|Oak/);
  });

  it("Selestial's staff see counts and company names, and a member sees none of it", async () => {
    const w = await world();
    await staffWith(w.s.t, { subject: "staff-1", email: "ops@selestial.test", name: "Ops" }, []);
    const look = await w.s.t.withIdentity(person("staff-1", { email: "ops@selestial.test" })).query(api.recurringHealth.overview, {});
    expect(look.on).toBe(true);
    expect(JSON.stringify(look)).not.toMatch(/Dana|Elm|\$|cents/i);
    for (const as of [w.s.as, w.beta.as]) expect(await as.query(api.recurringHealth.overview, {}).then(() => "open", () => "refused")).toBe("refused");
  });
});
export type { Shop };
