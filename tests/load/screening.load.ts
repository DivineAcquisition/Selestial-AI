/**
 * Ten thousand applications in one company beside another company's, then a mixed load that grows from 10 to 50 to 100
 * people working at once: lists, counts, opening applicants, new applications arriving, answers corrected, holds and bulk
 * actions, and the hiring path filling its openings. Afterwards the lists are compared with the records by hand, nobody of
 * the other company was ever returned, and no opening was given twice.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { ACTIVE_STAGES, type Answers } from "../../convex/lib/recruiter/schema";
import type { ApplicantFilter } from "../../convex/lib/recruiter/match/schema";
import { accept, buildSearch, FITS, hiring, hiringCompany, onPath, screened, screeningTestEnv, seed, signAhead, signAsWorker, type Hiring } from "../screeningHarness";

const COUNT = Number(process.env.STRESS_APPLICATIONS ?? 10_000);
const MINUTES = Number(process.env.STRESS_MINUTES ?? 10);
const RAMP = [10, 50, 100] as const;
const OPENINGS = 90;
/** How long a person takes before their next click, on average. 0 has everyone click without stopping. */
const PAUSE = Number(process.env.STRESS_PAUSE ?? 2000);
/** The public page takes 300 new applicants a role an hour (convex/applyPublic.ts), and refuses more in words. Kept under it, a third for each step of the ramp. */
const PAGE_TAKES = 270;

type Sample = { step: string; ms: number };
const at = (sorted: number[], share: number) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)] ?? 0;
const summary = (samples: Sample[]) =>
  Object.fromEntries([...new Set(samples.map((row) => row.step))].sort().map((step) => {
    const ms = samples.filter((row) => row.step === step).map((row) => row.ms).sort((a, b) => a - b);
    return [step, { calls: ms.length, p50: Math.round(at(ms, 0.5)), p95: Math.round(at(ms, 0.95)), p99: Math.round(at(ms, 0.99)), max: Math.round(ms[ms.length - 1]) }];
  }));

const answersAt = (index: number): Answers => ({
  ...FITS, email: `p${index}@seed.test`, jobsPerWeek: 1 + (index % 6),
  availableHours: index % 3 === 0 ? ["Saturday 09:00-16:00", "Sunday 09:00-16:00"] : index % 3 === 1 ? ["Saturday 09:00-16:00"] : ["Tuesday 09:00-16:00"],
  "f.turnover_tasks": index % 5 === 0 ? ["None of these yet"] : ["Short-term rental or hotel turnovers"],
});
const WEEKEND: Omit<ApplicantFilter, "needId"> = { open: true, shift: { days: ["Saturday", "Sunday"], match: "all", from: 600, to: 900 }, jobsMin: 3, scoreMin: 80 };

