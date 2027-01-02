/**
 * @vitest-environment edge-runtime
 *
 * Proposals in any order: edited, priced by hand, approved, sent, sent again, answered from old and current pages, expired,
 * withdrawn, signed and started. After every step: an answer binds only the version the client read, prices nobody approved are
 * never sent, an accepted proposal has one setup, and service runs only at the price accepted, once for each site.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, readyCleaner, start, withLinkSecret, type T } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { linkToken } from "./lib/sales/links";
import { blankSpec, type Spec } from "./lib/services/spec";

type As = Awaited<ReturnType<typeof company>>["as"];
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const DAY = 86_400_000;
const SEEDS = (process.env.FUZZ_SEEDS ?? "5,7").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 40);
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

/** Commercial cleaning by area: $0.10 a square foot, 30 labor-minutes per 1,000, walkthrough above 20,000. */
function officeSpec(patch: Partial<Spec> = {}): Spec {
  return {
    ...blankSpec("commercial"),
    name: "Office cleaning",
    summary: "Nightly office cleaning.",
    included: [{ id: "trash", label: "Empty trash and recycling", section: "Every visit", requiresPhoto: false }],
    excluded: ["Window exteriors"],
    pricing: { method: "per_area", unit: "sq_ft", rateMillicents: 10_000, laborMinutesPer1000: 30, walkthroughAbove: 20_000 },
    modifiers: { ...blankSpec("commercial").modifiers, recurring: { enabled: true, options: [{ schedule: "every_7_days", discount: { kind: "percent", value: 0 } }] } },
    ...patch,
  };
}

function turnoverSpec(): Spec {
  return {
    ...blankSpec("short_term_rental"),
    name: "Turnover",
    summary: "Clean and reset between stays.",
    visitWord: "turnover",
    included: [{ id: "beds", label: "Make the beds", section: "Bedrooms", requiresPhoto: true }],
    excluded: [],
    pricing: { method: "per_unit", unitWord: "turnover", unitCents: 0, baseCents: 9500, minimumUnits: 0, laborMinutesPerUnit: 0, baseLaborMinutes: 120 },
  };
}

async function setup() {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  const office = await publish(owner.as, owner.companyId, officeSpec());
  const turnover = await publish(owner.as, owner.companyId, turnoverSpec());
  const home = await publish(owner.as, owner.companyId, homeSpec());
  await readyCleaner(owner.as, owner.companyId, "Ana");
  await readyCleaner(owner.as, owner.companyId, "Bo");
  return { t, ...owner, keys: { office, turnover, home } };
}

async function client(as: As, companyId: Id<"companies">, segment: "commercial" | "office" | "str", sites: { line1: string }[]) {
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Northwind Offices", kind: segment === "str" ? "short_term_rental" : "commercial", email: "ops@northwind.example" });
  const propertyIds: Id<"properties">[] = [];
  for (const site of sites) propertyIds.push(await as.mutation(api.properties.create, { companyId, customerId, kind: segment === "str" ? "short_term_rental" : "commercial", address: { line1: site.line1, city: "Austin", region: "TX", postalCode: "78701" } }));
  const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "proposal", segment, customerId });
  return { customerId, propertyIds, draftId };
}

async function saveBody(as: As, companyId: Id<"companies">, draftId: Id<"salesDrafts">, proposal: Record<string, unknown>) {
  const draft = await as.query(api.sales.draft, { companyId, draftId });
  return as.mutation(api.sales.saveDraft, { companyId, draftId, revision: draft.draft.revision, body: { ...draft.draft.body, proposal } });
}

type Content = { customRates: boolean; sites: { key: string; priceCents: number | null; initialCharge: { cents: number } | null }[] };

