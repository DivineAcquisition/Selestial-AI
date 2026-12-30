/**
 * The monthly AI limit (docs/economics/11-ai-ceiling.md) in a browser, over the app's real server functions. An Owner whose
 * company has used its AI work for the month: what the app says, and that everything which isn't AI goes on. Then staff: the
 * company list, one company, a stop and a start again. Every company is made up and no AI provider can be reached.
 *
 *   JOURNEY_SHOTS=/abs/dir npx vitest run --config tests/journey/vitest.config.ts tests/journey/ai-ceiling.journey.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { monthOf, resumesOn } from "../../convex/lib/aiBudget/policy";
import { mockChat } from "../../convex/lib/chat/model";
import { company, staffWith } from "../harness";
import { newOwner, sync, type Owner } from "../onboardingHarness";
import { billing } from "../setupBilling";
import { begin, shot, sound, type Journey } from "./journey";

const DAY = 86_400_000;
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } as const;

describe("the monthly AI limit", () => {
  let j: Journey;
  let owner: Owner;
  beforeEach(async () => {
    j = await begin();
    vi.stubEnv("CHAT_MODEL", "mock");
    vi.stubEnv("AGENT_LLM_PROVIDER", "mock");
    mockChat.script = [];
    owner = await newOwner(j.t, { subject: "owner-a", name: "Harbor Home Cleaning", plan: "operate" });
    billing.seed(owner.companyId, { plan: "operate", grant: 5_000, cardOnFile: true });
    await sync(j.t, owner.companyId);
    await j.t.run(async (ctx) => {
      for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
      await ctx.db.patch(owner.companyId, { plan: "operate" });
    });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await j.close();
  });

  const use = (companyId: Id<"companies">, micros: number, more: { byAgent?: Record<string, number>; unresolved?: number; calls?: number } = {}) =>
    j.t.run(async (ctx) => {
      const now = Date.now();
      const owner = `company:${companyId}`;
      const row = await ctx.db.query("aiBudgetPeriods").withIndex("by_owner_month", (q) => q.eq("owner", owner).eq("month", monthOf(now))).unique();
      if (row) await ctx.db.delete(row._id);
      await ctx.db.insert("aiBudgetPeriods", { owner, companyId, month: monthOf(now), state: "open", settledMicros: micros, openMicros: 0, unresolvedMicros: more.unresolved ?? 0, adjustmentMicros: 0, broughtMicros: 0, mirroredMicros: 0, refundedMicros: 0, byAgent: more.byAgent ?? { sales: micros }, byProvider: { anthropic: micros }, byDay: {}, calls: more.calls ?? 10, stage: 0, openedAt: now, updatedAt: now });
    });
  /** What the page says about money or how the limit works inside. None of it is a customer's to read. */
  const keepsQuiet = async (page: Page, where: string) => expect(await page.locator("body").innerText(), where).not.toMatch(/\bmicros\b|ceiling|provider cost|our margin|ledger/i);

  it("an Owner whose AI work is used: told plainly, sold nothing, and able to run the day by hand", async () => {
    await use(owner.companyId, 45_000_000);
    const sent = () => j.t.run((ctx) => ctx.db.query("aiSpendAttempts").collect());
    for (const [name, options] of [["desk", {}], ["phone", PHONE]] as const) {
      const { page, context } = await j.open("owner-a", options);
      await page.goto("/app/settings/billing?tab=usage");
      await page.getByText("This month's AI work is used").first().waitFor({ timeout: 20_000 });
      await page.getByText(resumesOn(Date.now())).first().waitFor();
      await page.getByText("Credits you already have are kept.").first().waitFor();
      expect(await page.getByRole("button", { name: /^Buy credits/ }).count()).toBe(0);
      await keepsQuiet(page, `usage, ${name}`);
      await sound(page, `usage, ${name}`);
      await shot(page, `usage-used-${name}`);
      await context.close();
    }

    // Chat takes the message, keeps it, says why it isn't answered, and calls no model.
    const { page } = await j.open("owner-a");
    await page.goto("/app/chat");
    const box = page.locator("[data-chat-composer] textarea");
    await box.waitFor({ timeout: 20_000 });
    await box.fill("Who is free on Friday?");
    await box.press("Enter");
    await page.getByText(/used its AI work for the month/).first().waitFor({ timeout: 20_000 });
    // Their words are still there, sent or not: nothing has to be typed again.
    expect(`${await box.inputValue()} ${await page.locator("body").innerText()}`).toContain("Who is free on Friday?");
    await keepsQuiet(page, "chat");
    await shot(page, "chat-used");
    expect(mockChat.seen).toEqual([]);
    expect(await sent()).toEqual([]);

    // The rest of the day, on the pages and through the functions their buttons press.
    const customerId = await owner.as.mutation(api.customers.create, { companyId: owner.companyId, name: "Maya Ellison", kind: "home", phone: "5125550142" });
    expect(customerId).toBeTruthy();
    for (const path of ["/app", "/app/clients", "/app/calendar", "/app/approvals", "/app/finance", "/app/help", "/app/settings/billing"]) {
      await page.goto(path);
      await page.locator("main").first().waitFor({ timeout: 20_000 });
      await page.waitForTimeout(400);
      await sound(page, `${path} with no AI left`);
    }
    await page.goto("/app/clients");
    await page.getByText("Maya Ellison").first().waitFor({ timeout: 20_000 });
    expect(j.problems).toEqual([]);
  });

  it("an Owner near the end of it: told once, and still able to use what is left", async () => {
    await use(owner.companyId, 39_500_000);
    mockChat.script = [{ text: "Rosa is free on Friday." }];
    const { page } = await j.open("owner-a");
    await page.goto("/app/settings/billing?tab=usage");
    await page.getByText("Most of this month's AI work is used").first().waitFor({ timeout: 20_000 });
    await shot(page, "usage-low-desk");
    await page.goto("/app/chat");
    const box = page.locator("[data-chat-composer] textarea");
    await box.waitFor({ timeout: 20_000 });
    await box.fill("Who is free on Friday?");
    await box.press("Enter");
    await page.getByText("Rosa is free on Friday.").first().waitFor({ timeout: 20_000 });
  });

  it("staff see every company, open one, stop its AI and start it again; nobody else can", async () => {
    await staffWith(j.t, { subject: "admin-a", email: "admin-a@example.com", name: "Ada" }, []);
    const names: [string, string, number, number, number][] = [["Cedar Lane Cleaning", "operate", 34_900, 38_600_000, 0], ["Brightside Maids", "recruiter", 4_900, 21_400_000, 0], ["Tidewater Office Care", "essentials", 14_900, 11_200_000, 1_300_000], ["Oak Street Cleaning", "operate", 19_900, 43_900_000, 0]];
    const month = monthOf(Date.now());
    const made: Record<string, Id<"companies">> = {};
    for (const [name, plan, cents, micros, unresolved] of names) {
      const { companyId } = await company(j.t, `owner ${name}`, name);
      made[name] = companyId;
      billing.seed(companyId, { plan: plan as never, grant: 1_000, cardOnFile: true });
      await sync(j.t, companyId);
      await use(companyId, micros, { unresolved, byAgent: { recruiter: Math.round(micros * 0.6), chat: Math.round(micros * 0.4) } });
      await j.t.run(async (ctx) => {
        await ctx.db.patch(companyId, { plan: plan as never });
        await ctx.db.insert("economicsMonthly", { companyId, env: "sandbox", month, revenue: { available: true, planCents: cents, creditTopUpCents: 0, messagingTopUpCents: 0, otherCents: 0, refundsCents: 0, discountsCents: 0, disputesCents: 0, totalCents: cents, attributedCents: null, gaps: [] }, ai: { total: { calls: 20, actualMicros: 0, estimatedMicros: micros, missingCalls: 0, failedCalls: 0 }, byAgent: {}, byProvider: {}, byTask: {}, agentMetered: 20 }, messaging: { captured: 0, providerUnits: 21_000, missing: 0, byChannel: {} }, truncated: [], computedAt: Date.now() });
        await ctx.db.insert("growthMrrChanges", { env: "sandbox", companyId, fromCents: 0, toCents: cents, kind: "new", at: Date.now() - 45 * DAY });
      });
    }
    await j.t.run(async (ctx) => {
      const companyId = made["Tidewater Office Care"]!;
      await ctx.db.insert("aiSpendAttempts", { owner: `company:${companyId}`, companyId, months: [month], key: "k1", task: "t1", agent: "recruiter", what: "recruiter.applicant_file_read", work: "customer", provider: "anthropic", model: "claude-sonnet-5-5", fingerprint: "", tariff: "t", reservedMicros: 1_300_000, heldMicros: 1_300_000, state: "unresolved", leaseUntil: 0, requestId: "req_011", evidence: "no_answer", at: Date.now(), endedAt: Date.now() });
      await ctx.db.insert("aiBudgetIncidents", { key: "x", kind: "stage", owner: `company:${made["Oak Street Cleaning"]}`, companyId: made["Oak Street Cleaning"]!, month, severity: "urgent", title: "95% of the month's AI room is used", detail: "At the pace so far it runs out on 2026-12-30.", next: "Open the company in Platform Economics and look at its most expensive work.", amountMicros: 43_900_000, count: 3, state: "open", firstAt: Date.now(), lastAt: Date.now() });
    });

    const { page } = await j.open("admin-a", { viewport: { width: 1440, height: 1000 } });
    await page.goto("/staff/platform-economics");
    const row = (name: string) => page.getByRole("row", { name: new RegExp(name) });
    await row("Cedar Lane Cleaning").waitFor({ timeout: 20_000 });
    await page.getByText("Oak Street Cleaning: 95% of the month's AI room is used").waitFor();
    await sound(page, "companies");
    await shot(page, "staff-companies-desk");

    // Narrowed to the ones that lose their margin, then back.
    await page.getByLabel("Margin", { exact: true }).selectOption({ label: "Under 65%" });
    await row("Brightside Maids").waitFor();
    expect(await row("Cedar Lane Cleaning").count()).toBe(0);
    await page.getByLabel("Margin", { exact: true }).selectOption("all");
    await page.getByRole("button", { name: "Dearest 10%" }).click();
    expect(await page.locator("tbody tr").count()).toBe(1);
    await page.getByRole("button", { name: "Dearest 10%" }).click();

    // One company: a cost nobody knew is entered, its AI is stopped, and started again with a reason.
    await page.getByRole("button", { name: "Tidewater Office Care" }).click();
    const panel = page.getByRole("dialog");
    await panel.getByText("Calls whose cost nobody knows").waitFor();
    await page.waitForTimeout(400);
    await shot(page, "staff-company-desk", false);
    await panel.getByRole("button", { name: "Enter cost" }).click();
    await panel.getByLabel("What it cost, in dollars").fill("0.42");
    await panel.getByLabel("Where that figure is from").fill("Usage report, request req_011");
    await panel.getByRole("button", { name: "Save cost" }).click();
    await panel.getByText("Calls whose cost nobody knows").waitFor({ state: "detached" });
    expect(await j.t.run((ctx) => ctx.db.query("aiSpendAttempts").collect())).toEqual([expect.objectContaining({ state: "settled", settledMicros: 420_000 })]);
    await panel.getByRole("button", { name: "Stop its AI", exact: true }).click();
    await panel.getByLabel("Why").fill("Checking a repeated file read");
    await panel.getByRole("button", { name: "Stop its AI now" }).click();
    await page.keyboard.press("Escape");
    await page.getByText("AI is stopped for Tidewater Office Care").waitFor();
    await page.getByLabel("Why it is safe to start again").fill("The repeat was a retry, fixed");
    await page.getByRole("button", { name: "Start again" }).click();
    await page.getByText("AI is stopped for Tidewater Office Care").waitFor({ state: "detached" });

    // A limit for everyone on a trial, kept with who approved it.
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await page.getByLabel(/^Dollars a month/).fill("12");
    await page.getByLabel("Who approved it").fill("The Owner, December 30");
    await page.getByRole("button", { name: "Save limit" }).click();
    await page.getByText("$12.00 a month").waitFor();
    await sound(page, "limits and invoices");
    await shot(page, "staff-controls-desk");

    await page.getByRole("button", { name: "Customers", exact: true }).click();
    await page.getByRole("heading", { name: "How customers do" }).waitFor();
    await sound(page, "customers");
    await shot(page, "staff-customers-desk");
    await page.getByRole("button", { name: "Plans and work" }).click();
    await page.getByRole("heading", { name: "Plans and offers" }).waitFor();

    const small = await j.open("admin-a", PHONE);
    await small.page.goto("/staff/platform-economics");
    await small.page.getByRole("button", { name: /Cedar Lane Cleaning/ }).waitFor({ timeout: 20_000 });
    await sound(small.page, "companies on a phone");
    await shot(small.page, "staff-companies-phone");
    await small.page.getByRole("button", { name: /Tidewater Office Care/ }).click();
    await small.page.getByRole("dialog").getByText("Where the money went").waitFor();
    await small.page.waitForTimeout(400);
    await sound(small.page, "one company on a phone");
    await shot(small.page, "staff-company-phone", false);
    expect(j.problems).toEqual([]);

    // An Owner who types the address gets nothing: the server refuses.
    await expect(owner.as.query(api.platformEconomics.companies, { month })).rejects.toThrow();
    await expect(owner.as.mutation(api.aiBudget.stop, { scope: "all", reason: "let me in" })).rejects.toThrow();
  });
});
