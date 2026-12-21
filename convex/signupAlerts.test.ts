/**
 * @vitest-environment edge-runtime
 *
 * The new-account email to Selestial's own people (convex/signupAlerts.ts), through the real companies.create.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { person, start, type T, TERMS } from "../tests/harness";
import { api } from "./_generated/api";
import { mockEmailOutbox } from "./lib/email/provider";
import { signupAlertEmail, signupAlertRecipients } from "./signupAlerts";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const alerts = () => mockEmailOutbox.filter((row) => row.idempotencyKey.startsWith("signup-alert-"));

async function create(t: T, subject: string, name: string, extra: Record<string, unknown> = {}) {
  return t.withIdentity(person(subject, { name: `${subject} Person` })).mutation(api.companies.create, { name, timezone: "America/Chicago", acceptTerms: TERMS, ...extra });
}

describe("new-account email", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockEmailOutbox.length = 0;
    process.env.EMAIL_PROVIDER = "mock";
    process.env.SIGNUP_ALERT_EMAILS = "founder@selestial.test, Second@Selestial.test, founder@selestial.test, not-an-address";
    process.env.ADMIN_ORIGIN = "https://admin.selestial.test";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.EMAIL_PROVIDER;
    delete process.env.SIGNUP_ALERT_EMAILS;
    delete process.env.ADMIN_ORIGIN;
  });

  it("reads the addresses from SIGNUP_ALERT_EMAILS, checked and without repeats", () => {
    expect(signupAlertRecipients()).toEqual(["founder@selestial.test", "second@selestial.test"]);
    expect(signupAlertRecipients("")).toEqual([]);
  });

  it("emails each address once when someone creates an account, naming the company and its Owner", async () => {
    const t = start();
    const companyId = await create(t, "owner-a", "Sparkle Cleaning", { journey: { first: { source: "google", medium: "cpc", campaign: "spring", at: Date.now() } } });
    await settle(t);
    const sent = alerts();
    expect(sent.map((row) => row.to).sort()).toEqual(["founder@selestial.test", "second@selestial.test"]);
    expect(sent.every((row) => row.result === "accepted")).toBe(true);
    expect(sent[0].idempotencyKey).toBe(`signup-alert-${companyId}-${sent[0].to}`);
    expect(sent[0].subject).toBe("New Selestial account: Sparkle Cleaning");
    expect(sent[0].text).toContain("Owner: owner-a Person (owner-a@example.com)");
    expect(sent[0].text).toContain("This is the person's first company.");
    expect(sent[0].text).toContain("Came from: google / cpc / spring");
    expect(sent[0].text).toContain("https://admin.selestial.test/staff/companies");
  });

  it("says when an existing person adds another company, and a repeated setup sends nothing new", async () => {
    const t = start();
    await create(t, "owner-b", "First Co");
    await settle(t);
    const second = await create(t, "owner-b", "Second Co", { setupKey: "setup-key-b" });
    await create(t, "owner-b", "Second Co", { setupKey: "setup-key-b" });
    await settle(t);
    const forSecond = alerts().filter((row) => row.idempotencyKey.includes(second));
    expect(forSecond).toHaveLength(2);
    expect(forSecond[0].subject).toBe("New company on Selestial: Second Co");
    expect(forSecond[0].text).toContain("This person has now created 2 companies.");
  });

  it("sends nothing and schedules nothing when SIGNUP_ALERT_EMAILS is not set", async () => {
    delete process.env.SIGNUP_ALERT_EMAILS;
    const t = start();
    await create(t, "owner-c", "Quiet Co");
    await settle(t);
    expect(alerts()).toHaveLength(0);
  });

  it("tries a busy email service again later, only for the address that didn't go", async () => {
    process.env.SIGNUP_ALERT_EMAILS = "founder@selestial.test,ops@busy.test";
    const t = start();
    await create(t, "owner-d", "Retry Co");
    await settle(t);
    const accepted = alerts().filter((row) => row.result === "accepted");
    expect(accepted.map((row) => row.to).sort()).toEqual(["founder@selestial.test", "ops@busy.test"]);
    expect(alerts().filter((row) => row.to === "founder@selestial.test")).toHaveLength(1);
  });

  it("a refused address never stops sign-up", async () => {
    process.env.SIGNUP_ALERT_EMAILS = "ops@throw.test";
    const t = start();
    const companyId = await create(t, "owner-e", "Steady Co");
    await settle(t);
    expect(await t.run((ctx) => ctx.db.get(companyId))).not.toBeNull();
  });

  it("the email carries no address when the Owner has none, and no link without an origin", () => {
    const mail = signupAlertEmail({ company: "Plain Co", owner: "Sam", ownerEmail: null, timezone: "America/New_York", createdAt: Date.UTC(2027, 0, 2, 15, 4), companiesByPerson: 1, source: null, consoleUrl: null });
    expect(mail.text).toContain("Owner: Sam\n");
    expect(mail.text).toContain("Created: Sat, 02 Jan 2027 15:04:00 UTC");
    expect(mail.text).not.toContain("Came from");
    expect(mail.text).not.toContain("Open Companies");
  });
});