describe("proposals, in any order", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => vi.useRealTimers());

  it.each(SEEDS)("binds clients and prices to what was read and approved (seed %i)", async (seed) => {
    await withLinkSecret(async () => {
      const next = random(seed);
      const pick = <V,>(from: readonly V[]): V | undefined => from[Math.floor(next() * from.length)];
      const { t, as, companyId, keys } = await setup();
      const manager = await addMember(t, as, companyId, "manager-1", "manager");
      const office = await addMember(t, as, companyId, "office-1", "office");
      const deals = [await client(as, companyId, "commercial", [{ line1: "1 Main St" }, { line1: "2 Main St" }]), await client(as, companyId, "commercial", [{ line1: "3 Side St" }, { line1: "4 Side St" }])];
      /** What each client's open tab last showed them. */
      const reading = new Map<number, { token: string; version: number; hash: string }>();
      const accepted = new Map<string, { version: number; hash: string }>();
      const done: string[] = [];
      let refusals = 0;
      const read = () => t.run(async (ctx) => ({
        proposals: await ctx.db.query("proposals").collect(), versions: await ctx.db.query("proposalVersions").collect(), setups: await ctx.db.query("serviceSetups").collect(),
        plans: await ctx.db.query("recurringPlans").collect(), planVersions: await ctx.db.query("recurringPlanVersions").collect(), approvals: await ctx.db.query("approvals").collect(), agreements: await ctx.db.query("agreements").collect(),
        messages: (await ctx.db.query("messages").collect()).filter((row) => row.purpose === "proposal_sent"), invoices: await ctx.db.query("invoices").collect(),
      }));
      for (let n = 0; n < STEPS; n += 1) {
        const was = await read();
        const i = Math.floor(next() * deals.length);
        const deal = deals[i];
        const draft = await as.query(api.sales.draft, { companyId, draftId: deal.draftId });
        const proposal = was.proposals.find((row) => row.draftId === deal.draftId);
        const row = was.setups.find((one) => one.proposalId === proposal?._id);
        const who = pick([["owner", as], ["manager", manager], ["manager", manager], ["office", office]] as const)!;
        // Once a deal is accepted most of the work is its setup.
        const roll = row && next() < 0.6 ? 0.78 + next() * 0.15 : proposal?.status === "sent" && next() < 0.55 ? 0.53 + next() * 0.22 : next();
        let name = "";
        let work: (() => Promise<unknown>) | null = null;
        let then = () => {};
        if (roll < 0.16 || !draft.draft.body.proposal) {
          name = "edit";
          const custom = next() < 0.4;
          const sites = deal.propertyIds.slice(0, next() < 0.5 ? 1 : 2).map((propertyId, at) => ({ key: `s${at}`, propertyId, label: `Site ${at}`, serviceKey: keys.office, input: { area: pick([3000, 5000, 8000])! }, cadence: { kind: "weekly", weekdays: [2] }, ...(next() < 0.5 ? { initialChargeCents: 15_000 } : {}), ...(custom ? { customRateCents: pick([25_000, 60_000])!, customReason: "Agreed on the phone" } : {}) }));
          work = () => saveBody(who[1] as As, companyId, deal.draftId, { sites, terms: { invoiceFrequency: pick(["monthly", "per_visit"])!, startTogether: next() < 0.3, expiresInDays: 7 } });
        } else if (roll < 0.3) { name = "save"; work = () => who[1].mutation(api.proposals.saveVersion, { companyId, draftId: deal.draftId, revision: draft.draft.revision }); }
        else if (roll < 0.44 && proposal) { name = "send"; work = () => who[1].mutation(api.proposals.send, { companyId, proposalId: proposal._id, version: proposal.latestVersion, clientKey: `click-${n}` }); }
        else if (roll < 0.52) { const approval = pick(was.approvals.filter((one) => one.status === "pending")); if (approval) { const decision = next() < 0.75 ? ("approved" as const) : ("skipped" as const); name = decision; work = () => who[1].mutation(api.approvals.decide, { companyId, approvalId: approval._id, decision }); } }
        else if (roll < 0.62 && proposal?.publicId) { const token = (await linkToken("proposal", proposal.publicId))!; const page = await t.query(api.proposals.publicView, { token }); if (page) { name = "client opens"; reading.set(i, { token, version: page.version, hash: page.hash }); work = () => t.mutation(api.proposals.viewed, { token }); } }
        else if (roll < 0.76 && reading.has(i)) {
          const tab = reading.get(i)!;
          const kind = pick(["accept", "accept", "accept", "changes", "decline"] as const)!;
          name = `client ${kind}s v${tab.version}`;
          work = () => t.mutation(api.proposals.respond, { token: tab.token, version: tab.version, hash: tab.hash, kind, name: "Jo", authorized: true, ...(kind === "changes" ? { note: "Thursdays" } : {}) });
          if (kind === "accept") then = () => { if (!accepted.has(proposal!._id)) accepted.set(proposal!._id, tab); };
        } else if (roll >= 0.76 && roll < 0.775 && proposal) { name = "withdraw"; work = () => who[1].mutation(api.proposals.withdraw, { companyId, proposalId: proposal._id, reason: "Changed" }); }
        else if (row && ((roll >= 0.775 && roll < 0.96) || (roll < 0.52 && row.status === "open"))) {
          const site = pick(row.sites)!;
          const signed = was.agreements.find((one) => one._id === row.agreementId)?.workflow === "signed";
          const missing = !row.agreementId ? "agreement" : !signed ? "sign" : row.billing !== "done" ? "billing" : site.access !== "done" ? "access" : "start";
          const step = next() < 0.7 ? missing : pick(["agreement", "sign", "billing", "access", "start", "start"] as const)!;
          name = `${step} ${site.key}`;
          if (step === "agreement") work = () => who[1].mutation(api.proposals.prepareAgreement, { companyId, setupId: row._id });
          else if (step === "sign") { const { agreementId } = row; if (agreementId) work = () => t.run((ctx) => ctx.db.patch(agreementId, { workflow: "signed" })); }
          else if (step === "start") { const startDate = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10); work = () => who[1].mutation(api.proposals.activateSite, { companyId, setupId: row._id, siteKey: site.key, startDate, arrivalMinute: 18 * 60 }); }
          else work = () => who[1].mutation(api.proposals.markStep, { companyId, setupId: row._id, step, ...(step === "access" ? { siteKey: site.key } : {}), done: next() < 0.85 });
        } else if (roll >= 0.96 || (roll >= 0.94 && !row)) { const days = pick([1, 3, 8])!; name = `${days} days pass`; vi.setSystemTime(Date.now() + days * DAY); await t.mutation(internal.proposals.sweep, {}); }
        const at = Date.now();
        if (work) {
          const answers = await Promise.allSettled(next() < 0.25 ? [work(), work()] : [work()]);
          for (const answer of answers) if (answer.status === "rejected") {
            refusals += 1;
            if ((answer.reason as { data?: unknown }).data === undefined) throw new Error(`FAULT at step ${n} (${who[0]}: ${name}), after ${done.slice(-6).join(" > ")}: ${String(answer.reason).slice(0, 500)}`);
          }
          if (answers.some((answer) => answer.status === "fulfilled")) then(); else name += " refused";
        } else if (!name.endsWith("pass")) name = "";
        await settle(t);
        if (name) done.push(`${who[0]} ${name} #${i}`);
        const now = await read();
        const where = `seed ${seed}, step ${n}: ${done.slice(-14).join(" > ")}`;
        for (const one of now.proposals) {
          const setups = now.setups.filter((other) => other.proposalId === one._id);
          const before = was.proposals.find((other) => other._id === one._id);
          expect(setups.length, `${where}: a proposal that is ${one.status} has ${setups.length} setups`).toBe(one.status === "accepted" ? 1 : 0);
          if (before?.status === "accepted") expect([one.status, one.acceptedVersion], `${where}: an accepted proposal changed`).toEqual(["accepted", before.acceptedVersion]);
          const version = now.versions.find((other) => other.proposalId === one._id && other.version === one.sentVersion);
          if (one.status === "sent" && before?.expiresAt !== one.expiresAt) {
            const content = version!.content as Content;
            const byOwner = who[0] === "owner";
            const approved = now.approvals.some((approval) => approval.status === "approved" && approval.proposal?.kind === "proposal_rates" && approval.proposal.hash === version!.hash);
            expect(!content.customRates || byOwner || approved, `${where}: a price nobody approved was sent`).toBe(true);
            expect(now.messages.length, `${where}: it says sent and nobody was emailed`).toBe(was.messages.length + 1);
          }
          if (one.status === "accepted") {
            const tab = accepted.get(one._id);
            const bound = now.versions.find((other) => other.proposalId === one._id && other.version === one.acceptedVersion)!;
            expect([one.acceptedVersion, bound.hash], `${where}: accepted something other than what the client read`).toEqual([tab?.version, tab?.hash]);
            if (before?.status !== "accepted") expect(one.expiresAt!, `${where}: accepted after it expired`).toBeGreaterThanOrEqual(at);
            const plans = now.plans.filter((plan) => plan.setupId === setups[0]._id);
            expect(plans.length, `${where}: a site's service started more than once`).toBe(setups[0].sites.filter((site) => site.planId).length);
            for (const site of setups[0].sites) {
              if (!site.planId) continue;
              expect(now.agreements.find((agreement) => agreement._id === setups[0].agreementId)?.workflow, `${where}: service started without a signed agreement`).toBe("signed");
              expect(now.planVersions.find((other) => other.planId === site.planId)!.visitPriceCents, `${where}: service started at another price`).toBe((bound.content as Content).sites.find((other) => other.key === site.key)!.priceCents);
            }
          }
        }
        const owed = now.setups.flatMap((one) => one.sites.filter((site) => site.planId).map((site) => (now.versions.find((other) => other.proposalId === one.proposalId && other.version === one.version)!.content as Content).sites.find((other) => other.key === site.key)!.initialCharge?.cents ?? 0)).filter(Boolean);
        expect(now.invoices.map((invoice) => invoice.totals.subtotalCents), `${where}: the one-time charges drafted aren't those of the sites that started`).toEqual(owed);
        expect(now.plans.length, `${where}: a plan belongs to no accepted proposal`).toBe(now.setups.flatMap((one) => one.sites).filter((site) => site.planId).length);
      }
      if (process.env.FUZZ_OUT) (await import("node:fs")).appendFileSync(process.env.FUZZ_OUT, `${JSON.stringify({ seed, refusals, confirmed: (await read()).plans.length, accepted: accepted.size, done })}\n`);
    });
  }, 120_000);
});
