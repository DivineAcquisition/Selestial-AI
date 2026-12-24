/** @vitest-environment edge-runtime */
/**
 * The presenter demo (docs/presenter/00-architecture.md): who may use it, what a reset builds and retires, and
 * that a scenario moves through the product's real doors with nothing leaving for a real provider.
 */
import { describe, expect, it } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { refusal, start, TERMS } from "../tests/harness";
import { outsider, presenter, resetAs, secondPresenter, settle, demoBackendForEachTest } from "../tests/presenterHarness";
import { CLEANERS, CLIENTS, SEED_VERSION } from "./lib/presenter/dataset";
import { DEMO_NO_NETWORK, installFirewall } from "./lib/presenter/identity";

demoBackendForEachTest();
const second = secondPresenter;

describe("presenter access", () => {
  it("answers only listed presenters with a confirmed email, on every function", async () => {
    const t = start();
    expect(await t.withIdentity(outsider).query(api.presenter.status, {})).toEqual({ state: "demo", presenter: false });
    expect(await refusal(t.withIdentity(outsider).action(api.presenter.reset, { confirm: "RESET" }))).toBe("Not found.");
    // Not a presenter: even the ordinary product refuses them on the demo backend.
    expect(await refusal(t.withIdentity(outsider).mutation(api.companies.create, { acceptTerms: TERMS, name: "Sneaky", timezone: "America/Chicago" }))).toBe("Not found.");
    // A listed address that is not confirmed is not enough.
    expect(await refusal(t.withIdentity({ ...presenter, emailVerified: false }).action(api.presenter.reset, { confirm: "RESET" }))).toBe("Not found.");
    const status = await t.withIdentity(presenter).query(api.presenter.status, {});
    expect(status).toMatchObject({ state: "demo", presenter: true, deployment: "juniper-demo-123", run: null });
  });

  it("is closed everywhere when the settings disagree with the deployment", async () => {
    const t = start();
    process.env.DEMO_DEPLOYMENT = "some-other-deployment";
    expect(await t.withIdentity(presenter).query(api.presenter.status, {})).toMatchObject({ state: "unsafe", presenter: true, reason: expect.stringContaining("some-other-deployment") });
    expect(await refusal(t.withIdentity(presenter).action(api.presenter.reset, { confirm: "RESET" }))).toContain("not configured safely");
    // Nobody can use the product on a backend whose demo settings are unsafe.
    expect(await refusal(t.withIdentity(presenter).mutation(api.companies.create, { acceptTerms: TERMS, name: "Juniper", timezone: "America/Chicago" }))).toContain("not configured safely");
  });

  it("does not exist on production, where the product works as before", async () => {
    const t = start();
    process.env.CONVEX_CLOUD_URL = "https://stoic-gazelle-731.convex.cloud";
    process.env.DEMO_DEPLOYMENT = "stoic-gazelle-731";
    expect(await t.withIdentity(presenter).query(api.presenter.status, {})).toEqual({ state: "off" });
    expect(await refusal(t.withIdentity(presenter).action(api.presenter.reset, { confirm: "RESET" }))).toBe("Not found.");
    expect(await refusal(t.withIdentity(presenter).query(api.presenter.session, {}))).toBe("Not found.");
    // Anyone can still make a company there, as always.
    await t.withIdentity(outsider).mutation(api.companies.create, { acceptTerms: TERMS, name: "Elm Cleaning", timezone: "America/Chicago" });
  });

  it("does not exist on a backend with no demo settings", async () => {
    const t = start();
    delete process.env.PRESENTER_DEMO;
    delete process.env.DEMO_DEPLOYMENT;
    expect(await t.withIdentity(presenter).query(api.presenter.status, {})).toEqual({ state: "off" });
    expect(await refusal(t.withIdentity(presenter).query(api.presenter.readiness, {}))).toBe("Not found.");
  });
});

