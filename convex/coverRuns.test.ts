/**
 * @vitest-environment edge-runtime
 *
 * When Dispatch's agent is started to find cover, and when it isn't. A run costs the company credits, and one started for
 * each withdrawn offer made a cleaner's own answer wait on the state of the AI model (load test, December 29, 2026).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, setup } from "../tests/dispatchHarness";
import { HOUR, JOB_START, NOW } from "../tests/harness";
import { MODEL_BREAKER, MODEL_REPEAT_MS, MODEL_REST_MS, modelReady, noteModelFailure } from "./agents/runtime/takeover";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { issueLink, tokenFor } from "./lib/dispatch/links";
import { BREAKER_THRESHOLD } from "./lib/providerBreaker";

vi.setConfig({ testTimeout: 30_000 });

const reads = vi.hoisted(() => ({ breaker: 0 }));
vi.mock("./lib/providerBreaker", async (original) => {
  const real = await original<typeof import("./lib/providerBreaker")>();
  return { ...real, breakerState: (...args: Parameters<typeof real.breakerState>) => { reads.breaker += 1; return real.breakerState(...args); } };
});

type S = Awaited<ReturnType<typeof setup>>;
const NAMES = ["Lena", "Rosa", "Mia", "Noor"] as const;

let undo = () => {};
beforeEach(() => {
  undo = dispatchTestEnv();
  process.env.AGENT_LLM_PROVIDER = "mock";
  process.env.AGENT_EVENTS_DEFAULT = "on";
});
afterEach(() => {
  delete process.env.AGENT_LLM_PROVIDER;
  undo();
});

/** A visit with these cleaners on it, and each one's offer link. */
async function visit(s: S, requiredCrew: number, crew: Partial<Record<(typeof NAMES)[number], "offered" | "accepted">>) {
  return s.t.run(async (ctx) => {
    const jobId = await ctx.db.insert("jobs", { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "As booked", requiredSkills: [], startsAt: JOB_START, endsAt: JOB_START + HOUR, requiredCrew, status: "scheduled", createdAt: NOW });
    const on = {} as Record<(typeof NAMES)[number], { id: Id<"assignments">; token: string }>;
    for (const [name, status] of Object.entries(crew) as [(typeof NAMES)[number], "offered" | "accepted"][]) {
      const id = await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: s.cleaners[name], status, scope: "As booked", payCents: 8000, offeredAt: NOW, respondBy: Date.now() + HOUR, ...(status === "accepted" ? { respondedAt: NOW } : {}), jobStartsAt: JOB_START });
      const link = (await issueLink(ctx, { assignment: (await ctx.db.get(id))!, purpose: "offer", expiresAt: Date.now() + HOUR, actor: { kind: "system" } }))!;
      on[name] = { id, token: (await tokenFor(link))! };
    }
    return { jobId, on };
  });
}
const runs = (s: S) => s.t.run(async (ctx) => (await ctx.db.query("agentRuns").collect()).map((row) => row.entityKey));

describe("Dispatch's agent looks for cover only where a visit needs it", () => {
  it("starts nothing when a cleaner takes the last place, and their answer never reads the AI model's state", async () => {
    const s = await setup([...NAMES]);
    const { jobId, on } = await visit(s, 1, { Lena: "offered", Rosa: "offered", Mia: "offered", Noor: "offered" });
    reads.breaker = 0;
    expect((await s.t.mutation(api.links.acceptOffer, { token: on.Lena.token })).status).toBe("accepted");
    expect((await s.job(jobId)).assignments.map((row) => row.status).sort()).toEqual(["accepted", "cancelled", "cancelled", "cancelled"]);
    expect(await runs(s)).toEqual([]);
    expect(reads.breaker).toBe(0);
  });

  it("starts nothing for a visit that was called off, or that needs fewer cleaners now", async () => {
    const s = await setup([...NAMES]);
    const off = await visit(s, 2, { Lena: "accepted", Rosa: "offered" });
    await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId: off.jobId, reason: "The customer asked" });
    const fewer = await visit(s, 2, { Mia: "accepted", Noor: "offered" });
    await s.as.mutation(api.jobs.edit, { companyId: s.companyId, jobId: fewer.jobId, expectedStartsAt: JOB_START, requiredCrew: 1 });
    expect((await s.job(fewer.jobId)).assignments.map((row) => row.status).sort()).toEqual(["accepted", "cancelled"]);
    expect(await runs(s)).toEqual([]);
  });

  it("still starts one when a place really opens: a cleaner is taken off, or an offer is withdrawn with places left", async () => {
    const s = await setup([...NAMES]);
    const taken = await visit(s, 1, { Lena: "accepted" });
    await s.as.mutation(api.assignments.release, { companyId: s.companyId, assignmentId: taken.on.Lena.id, reason: "Wrong person" });
    expect(await runs(s)).toEqual([`assignments:${taken.on.Lena.id}`]);
    const short = await visit(s, 2, { Mia: "accepted", Noor: "offered" });
    await s.as.mutation(api.assignments.release, { companyId: s.companyId, assignmentId: short.on.Noor.id, reason: "Asked the wrong person" });
    expect(await runs(s)).toEqual([`assignments:${taken.on.Lena.id}`, `assignments:${short.on.Noor.id}`]);
  });
});

describe("The AI model's shared record while it is down", () => {
  it("is written until it is known to be down, then rarely, and rests as long as before", async () => {
    const s = await setup(["Lena"]);
    const row = () => s.t.run(async (ctx) => (await ctx.db.query("providerBreakers").withIndex("by_provider", (q) => q.eq("provider", MODEL_BREAKER)).unique())!);
    const fail = (now: number) => s.t.run((ctx) => noteModelFailure(ctx, "No answer", now));
    const ready = (now: number) => s.t.run((ctx) => modelReady(ctx, now));
    const at = Date.now();
    for (let i = 0; i < BREAKER_THRESHOLD; i += 1) await fail(at + i);
    const opened = await row();
    expect(opened).toMatchObject({ state: "open", failures: BREAKER_THRESHOLD });
    // Forty runs already under way fail in the next few seconds: the record a cleaner's answer may be reading stays still.
    for (let i = 0; i < 40; i += 1) await fail(at + 100 + i * 100);
    expect(await row()).toEqual(opened);
    expect(await ready(at + 10_000)).toBe(false);
    // Still down later: written again, so the rest is counted from then.
    const later = at + MODEL_REPEAT_MS + BREAKER_THRESHOLD;
    await fail(later);
    expect((await row()).lastFailureAt).toBe(later);
    expect(await ready(later + MODEL_REST_MS - 1)).toBe(false);
    expect(await ready(later + MODEL_REST_MS)).toBe(true);
    // After the rest, one more failure rests it again.
    await fail(later + MODEL_REST_MS + 1);
    expect(await ready(later + MODEL_REST_MS + 2)).toBe(false);
  });
});
