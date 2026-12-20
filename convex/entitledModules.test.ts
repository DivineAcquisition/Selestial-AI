/**
 * @vitest-environment edge-runtime
 *
 * An agent's or plan feature's own records can be changed only on a plan that includes it (convex/lib/billing/entitledModules.ts,
 * docs/billing/plan-access-matrix.md). A Launch (Essentials) company runs its clients, services, bookings and visits; it can't
 * open a Retention case, change Care's setup, run Quality, prepare Marketing, use Creative Studio or start Prospector, from
 * any screen or script. Reads stay open. The expected outcomes below are written out by hand, not read from the catalog, so
 * a catalog mistake fails here.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, refusal, seedVisit, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { ENTITLED_MODULES, ENTITLED_PREFIX_EXCEPTIONS, ENTITLED_PREFIXES } from "./lib/billing/entitledModules";

const COMPANY_BUILDERS = /\b(companyQuery|companyMutation|managerQuery|managerMutation|ownerQuery|ownerMutation)\b/;
const COMPANY_WRITE = /= (companyMutation|managerMutation|ownerMutation)\(/;

describe("every agent workspace module is held to the plan", () => {
  const dir = join(process.cwd(), "convex");
  const modules = readdirSync(dir)
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .map((file) => file.replace(/\.ts$/, ""));

  it("takes its company builders from entitledBuilders with the requirement the registry names", () => {
    for (const [name, requires] of Object.entries(ENTITLED_MODULES)) {
      const source = readFileSync(join(dir, `${name}.ts`), "utf8");
      const direct = source.match(/import \{([^}]*)\} from "\.\/lib\/builders";/)?.[1] ?? "";
      expect(COMPANY_BUILDERS.test(direct), `${name} imports company builders directly`).toBe(false);
      const literal = "agent" in requires ? `{ agent: "${requires.agent}" }` : `{ feature: "${requires.feature}" }`;
      expect(source, name).toContain(`= entitledBuilders(${literal});`);
    }
  });

  it("no module named for a gated agent registers company writes without being listed", () => {
    for (const name of modules) {
      if (!ENTITLED_PREFIXES.some((prefix) => name.startsWith(prefix))) continue;
      if (name in ENTITLED_MODULES) continue;
      expect(name in ENTITLED_PREFIX_EXCEPTIONS, `${name} is neither in ENTITLED_MODULES nor an explained exception`).toBe(true);
      expect(COMPANY_WRITE.test(readFileSync(join(dir, `${name}.ts`), "utf8")), `${name} registers a company write but is listed as an exception`).toBe(false);
    }
  });

  it("only entitled modules use entitledBuilders", () => {
    for (const name of modules) {
      if (name in ENTITLED_MODULES) continue;
      expect(readFileSync(join(dir, `${name}.ts`), "utf8").includes("entitledBuilders("), `${name} uses entitledBuilders but is not in ENTITLED_MODULES`).toBe(false);
    }
  });
});

type Plan = "recruiter" | "essentials" | "operate" | "expand";
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });

async function onPlan(plan: Plan) {
  const t = start();
  const owner = await company(t, "owner-e", "Echo Cleaning");
  billing.seed(owner.companyId, { plan, grant: 1000 });
  await sync(t, owner.companyId);
  return { t, ...owner };
}

/** One write each workspace offers, with arguments its validator accepts. */
const WRITES = {
  retention: (s: Awaited<ReturnType<typeof onPlan>>) => s.as.mutation(api.retentionAgent.reconcileNow, { companyId: s.companyId }),
  care: (s: Awaited<ReturnType<typeof onPlan>>) => s.as.mutation(api.clientCare.saveSetup, { companyId: s.companyId, settings: {}, expectedRevision: 0 }),
  quality: (s: Awaited<ReturnType<typeof onPlan>>) => s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: {} }),
  qualityComms: (s: Awaited<ReturnType<typeof onPlan>>) => s.as.mutation(api.qualityComms.startQuoReading, { companyId: s.companyId, readDays: 7 }),
  marketing: (s: Awaited<ReturnType<typeof onPlan>>) => s.as.mutation(api.marketingResearch.uploadUrl, { companyId: s.companyId }),
  googleAds: (s: Awaited<ReturnType<typeof onPlan>>) => s.as.mutation(api.googleAds.refreshResults, { companyId: s.companyId, accountId: "123" }),
  creative: (s: Awaited<ReturnType<typeof onPlan>>) => s.as.mutation(api.creative.uploadUrl, { companyId: s.companyId }),
  prospector: (s: Awaited<ReturnType<typeof onPlan>>) => s.as.mutation(api.prospector.start, { companyId: s.companyId }),
} as const;