describe("reset", () => {
  it("builds Juniper Cleaning Co. for the presenter through the product", async () => {
    const t = start();
    const made = await resetAs(t);
    expect(made.counts).toMatchObject({ clients: CLIENTS.length, cleaners: CLEANERS.length, services: 4 });
    expect(made.counts.completedVisits).toBeGreaterThan(40);
    expect(made.counts.upcomingVisits).toBeGreaterThan(20);
    expect(made.counts.invoices).toBeGreaterThan(5);
    const as = t.withIdentity(presenter);
    const session = await as.query(api.presenter.session, {});
    expect(session.run).toMatchObject({ status: "ready", companyId: made.companyId, companyName: "Juniper Cleaning Co.", seedVersion: SEED_VERSION });
    // The presenter is the Owner and the company works in the ordinary app.
    const companies = await as.query(api.companies.mine, {});
    expect(companies.map((row: { name: string }) => row.name)).toEqual(["Juniper Cleaning Co."]);
    // The readiness screen agrees.
    const readiness = await as.query(api.presenter.readiness, {});
    expect(readiness.checks.filter((row: { ok: boolean }) => !row.ok)).toEqual([]);
    expect(readiness.ready).toBe(true);
    await t.run(async (ctx) => {
      const company = (await ctx.db.get(made.companyId))!;
      expect(company).toMatchObject({ plan: "expand", pausedAgents: [], excludeFromCounts: true });
      const jobs = (await ctx.db.query("jobs").collect()).filter((row) => row.companyId === made.companyId);
      // Every visit has its regular cleaner, and nothing was left offered or uncovered by the seed.
      const assignments = (await ctx.db.query("assignments").collect()).filter((row) => row.companyId === made.companyId);
      expect(assignments.every((row) => row.status === "accepted")).toBe(true);
      expect(new Set(assignments.map((row) => row.jobId)).size).toBe(jobs.length);
      // Clients' everyday texts reached Care through the texting webhook once the agents ran: real conversations.
      const care = (await ctx.db.query("careRequests").collect()).filter((row) => row.companyId === made.companyId);
      expect(care.length).toBeGreaterThanOrEqual(3);
      // An applicant whose interview already happened has no "schedule an interview" task left.
      const interviewTasks = (await ctx.db.query("tasks").collect()).filter((row) => row.companyId === made.companyId && row.key?.startsWith("recruiter.interview:") && row.status !== "done" && row.status !== "cancelled");
      expect(interviewTasks.map((row) => row.title)).toEqual(["Schedule an interview with Maya Thompson"]);
      // No Dispatch coverage task is left open on a staffed or finished visit.
      const tasks = (await ctx.db.query("tasks").collect()).filter((row) => row.companyId === made.companyId);
      expect(tasks.filter((row) => row.key?.startsWith("dispatch.cover:") && row.status !== "done" && row.status !== "cancelled")).toEqual([]);
      // No message reached a provider; anything sent went to the demo outbox.
      const messages = (await ctx.db.query("messages").collect()).filter((row) => row.companyId === made.companyId);
      expect(messages.filter((row) => row.status === "delivered")).toEqual([]);
    });
  });

  it("refuses a reset without the confirmation", async () => {
    const t = start();
    expect(await refusal(t.withIdentity(presenter).action(api.presenter.reset, { confirm: "yes" as "RESET" }))).toMatch(/Validator|RESET/);
  });

  it("retires the earlier run: closed at once, its scheduled work cancelled, its links dead, its rows removed", async () => {
    const t = start();
    const first = await resetAs(t);
    const as = t.withIdentity(presenter);
    await as.action(api.presenter.startScenario, { scenario: "dispatch" });
    await settle(t);
    await as.action(api.presenter.advance, { scenario: "dispatch" });
    await settle(t);
    const offer = (await as.query(api.presenter.outbox, {})).find((row) => row.body.includes("/c/offer/"))!;
    const staleToken = offer.body.match(/\/c\/offer\/([A-Za-z0-9_.-]+)/)![1].replace(/\.+$/, "");

    const second = await resetAs(t);
    expect(second.companyId).not.toBe(first.companyId);
    // The old offer link opens nothing and does nothing.
    expect(await refusal(t.mutation(api.links.acceptOffer, { token: staleToken }))).toMatch(/no longer active|Not found/);
    await t.run(async (ctx) => {
      expect(await ctx.db.get(first.companyId)).toBeNull();
      for (const table of ["jobs", "customers", "cleaners", "members", "messages", "presenterOutbox", "assignments"] as const) {
        const left = (await ctx.db.query(table).collect()).filter((row) => (row as { companyId?: Id<"companies"> }).companyId === first.companyId);
        expect(left, table).toEqual([]);
      }
      const runs = await ctx.db.query("presenterRuns").collect();
      expect(runs.map((row) => row.status).sort()).toEqual(["ready", "retired"]);
      expect(runs.find((row) => row.status === "retired")!.purgedAt).toBeDefined();
    });
    expect((await as.query(api.companies.mine, {})).map((row) => row.companyId)).toEqual([second.companyId]);
  });

  it("empties a failed reset's half-built company at once, not at the next reset", async () => {
    const t = start();
    await resetAs(t);
    const as = t.withIdentity(presenter);
    const halfId = await as.mutation(api.companies.create, { acceptTerms: TERMS, name: "Juniper (half built)", timezone: "America/Chicago" });
    const runId = await t.run(async (ctx) => {
      const ready = (await ctx.db.query("presenterRuns").collect()).find((row) => row.status === "ready")!;
      const { _id, _creationTime, readyAt, counts, ...rest } = ready;
      void _id; void _creationTime; void readyAt; void counts;
      return ctx.db.insert("presenterRuns", { ...rest, status: "seeding", companyId: halfId, createdAt: Date.now() });
    });
    await t.mutation(internal.presenter.failRun, { runId, problem: "The seed stopped halfway" });
    await settle(t);
    await t.run(async (ctx) => {
      expect(await ctx.db.get(halfId)).toBeNull();
      expect((await ctx.db.get(runId))!).toMatchObject({ status: "failed", problem: "The seed stopped halfway", purgedAt: expect.any(Number) });
    });
  });

  it("keeps each presenter's run apart", async () => {
    const t = start();
    const mine = await resetAs(t, presenter);
    const theirs = await resetAs(t, second);
    expect(theirs.companyId).not.toBe(mine.companyId);
    // A second presenter's reset leaves the first presenter's company alone.
    const kept = await t.run(async (ctx) => (await ctx.db.get(mine.companyId))!.closingAt ?? null);
    expect(kept).toBeNull();
    expect(await refusal(t.withIdentity(second).query(api.jobs.list, { companyId: mine.companyId } as never))).toMatch(/Not found|not a member|Validator/);
  });
});

