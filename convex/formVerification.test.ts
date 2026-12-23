/**
 * @vitest-environment edge-runtime
 *
 * Turnstile counts for staff: only the web server may add one, only Growth staff may read them, nobody is identified,
 * the shares are honest about tests and automation, and settings gone wrong open one incident, not one per submission.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { person, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";

const SECRET = "test-form-secret";
const NOW = Date.UTC(2026, 11, 23, 15);
const DAY = 86_400_000;
const base = { secret: SECRET, form: "waitlist" as const, mode: "observe" as const, outcome: "passed" as const, reason: "ok" as const, business: "saved" as const, sample: "live" as const, host: "www.selestial.io", ms: 100, deployment: "7e879f8" };
type Count = Omit<Parameters<T["mutation"]>[1] & typeof base, never>;
const add = (t: T, over: Partial<{ [K in keyof Count]: string | number }> = {}) => t.mutation(api.formVerification.record, { ...base, ...over } as typeof base);

async function staff(t: T, role: "growth" | "support") {
  const who = { subject: `fv-${role}`, email: `${role}@selestial.test`, name: "Rex Rep" };
  await t.run((ctx) => ctx.db.insert("staff", { userId: who.subject, email: who.email, name: who.name, role, status: "active", addedAt: Date.now(), addedBy: "console", capabilities: [] }));
  return t.withIdentity(person(who.subject, { email: who.email, name: who.name }));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("PUBLIC_FORM_SECRET", SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("Turnstile counts", () => {
  it("need the web server's secret to add and a Growth staff member to read", async () => {
    const t = start();
    await expect(add(t, { secret: "wrong" })).rejects.toThrow();
    await expect(add(t, { form: "booking" })).rejects.toThrow();
    await expect(t.query(api.formVerification.overview, {})).rejects.toThrow();
    const rep = await staff(t, "growth");
    expect(await rep.query(api.formVerification.overview, {})).toMatchObject({ forms: [], daysWithData: 0 });
  });

  it("keep one row per day and outcome, and nothing that isn't a fixed word, a host, a time or a commit", async () => {
    const t = start();
    await add(t);
    await add(t, { ms: 300 });
    await add(t, { host: "<script>", deployment: "dana@example.com", ms: Number.NaN });
    const rows = await t.run((ctx) => ctx.db.query("formVerificationDays").collect());
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ day: "2026-12-23", count: 2, msTotal: 400, lastAt: NOW });
    expect(rows[1]).toMatchObject({ host: "other", deployment: "unknown", msTotal: 0 });
  });

  it("say what enforcing would have refused, with tests and automation kept apart", async () => {
    const t = start();
    for (let i = 0; i < 3; i += 1) await add(t);
    await add(t, { outcome: "missing", reason: "no_token", business: "updated" });
    await add(t, { outcome: "missing", reason: "no_token", business: "limited" });
    await add(t, { outcome: "missing", reason: "no_token", business: "trapped" });
    await add(t, { sample: "test" });
    const rep = await staff(t, "growth");
    const [waitlist] = (await rep.query(api.formVerification.overview, {})).forms;
    expect(waitlist).toMatchObject({ submissions: 5, tests: 1, automation: 1, observed: { saved: 4, wouldRefuse: 1 }, outcomes: { passed: 3, missing: 2 }, business: { saved: 3, updated: 1, limited: 1 }, savedThisWeek: 4, savedWeekBefore: 0, averageMs: 100, lastPassed: { at: expect.any(Number), host: "www.selestial.io", deployment: "7e879f8" } });
  });

  it("cover a full fortnight, which the platform's logs don't", async () => {
    const t = start();
    vi.setSystemTime(NOW - 20 * DAY);
    await add(t);
    vi.setSystemTime(NOW - 9 * DAY);
    await add(t);
    vi.setSystemTime(NOW);
    const rep = await staff(t, "growth");
    expect((await rep.query(api.formVerification.overview, {})).forms[0]).toMatchObject({ submissions: 1, savedThisWeek: 0, savedWeekBefore: 1 });
  });
});

describe("Turnstile set up wrongly", () => {
  const check = (t: T) => t.mutation(internal.operations.runCheck, { check: "form_verification" });
  const open = async (t: T) => (await t.run((ctx) => ctx.db.query("incidents").collect())).filter((row) => row.state !== "resolved");

  it("opens one incident for a refused secret however often it happens, and closes it at the next passed check", async () => {
    const t = start();
    for (let i = 0; i < 4; i += 1) await add(t, { mode: "enforce", outcome: "unavailable", reason: "secret_rejected", business: "not_submitted" });
    await check(t);
    await check(t);
    const incidents = await open(t);
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({ kind: "form_verification_misconfigured", severity: "critical", state: "needs_staff" });
    vi.setSystemTime(NOW + 10 * 60_000);
    await add(t, { mode: "enforce" });
    await check(t);
    expect(await open(t)).toHaveLength(0);
  });

  it("waits for a mismatch to repeat before calling it a setting", async () => {
    const t = start();
    const mismatch = { outcome: "rejected", reason: "wrong_host" };
    await add(t, mismatch);
    await add(t, mismatch);
    await check(t);
    expect(await open(t)).toHaveLength(0);
    await add(t, mismatch);
    await check(t);
    expect((await open(t))[0]).toMatchObject({ severity: "medium" });
  });
});
