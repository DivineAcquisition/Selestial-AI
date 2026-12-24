/**
 * An isolated backend for tests/e2e/turnstile.mjs: Selestial's real Convex functions over convex-test's in-memory
 * database, behind the HTTP calls the web server makes. Nothing leaves this process (email goes to the mock outbox,
 * Telnyx and Autumn are stand-ins), and it is gone when the run ends.
 *
 * POST /__control {op}: "state" (counts and rows to check), "fail" (the next calls to one function fail), "slow",
 * "reset" (forget submissions and rate limits), "stop".
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";

import { makeFunctionReference } from "convex/server";
import { convexToJson, jsonToConvex, type Value } from "convex/values";
import { it, vi } from "vitest";

import { setAutumnTransportForTests } from "../../convex/lib/billing/autumn";
import { mockEmailOutbox } from "../../convex/lib/email/provider";
import { FOUNDING_OFFER } from "../../convex/lib/founding/offer";
import { fakeAutumn } from "../fakeAutumn";
import { company, start } from "../harness";
import { fakeTelnyx, KEY, prepare } from "../textingHarness";

const directory = process.env.TURNSTILE_E2E_DIR!;
const CLEARED = ["waitlistEntries", "prospects", "formVerificationDays", "rateLimits", "foundingClaims", "contactPermissions"] as const;

it("serves the backend until told to stop", async () => {
  Object.assign(process.env, { PUBLIC_FORM_SECRET: process.env.TURNSTILE_E2E_SECRET, EMAIL_PROVIDER: "mock", AUTUMN_SECRET_KEY: "am_sk_test_fake_key_for_tests", BILLING_RATE_CARD: "fixture-2026-11", EARLY_OFFER: "on", TELNYX_API_KEY: "fake", MAILBOX_TOKEN_KEY: KEY, STAFF_BOOTSTRAP_EMAIL: "staff@selestial.test", TELNYX_WEBHOOK_URL: "https://hooks.selestial.test/telnyx" });
  setAutumnTransportForTests(fakeAutumn().fetch);
  vi.stubGlobal("fetch", fakeTelnyx().fetcher);
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() - 60_000);
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await prepare(t, as, companyId);
  const now = Date.now();
  await t.run((ctx) => ctx.db.insert("foundingCampaigns", { offerId: FOUNDING_OFFER.id, offerVersion: FOUNDING_OFFER.version, status: "open", enrollmentStartsAt: now - 3_600_000, enrollmentEndsAt: now + 30 * 86_400_000, displayTimezone: "America/Chicago", updatedAt: now }));
  vi.useRealTimers();

  const failing = new Map<string, number>();
  const slow = new Map<string, number>();
  const calls: string[] = [];
  let stop = () => {};
  const stopped = new Promise<void>((resolve) => (stop = resolve));

  const control = async (body: { op: string; path?: string; times?: number; ms?: number }) => {
    if (body.op === "fail") failing.set(body.path!, body.times ?? 1);
    if (body.op === "slow") slow.set(body.path!, body.ms ?? 0);
    if (body.op === "stop") stop();
    if (body.op === "reset") {
      failing.clear();
      slow.clear();
      calls.length = 0;
      mockEmailOutbox.length = 0;
      await t.run(async (ctx) => {
        for (const table of CLEARED) for (const row of await ctx.db.query(table).collect()) await ctx.db.delete(row._id);
      });
    }
    return t.run(async (ctx) => ({
      calls: [...calls],
      emails: mockEmailOutbox.length,
      prospects: (await ctx.db.query("prospects").collect()).length,
      waitlist: (await ctx.db.query("waitlistEntries").collect()).map(({ plan, email, submissions }) => ({ plan, email, submissions })),
      claims: (await ctx.db.query("foundingClaims").collect()).length,
      permissions: (await ctx.db.query("contactPermissions").collect()).length,
      counts: (await ctx.db.query("formVerificationDays").collect()).map(({ form, mode, outcome, reason, business, sample, count }) => ({ form, mode, outcome, reason, business, sample, count })),
    }));
  };

  const server = createServer({ key: readFileSync(`${directory}/key.pem`), cert: readFileSync(`${directory}/cert.pem`) }, (request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", async () => {
      const send = (status: number, body: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      try {
        const body = JSON.parse(text || "{}");
        if (request.url === "/__control") return send(200, await control(body));
        const kind = request.url === "/api/mutation" ? "mutation" : "query";
        const path = String(body.path);
        calls.push(path);
        if (slow.has(path)) await new Promise((resolve) => setTimeout(resolve, slow.get(path)));
        const left = failing.get(path) ?? 0;
        if (left > 0) {
          failing.set(path, left - 1);
          return send(500, { error: "made to fail" });
        }
        const args = jsonToConvex(body.args[0]) as Record<string, Value>;
        const value = kind === "mutation" ? await t.mutation(makeFunctionReference<"mutation">(path), args) : await t.query(makeFunctionReference<"query">(path), args);
        send(200, { status: "success", value: convexToJson((value ?? null) as Value), logLines: [] });
      } catch (error) {
        send(560, { status: "error", errorMessage: String((error as Error).message), logLines: [] });
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(Number(process.env.TURNSTILE_E2E_BACKEND_PORT), "127.0.0.1", resolve));
  writeFileSync(`${directory}/ready`, "ok");
  await stopped;
  server.closeAllConnections();
  server.close();
});