describe("the Dispatch scenario", () => {
  it("moves through the cleaner's real link pages, and messages go only to the demo outbox", async () => {
    const t = start();
    await resetAs(t);
    const as = t.withIdentity(presenter);
    await as.action(api.presenter.startScenario, { scenario: "dispatch" });
    await settle(t);
    const results: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      const result = await as.action(api.presenter.advance, { scenario: "dispatch" });
      results.push(result.words);
      await settle(t);
      if (result.done) break;
    }
    const session = await as.query(api.presenter.session, {});
    const dispatch = session.scenarios.find((row) => row.id === "dispatch")!;
    expect(dispatch.state, results.join("\n")).toMatchObject({ status: "done" });
    const outbox = await as.query(api.presenter.outbox, {});
    expect(outbox.some((row) => row.direction === "outbound" && row.body.includes("cover needed"))).toBe(true);
    // Every simulated text carries a demo address, never the live site.
    for (const row of outbox) expect(row.body).not.toMatch(/https:\/\/(app\.|link\.)?selestial\.io(?!\/(privacy|terms)\b)/);
    // Advancing a finished scenario changes nothing.
    expect(await as.action(api.presenter.advance, { scenario: "dispatch" })).toMatchObject({ moved: false, done: true });
    void internal;
  });
});

describe("outside services on the demo", () => {
  it("are simulations whatever the provider settings say, and unchanged on production", async () => {
    const { messagingProvider } = await import("./lib/messaging/provider");
    const { emailProvider } = await import("./lib/messaging/email");
    const { autumnConfig } = await import("./lib/billing/autumn");
    const { modelChoice } = await import("./lib/presenter/identity");
    const before = { ...process.env };
    try {
      // Real-looking settings, even an allowlisted test recipient: still nothing leaves the demo.
      Object.assign(process.env, { MESSAGING_PROVIDER: "telnyx", TELNYX_API_KEY: "KEY_not_real", EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_not_real", AUTUMN_SECRET_KEY: "am_sk_live_not_real", SALES_MODEL: "claude", TEST_RECIPIENTS: "+15125550110" });
      expect(messagingProvider()?.name).toBe("presenter-demo");
      expect(emailProvider()?.name).toBe("presenter-demo");
      expect(autumnConfig()).toEqual({ secretKey: "am_sk_test_presenter_demo", env: "sandbox" });
      expect(modelChoice("SALES_MODEL")).toBe("mock");
      const sent = await messagingProvider()!.send({ to: "+15125550110", body: "hello", idempotencyKey: "k" } as never);
      expect(sent).toMatchObject({ ok: false, retryable: false });
      // The demo's own firewall refuses it (tests/networkGuard.ts swapped fetch after identity.ts wrapped it at import).
      installFirewall();
      await expect(fetch("https://api.telnyx.com/v2/messages")).rejects.toThrow(DEMO_NO_NETWORK);
      // The same settings on production keep production's own providers.
      Object.assign(process.env, { CONVEX_CLOUD_URL: "https://stoic-gazelle-731.convex.cloud", DEMO_DEPLOYMENT: "stoic-gazelle-731" });
      expect(messagingProvider()?.name).not.toBe("presenter-demo");
      expect(modelChoice("SALES_MODEL")).toBe("claude");
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
      Object.assign(process.env, before);
    }
  });
});

describe("a backend whose demo settings are unsafe", () => {
  it("refuses link pages and agent steps too, not only sign-ins", async () => {
    const t = start();
    await resetAs(t);
    const as = t.withIdentity(presenter);
    await as.action(api.presenter.startScenario, { scenario: "dispatch" });
    await settle(t);
    const offer = (await as.query(api.presenter.outbox, {})).find((row) => row.body.includes("/c/offer/"))!;
    const token = offer.body.match(/\/c\/offer\/([A-Za-z0-9_.-]+)/)![1].replace(/\.+$/, "");
    process.env.DEMO_DEPLOYMENT = "not-this-one";
    expect(await refusal(t.mutation(api.links.acceptOffer, { token }))).toContain("not configured safely");
    const { agentMayAct } = await import("./lib/billing/access");
    const verdict = await t.run(async (ctx) => agentMayAct(ctx, (await ctx.db.query("companies").first())!, "dispatch"));
    expect(verdict).toMatchObject({ ok: false });
  });
});