describe("at volume", () => {
  let undo: () => void;
  let s: Hiring;
  let b: Awaited<ReturnType<typeof hiringCompany>>;
  let ids: Id<"applications">[];
  const report: Record<string, unknown> = { applications: COUNT, pauseMs: PAUSE, note: "convex-test in one process with Convex's transaction limits enforced; timings are one thread on this machine, not a deployment" };

  beforeAll(async () => {
    undo = screeningTestEnv();
    vi.useRealTimers();
    s = await hiring({ limits: true, openings: OPENINGS });
    // Any hour of the day, so a run at night still sends. The rest of the company's settings stay.
    await s.t.run(async (ctx) => ctx.db.patch(s.companyId, { recruiter: { ...((await ctx.db.get(s.companyId))!.recruiter ?? {}), sendDays: [] } }));
    await screened(s);
    const from = performance.now();
    ids = await seed(s, COUNT, (index) => ({ answers: answersAt(index) }), { chunk: 100 });
    b = await hiringCompany(s.t, { subject: "owner-b", name: "Beta Cleaning", handle: "beta" });
    await screened(b as unknown as Hiring);
    await seed(b as unknown as Hiring, 200, (index) => ({ answers: answersAt(index), name: `Beta ${index}` }));
    report.seedSeconds = Math.round((performance.now() - from) / 1000);
    const start = performance.now();
    report.buildSteps = await buildSearch(s);
    await buildSearch(b);
    report.buildSeconds = Math.round((performance.now() - start) / 1000);
  }, 20 * 60_000);
  afterAll(async () => {
    const { writeFileSync } = await import("node:fs").catch(() => ({ writeFileSync: null }));
    if (process.env.STRESS_OUT && writeFileSync) writeFileSync(process.env.STRESS_OUT, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    undo();
  });

  const countAll = async (who: Pick<Hiring, "as" | "companyId">, filter: ApplicantFilter) => {
    let after: string | null = null;
    let matched = 0;
    let looked = 0;
    for (;;) {
      const got: { matched: number; looked: number; next: string | null; done: boolean } = await who.as.query(api.applicantSearch.count, { companyId: who.companyId, filter, after });
      matched += got.matched;
      looked += got.looked;
      if (got.done) return { matched, looked };
      after = got.next;
    }
  };

  it("answers over everyone within Convex's limits for one call, first page and last", async () => {
    const samples: Sample[] = [];
    const time = async <T,>(step: string, run: () => Promise<T>): Promise<T> => { const from = performance.now(); const got = await run(); samples.push({ step, ms: performance.now() - from }); return got; };
    const filter: ApplicantFilter = { ...WEEKEND, needId: s.needId };
    for (let index = 0; index < 20; index += 1) {
      await time("first page, everyone", () => s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter: { open: true }, sort: "newest" }));
      await time("first page, weekend filter", () => s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter, sort: "newest" }));
      await time("first page, by role match", () => s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter: { ...filter }, sort: "score" }));
      await time("one stretch of a count", () => s.as.query(api.applicantSearch.count, { companyId: s.companyId, filter }));
      await time("lists with their counts, one stretch", () => s.as.query(api.applicantSearch.views, { companyId: s.companyId, needId: s.needId }));
    }
    const expected = ids.filter((_, index) => index % 3 === 0 && 1 + (index % 6) >= 3 && 40 + (index % 5 === 0 ? 0 : 30) + 20 + 10 >= 80);
    expect(await countAll(s, filter)).toEqual({ matched: expected.length, looked: COUNT });
    // Every page to the very end: the last ones are as reachable as the first.
    const seen: string[] = [];
    let after: string | null = null;
    for (;;) {
      const got: { rows: { applicationId: string }[]; next: string | null; done: boolean } = await time("a page, anywhere", () => s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter, sort: "newest", after, limit: 100 }));
      seen.push(...got.rows.map((row) => row.applicationId));
      if (got.done) break;
      after = got.next;
    }
    expect(seen).toEqual([...expected].reverse());
    // One applicant at a time, start to finish: sent in, screened and in the Owner's list in the same change.
    for (let index = 0; index < 12; index += 1) {
      await time("sent in and in the list", async () => {
        const { applicationId } = await s.apply(`alone${index}@load.test`, { jobsPerWeek: 5 }, { name: `Alone ${index}` });
        const row = await s.t.run((ctx) => ctx.db.query("applicationSearch").withIndex("by_application", (q) => q.eq("applicationId", applicationId)).first());
        expect(row?.evaluationId).toBeDefined();
      });
    }
    report.oneAtATime = summary(samples);
  });

  it(`stays right for ${MINUTES} minutes as the number of people working goes from 10 to 50 to 100`, async () => {
    await s.as.mutation(api.hiringPath.setCompany, { companyId: s.companyId, on: true });
    await signAhead(s);
    await onPath(s, "skip_interview_auto", { seats: OPENINGS });
    /** People with an offer in their inbox, and those who took it: they accept it, then read and sign their agreement. */
    const offered: { email: string; name: string }[] = [];
    const joined: { email: string; name: string }[] = [];
    const manager = await s.manager();
    const people = [s.as, manager];
    const samples: Record<number, Sample[]> = {};
    const failures: string[] = [];
    const leaked: string[] = [];
    const submitted: { id: Id<"applications">; at: number; visible: number }[] = [];
    const theirs = new Set((await s.t.run((ctx) => ctx.db.query("applicants").withIndex("by_company_email", (q) => q.eq("companyId", b.companyId)).collect())).map((row) => row.name));
    let serial = 0;
    let stop = false;
    // What the deployment does by itself on its schedule, all the while.
    const schedule = (async () => {
      while (!stop) {
        await s.t.mutation(internal.hiringPath.sweep, {});
        await s.t.mutation(internal.applicantSearch.sweep, {});
        // Still far more often than the deployment does (every 5 minutes and every hour).
        for (let waited = 0; waited < 60 && !stop; waited += 1) await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    })();
    for (const clients of RAMP) {
      const kept: Sample[] = (samples[clients] = []);
      const until = performance.now() + (MINUTES * 60_000) / RAMP.length;
      const time = async <T,>(step: string, run: () => Promise<T>): Promise<T | undefined> => {
        const from = performance.now();
        try {
          return await run();
        } catch (error) {
          const words = (error as { data?: { message?: string } }).data?.message;
          // A refusal in words is an answer; anything else is a fault.
          if (!words) failures.push(`${step}: ${String(error).slice(0, 200)}`);
          return undefined;
        } finally {
          kept.push({ step, ms: performance.now() - from });
        }
      };
      const work = async (client: number) => {
        let turn = client;
        while (performance.now() < until) {
          const as = people[client % people.length];
          turn += 7;
          switch (turn % 10) {
            case 0: case 1: case 2: {
              const page = await time("filtered first page", () => as.query(api.applicantSearch.page, { companyId: s.companyId, filter: { ...WEEKEND, needId: s.needId }, sort: turn % 2 ? "newest" : "score" }));
              for (const row of page?.rows ?? []) if (row.name && theirs.has(row.name)) leaked.push(row.name);
              break;
            }
            case 3:
              await time("count, one stretch", () => as.query(api.applicantSearch.count, { companyId: s.companyId, filter: { open: true, needId: s.needId } }));
              break;
            case 4:
              await time("open an applicant", () => as.query(api.applications.get, { companyId: s.companyId, applicationId: ids[(turn * 31) % ids.length] }));
              break;
            case 5: {
              const other = await time("the other company's list", () => b.as.query(api.applicantSearch.page, { companyId: b.companyId, filter: { open: true }, sort: "newest" }));
              for (const row of other?.rows ?? []) if (!row.name?.startsWith("Beta")) leaked.push(`${row.name} in the other company`);
              break;
            }
            case 6:
              await time("record an answer", () => as.mutation(api.screeningRules.record, { companyId: s.companyId, applicationId: ids[(turn * 17) % ids.length], key: "jobsPerWeek", value: 1 + (turn % 6), source: "phone" }));
              break;
            case 7: {
              const id = ids[(turn * 13) % ids.length];
              await time("hold or release", async () => ((await s.t.run((ctx) => ctx.db.get(id)))?.hold ? as.mutation(api.applications.releaseHold, { companyId: s.companyId, applicationId: id }) : as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: id, decision: "hold", reason: "Load" })));
              break;
            }
            case 8: {
              const next = offered.shift();
              if (next) {
                const token = await time("accept an offer", () => accept(s, next.email));
                const done = token ? await time("sign the agreement", () => signAsWorker(s, token, next.name)) : undefined;
                if (done?.complete) joined.push(next);
                else failures.push(`accept and sign: ${next.email} didn't finish`);
                break;
              }
            }
            // Nobody has an offer to answer yet: someone new applies instead
            default: {
              if (serial >= (PAGE_TAKES / RAMP.length) * (RAMP.indexOf(clients) + 1)) {
                await time("filtered first page", () => as.query(api.applicantSearch.page, { companyId: s.companyId, filter: { ...WEEKEND, needId: s.needId }, sort: "newest" }));
                break;
              }
              // A new application, form and all; then how long until the Owner's list has them.
              const n = (serial += 1);
              const from = performance.now();
              const sent = await time("send in an application", () => s.apply(`load${n}@load.test`, { jobsPerWeek: 5 }, { name: `Load Person ${n}` }));
              if (sent) {
                const row = await s.t.run((ctx) => ctx.db.query("applicationSearch").withIndex("by_application", (q) => q.eq("applicationId", sent.applicationId)).first());
                submitted.push({ id: sent.applicationId, at: from, visible: row?.evaluationId ? performance.now() - from : Infinity });
                await s.settle();
                const route = await s.t.run((ctx) => ctx.db.query("hiringRoutes").withIndex("by_application", (q) => q.eq("applicationId", sent.applicationId)).first());
                if (route?.offerId) offered.push({ email: sent.email, name: `Load Person ${n}` });
              }
            }
          }
          // A person reads before the next click: one to three seconds. STRESS_PAUSE=0 takes even that away.
          await new Promise((resolve) => setTimeout(resolve, 5 + PAUSE * (0.5 + ((turn * 37) % 100) / 100)));
        }
      };
      await Promise.all(Array.from({ length: clients }, (_, client) => work(client)));
    }
    stop = true;
    await schedule;
    for (let index = 0; index < 60; index += 1) {
      await s.t.finishInProgressScheduledFunctions();
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await s.t.mutation(internal.hiringPath.sweep, {});
    await s.t.finishInProgressScheduledFunctions();

    const visible = submitted.map((row) => row.visible).sort((x, y) => x - y);
    report.mixed = Object.fromEntries(Object.entries(samples).map(([clients, rows]) => [`${clients} people`, { minutes: Math.round((MINUTES / RAMP.length) * 10) / 10, calls: rows.length, ...summary(rows) }]));
    report.sentIn = { count: submitted.length, untilInTheList: { p50: Math.round(at(visible, 0.5)), p95: Math.round(at(visible, 0.95)), max: Math.round(visible[visible.length - 1] ?? 0) } };
    report.failures = { count: failures.length, first: failures.slice(0, 5) };
    // Every agreement: one for each person who joined, signed by them first and for the company after, under the one approval.
    const papers = await s.t.run(async (ctx) => ({ agreements: await ctx.db.query("agreements").collect(), links: await ctx.db.query("agreementSigningLinks").collect(), handoffs: await ctx.db.query("onboardingHandoffs").collect() }));
    report.agreements = { joined: joined.length, handoffs: papers.handoffs.length, agreements: papers.agreements.length, signed: papers.agreements.filter((row) => row.workflow === "signed").length };
    expect(leaked).toEqual([]);
    expect(failures).toEqual([]);
    expect(joined.length).toBeGreaterThan(0);
    expect(papers.agreements).toHaveLength(papers.handoffs.length);
    expect(papers.agreements.filter((row) => row.workflow === "signed")).toHaveLength(joined.length);
    for (const agreement of papers.agreements) {
      const [worker, company] = ["worker", "company"].map((role) => papers.links.find((link) => link.agreementId === agreement._id && link.signerEmail === agreement.parties.find((party) => party.role === role)!.email)?.signature);
      if (company) expect(worker && worker.at <= company.at && company.standing?.version === 1, agreement.title).toBe(true);
    }
    expect(visible.every(Number.isFinite)).toBe(true);

    // Openings: never one too many, however many arrived at once, and nobody was turned down.
    const end = await s.t.run(async (ctx) => ({
      offers: (await ctx.db.query("hiringOffers").collect()).filter((row) => row.needId === s.needId && (row.status === "sent" || row.status === "accepted")),
      routes: await ctx.db.query("hiringRoutes").collect(),
      declined: (await ctx.db.query("messages").collect()).filter((row) => row.purpose === "application_decline").length,
      open: (await Promise.all(ACTIVE_STAGES.map((stage) => ctx.db.query("applications").withIndex("by_company_stage", (q) => q.eq("companyId", s.companyId).eq("stage", stage)).collect()))).flat().length,
      repaired: (await ctx.db.query("applicationSearchState").collect()).reduce((sum, row) => sum + row.repaired, 0),
    }));
    report.openings = { openings: OPENINGS, given: end.offers.length, inLine: end.routes.filter((row) => row.state === "capacity").length, onThePath: end.routes.length, where: end.routes.reduce<Record<string, number>>((sum, row) => { const key = row.code ? `${row.state}: ${row.code}` : row.state; sum[key] = (sum[key] ?? 0) + 1; return sum; }, {}) };
    report.repairedRows = end.repaired;
    expect(end.offers.length).toBeLessThanOrEqual(OPENINGS);
    expect(end.offers.length).toBe(Math.min(OPENINGS, end.routes.length));
    expect(new Set(end.offers.map((row) => row.applicationId)).size).toBe(end.offers.length);
    // Everyone who applied meets every requirement: each has an offer or a place in line, and none is lost in between.
    expect(end.routes.filter((row) => row.state === "capacity" || end.offers.some((offer) => offer.applicationId === row.applicationId)).length).toBe(end.routes.length);
    expect(end.declined).toBe(0);
    // The list after all of it is the records after all of it.
    expect((await countAll(s, { open: true })).matched).toBe(end.open);
    expect(end.repaired).toBe(0);
  });
});
