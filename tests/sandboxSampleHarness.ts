/** Shared by convex/sandboxSample*.test.ts: a sandbox backend, a company like the test company there, and the loader's io. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, vi } from "vitest";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { templateById } from "../convex/lib/services/templates";
import { batchOf, KINDS } from "../scripts/sandbox-data/batch.mjs";
import { session } from "../scripts/sandbox-data/core.mjs";
import { person, TERMS, type T, workTextsAllowed } from "./harness";

/** Thursday, December 24, 2026, 13:00 in New York. */
export const SAMPLE_NOW = Date.UTC(2026, 11, 24, 18, 0);
export const SANDBOX_ENV = {
  CONVEX_CLOUD_URL: "https://quiet-sandbox-456.convex.cloud",
  SANDBOX: "on",
  SANDBOX_DEPLOYMENT: "quiet-sandbox-456",
  SANDBOX_FOUNDERS: "owner-s@example.com, other@example.com",
  ACTION_LINK_SECRET: "sandbox-sample-test-secret-0123456789abcdef",
  PUBLIC_FORM_SECRET: "sandbox-sample-test-form-secret-0123456789",
} as const;

export function sandboxForEachTest(now = SAMPLE_NOW) {
  vi.setConfig({ testTimeout: 300_000 });
  let saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    saved = Object.fromEntries(Object.keys(SANDBOX_ENV).map((key) => [key, process.env[key]]));
    Object.assign(process.env, SANDBOX_ENV);
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

/** A batch from the real generator, small enough for a test and never written to the repository. */
export function generated(options: { seed?: string; customers?: number; cleaners?: number; start?: string; timezone?: string } = {}) {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sandbox-sample-")), "batch");
  execFileSync("python3", ["scripts/sandbox-data/generate.py", "--seed", options.seed ?? "861835b93b", "--customers", String(options.customers ?? 80), "--cleaners", String(options.cleaners ?? 12), "--timezone", options.timezone ?? "America/New_York", "--start", options.start ?? "2026-12-24", "--out", out], { stdio: "pipe" });
  const read = (name: string) => fs.readFileSync(path.join(out, name), "utf8");
  const batch = batchOf(JSON.parse(read("manifest.json")), Object.fromEntries(KINDS.map((kind: string) => [kind, read(`${kind}.csv`)])), read("agent-inputs.jsonl"));
  fs.rmSync(path.dirname(out), { recursive: true, force: true });
  return batch;
}

/** The names the test company's own drafts go by, where the template says something longer. */
const SERVICE_NAMES: Record<string, string> = { "com-office": "Office cleaning", "str-turnover": "Turnover clean" };

type As = ReturnType<T["withIdentity"]>;

/** A company as the sandbox's test company is: Expand, template services in draft, five ready cleaners in one ZIP. */
export async function sandboxCompany(t: T, subject = "owner-s", name = "Test Cleaning"): Promise<{ as: As; companyId: Id<"companies"> }> {
  const as = t.withIdentity(person(subject));
  const companyId = await as.mutation(api.companies.create, { name, timezone: "America/New_York", acceptTerms: TERMS });
  // The test company in the sandbox is on Expand, as its simulated billing left it.
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
  for (const templateId of ["res-standard", "res-deep", "com-office", "str-turnover"]) {
    const template = templateById(templateId)!;
    await as.mutation(api.services.startDraft, { companyId, category: template.category, spec: { ...template.spec, name: SERVICE_NAMES[templateId] ?? template.spec.name }, origin: "template", templateId });
  }
  for (const [person, days, from, to, hourly] of [
    ["Tessa Marlowe", [1, 2, 3, 4, 5], 7, 18, 2200],
    ["Omar Fennick", [1, 2, 3, 4, 5, 6], 7, 21, 2100],
    ["Lucia Brandt", [0, 1, 2, 3, 4, 5, 6], 8, 18, null],
    ["Devon Pryce", [1, 2, 3, 4, 5], 8, 21, null],
    ["Hana Whitlock", [2, 3, 4], 8, 15, 1950],
  ] as [string, number[], number, number, number | null][]) {
    const cleanerId = await as.mutation(api.cleaners.create, { companyId, name: person, engagement: hourly ? "employee" : "contractor", skills: ["residential", "office"], serviceAreas: ["21224"] });
    await as.mutation(api.cleaners.setStatus, { companyId, cleanerId, status: "ready" });
    await as.mutation(api.availability.setWeek, { companyId, cleanerId, windows: days.map((weekday) => ({ weekday, startMinute: from * 60, endMinute: to * 60 })) });
    await workTextsAllowed(as, companyId, cleanerId);
    await as.mutation(api.cleaners.setPay, { companyId, cleanerId, pay: hourly ? { kind: "hourly", hourlyCents: hourly } : { kind: "share", shareBps: 4500 } });
  }
  return { as, companyId };
}

export function ioFor(t: T, as: As) {
  return {
    query: (name: string, args: Record<string, unknown>) => as.query(makeFunctionReference<"query">(name), args),
    mutation: (name: string, args: Record<string, unknown>) => as.mutation(makeFunctionReference<"mutation">(name), args),
    upload: (_url: string, text: string) => t.run((ctx) => ctx.storage.store(new Blob([text], { type: "text/csv" }))),
    wait: async () => {
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    },
    now: () => Date.now(),
  };
}

export function loaderFor(t: T, as: As, companyId: Id<"companies">, batch: ReturnType<typeof generated>, holder = 7, log?: (words: string) => void) {
  return session({ io: ioFor(t, as), batch, companyId, holder, log });
}