/** Written out by hand: which plans may change each workspace's records today. Prospector and Quality are on Operate and Expand. */
const EXPECTED: Record<keyof typeof WRITES, Record<Plan, boolean>> = {
  retention: { recruiter: false, essentials: false, operate: true, expand: true },
  care: { recruiter: false, essentials: false, operate: true, expand: true },
  quality: { recruiter: false, essentials: false, operate: true, expand: true },
  qualityComms: { recruiter: false, essentials: false, operate: true, expand: true },
  marketing: { recruiter: false, essentials: false, operate: true, expand: true },
  googleAds: { recruiter: false, essentials: false, operate: true, expand: true },
  creative: { recruiter: false, essentials: false, operate: true, expand: true },
  prospector: { recruiter: false, essentials: false, operate: true, expand: true },
};

/** A refusal because of the plan or the agent's release, as opposed to anything the write itself goes on to say. */
const PLAN_REFUSAL = /isn't part of the|not released yet|is not available yet|needs an active plan|part of Operate|Recruiter plan/;

async function outcome(run: Promise<unknown>): Promise<"allowed" | string> {
  try {
    await run;
    return "allowed";
  } catch (error) {
    const words = await refusal(Promise.reject(error));
    return PLAN_REFUSAL.test(words) ? words : "allowed";
  }
}

describe("each plan against each agent workspace", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  for (const plan of ["recruiter", "essentials", "operate", "expand"] as const) {
    it(`${plan}: refuses exactly the workspaces the plan leaves out`, async () => {
      const s = await onPlan(plan);
      for (const [name, write] of Object.entries(WRITES) as [keyof typeof WRITES, (typeof WRITES)[keyof typeof WRITES]][]) {
        const result = await outcome(write(s));
        if (EXPECTED[name][plan]) expect(result, `${plan} → ${name}`).toBe("allowed");
        else expect(result, `${plan} → ${name}`).not.toBe("allowed");
      }
      // Eight writes against a fresh backend: the first plan's run also loads every module, so it gets more than 5 seconds.
    }, 30_000);
  }

  it("Launch runs the business: clients, properties, cleaners and a scheduled visit, and reads what it can't change", async () => {
    const s = await onPlan("essentials");
    const visit = await seedVisit(s.as, s.companyId);
    expect(await s.t.run((ctx) => ctx.db.get(visit.jobId))).toMatchObject({ customerId: visit.customerId });
    expect(await refusal(s.as.mutation(api.retentionAgent.openCase, { companyId: s.companyId, customerId: visit.customerId, jobId: visit.jobId, description: "Kitchen missed", origin: "staff" }))).toMatch(/Retention isn't part of the Launch plan\. Records already here stay readable/);
    // Reads of a workspace the plan leaves out stay open.
    await s.as.query(api.retentionAgent.cases, { companyId: s.companyId, asOf: NOW, view: "attention" });
    await s.as.query(api.quality.overview, { companyId: s.companyId });
  });

  it("a verified Quality bonus opens Quality and nothing else", async () => {
    // On Launch, so that agents Operate includes (Prospector, since December 18, 2026) stay closed.
    const s = await onPlan("essentials");
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { agentBonuses: [{ agent: "quality", reason: "early_user", since: NOW }] }));
    expect(await outcome(WRITES.quality(s))).toBe("allowed");
    expect(await outcome(WRITES.prospector(s))).not.toBe("allowed");
    expect(await outcome(WRITES.retention(s))).not.toBe("allowed");
  });

  it("a write that winds work down stays open on a plan without the agent", async () => {
    const s = await onPlan("essentials");
    expect(await outcome(s.as.mutation(api.prospector.pauseOutreach, { companyId: s.companyId, days: 7 }))).not.toMatch(PLAN_REFUSAL);
    expect(await outcome(s.as.mutation(api.marketingMeta.disconnect, { companyId: s.companyId }))).not.toMatch(/Marketing isn't part/);
  });

  it("a company with no verified plan is refused where live billing requires a plan, and only there", async () => {
    const t = start();
    const fresh = await company(t, "owner-f", "Foxtrot Cleaning");
    expect(await outcome(fresh.as.mutation(api.retentionAgent.reconcileNow, { companyId: fresh.companyId }))).toBe("allowed");
    vi.stubEnv("AGENT_PLAN_REQUIRED", "on");
    try {
      expect(await outcome(fresh.as.mutation(api.retentionAgent.reconcileNow, { companyId: fresh.companyId }))).toMatch(/Retention needs an active plan/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
