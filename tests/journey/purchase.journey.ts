/** Buying from setup when it doesn't go smoothly: stopping, two tabs, a lost answer, a declined card, a closed page. */
import type { Page } from "playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Priority } from "../../convex/lib/setup/schema";
import { activationsOf, answer, newOwner, overview, setupRow, sync } from "../onboardingHarness";
import { billing } from "../setupBilling";
import { begin, card, comeBackFromPayment, saveCardOnStripe, shot, sound, type Journey } from "./journey";

const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach").length;

describe("a plan bought from setup", () => {
  let j: Journey;
  beforeEach(async () => {
    j = await begin();
  });
  afterEach(async () => {
    await j.close();
  });
  const ready = async (options: { card?: boolean } = {}) => {
    const owner = await newOwner(j.t, { stripe: j.stripe, card: options.card ?? true });
    await answer(owner, "sales", ["retention"] as Priority[], { answers: { "services.cadence": "biweekly", "pricing.path": "later" }, step: "build" });
    return owner;
  };
  const openReview = async (page: Page) => {
    await page.goto("/app/setup?step=build");
    await page.getByRole("contentinfo").getByRole("button", { name: "Review Operate" }).click({ timeout: 15_000 });
    const purchase = page.getByRole("region", { name: /Move to Operate/ });
    await purchase.getByRole("button", { name: /Confirm purchase/ }).waitFor({ timeout: 15_000 });
    return purchase;
  };
  const results = (page: Page) => page.getByRole("heading", { level: 1, name: "You’ve got a team." }).waitFor({ timeout: 25_000 });

  it("stopping keeps every answer and charges nothing; a cheaper plan sets aside only what the Owner pressed", async () => {
    const owner = await ready();
    const { page } = await j.open("owner-a");
    const purchase = await openReview(page);
    await purchase.getByRole("button", { name: "Not now" }).click();
    await page.getByRole("heading", { name: "The plan for what you chose" }).waitFor();
    expect(attaches()).toBe(0);
    expect((await setupRow(j.t, owner.companyId)).attempt?.state).toBe("canceled");
    // Coming back later finds the review, not a half-finished purchase.
    await page.reload();
    await page.getByRole("heading", { name: "The plan for what you chose" }).waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: "Set aside Retention, and choose Launch" }).click();
    const launch = page.getByRole("region", { name: /Move to Launch/ });
    await launch.getByRole("button", { name: /Confirm purchase/ }).waitFor({ timeout: 15_000 });
    await shot(page, "40-launch-chosen");
    const row = await setupRow(j.t, owner.companyId);
    expect(row.deferred).toEqual(["retention"]);
    expect(row.secondary).toEqual(["retention"]);
    await launch.getByRole("button", { name: /Confirm purchase/ }).click();
    await results(page);
    const status = await overview(owner);
    expect(status.access.planName).toBe("Launch");
    expect(status.outcomes.find((item) => item.id === "retention")!.stage).toBe("deferred");
    await page.getByText("Everything they made").click();
    await page.getByRole("heading", { name: /Set aside/ }).waitFor();
    await shot(page, "41-launch-results");
    expect(attaches()).toBe(1);
    expect(j.problems).toEqual([]);
  });

  it("two tabs make one purchase and one build", async () => {
    const owner = await ready();
    const { page, context } = await j.open("owner-a");
    const second = await context.newPage();
    const first = await openReview(page);
    await second.goto("/app/setup?step=build");
    const other = second.getByRole("region", { name: /Move to Operate/ });
    // The other tab shows the purchase already under way instead of offering another.
    await other.getByRole("button", { name: /Confirm purchase/ }).waitFor({ timeout: 15_000 });
    // Pressed in both at once. One of them may find it already gone, because the other got there first.
    await Promise.allSettled([first.getByRole("button", { name: /Confirm purchase/ }).click(), other.getByRole("button", { name: /Confirm purchase/ }).click()]);
    await Promise.all([results(page), results(second)]);
    expect(attaches()).toBe(1);
    expect(await activationsOf(j.t, owner.companyId)).toHaveLength(1);
    // The one that lost the race may say so; neither broke.
    expect(j.problems).toEqual([]);
  });

  it("an answer lost on the way back is checked, never bought again", async () => {
    const owner = await ready();
    const { page } = await j.open("owner-a");
    billing.state.loseAnswer.push("/v1/billing.attach");
    const purchase = await openReview(page);
    await purchase.getByRole("button", { name: /Confirm purchase/ }).click();
    await page.getByRole("region", { name: "Your Operate plan" }).waitFor({ timeout: 15_000 });
    await shot(page, "42-checking-payment", false);
    const during = await page.locator("main").innerText();
    expect(during).toMatch(/won.t be charged twice/i);
    expect(await page.getByRole("button", { name: /Review Operate|Confirm purchase/ }).count()).toBe(0);
    // Billing asks again by itself a minute later, with the same key; a test doesn't wait that minute.
    await j.t.action(internal.billing.runIntent, { intentId: (await setupRow(j.t, owner.companyId)).attempt!.intentId });
    await results(page);
    // Asked twice with one key, so billing made one purchase and one invoice.
    expect(new Set(billing.state.calls.filter((call) => call.path === "/v1/billing.attach").map((call) => call.key)).size).toBe(1);
    expect(billing.customerFor(`company_${owner.companyId}`).invoices).toHaveLength(1);
    expect(await activationsOf(j.t, owner.companyId)).toHaveLength(1);
    expect(j.problems).toEqual([]);
  });

  it("a page closed on Stripe still ends in a built workspace, found the next time they open it", async () => {
    const owner = await ready({ card: false });
    card(j, owner.companyId, false);
    const { page, context } = await j.open("owner-a");
    const purchase = await openReview(page);
    await purchase.getByRole("button", { name: /Confirm purchase/ }).click();
    await purchase.getByRole("button", { name: "Add your card on Stripe" }).click({ timeout: 15_000 });
    await page.waitForURL(/checkout\.stripe\.test/);
    // They save the card, and never come back: billing's own notice is what tells Selestial.
    await saveCardOnStripe(j, page, owner.companyId, { comeBack: false });
    await page.close();
    await sync(j.t, owner.companyId);
    await expect.poll(async () => (await setupRow(j.t, owner.companyId)).attempt?.state, { timeout: 30_000, interval: 500 }).toBe("built");
    const later = await context.newPage();
    await later.goto("/app");
    await results(later);
    expect(attaches()).toBe(1);
    expect(await activationsOf(j.t, owner.companyId)).toHaveLength(1);
    expect(j.problems).toEqual([]);
  });

  it("a declined card says so, keeps everything, and offers another try", async () => {
    const owner = await newOwner(j.t, { stripe: j.stripe, answer: "insufficient_funds" });
    await answer(owner, "sales", ["retention"] as Priority[], { step: "build" });
    const { page } = await j.open("owner-a", { viewport: { width: 390, height: 844 } });
    const purchase = await openReview(page);
    await sound(page, "purchase on a phone");
    await shot(page, "43-purchase-390");
    await purchase.getByRole("button", { name: /Confirm purchase/ }).click();
    const failed = page.locator("[data-purchase=failed]");
    await failed.waitFor({ timeout: 20_000 });
    // It is said where they pressed, not somewhere above the screen.
    await expect.poll(() => failed.evaluate((node) => { const box = node.getBoundingClientRect(); return box.top < window.innerHeight && box.bottom > 0; })).toBe(true);
    await shot(page, "44-declined-390", false);
    expect(await failed.innerText()).toMatch(/Your answers and preview are saved/);
    expect(await failed.getByRole("button", { name: "Try again" }).count()).toBe(1);
    expect(attaches()).toBe(0);
    expect((await overview(owner)).owner.built).toBe(false);
    expect(j.problems).toEqual([]);
  });

  it("closed while it waits for a card, it folds to one line with the way back to it", async () => {
    const owner = await ready({ card: false });
    card(j, owner.companyId, false);
    const { page } = await j.open("owner-a");
    const purchase = await openReview(page);
    await purchase.getByRole("button", { name: /Confirm purchase/ }).click();
    await purchase.getByRole("button", { name: "Add your card on Stripe" }).waitFor({ timeout: 15_000 });
    await purchase.getByRole("button", { name: "Close" }).click();
    const line = page.locator("[data-purchase=card]");
    await line.waitFor();
    // It would still go through if a card arrived, so it is never simply hidden, and no other plan is offered beside it.
    expect(await page.getByRole("heading", { name: "The plan for what you chose" }).count()).toBe(0);
    await line.getByRole("button", { name: "Finish starting Operate" }).click();
    await purchase.getByRole("button", { name: "Add your card on Stripe" }).waitFor();
    expect(attaches()).toBe(0);
    expect(j.problems).toEqual([]);
  });

  it("with hosted checkout on, the saved card isn't charged here: the partner's page confirms it, and coming back builds once", async () => {
    vi.stubEnv("BILLING_HOSTED_CHECKOUT", "first_plan,upgrade");
    const owner = await ready();
    const { page } = await j.open("owner-a");
    await page.goto("/app/setup?step=build");
    await page.getByRole("contentinfo").getByRole("button", { name: "Review Operate" }).click({ timeout: 15_000 });
    const review = page.getByRole("region", { name: "Review Operate" });
    await review.getByRole("button", { name: "Continue to secure checkout" }).waitFor({ timeout: 15_000 });
    await sound(page, "the hosted review");
    await shot(page, "45-hosted-review");
    await review.getByRole("button", { name: "Continue to secure checkout" }).click();
    await page.waitForURL(/checkout\.useautumn\.com/, { timeout: 20_000 });
    // They come back without paying: it says so, offers the same page, and builds nothing.
    await comeBackFromPayment(page);
    const unpaid = page.getByText("We don't see a payment yet");
    await unpaid.waitFor({ timeout: 15_000 });
    await expect.poll(() => unpaid.evaluate((node) => { const box = node.getBoundingClientRect(); return box.top > 0 && box.bottom < window.innerHeight; })).toBe(true);
    await shot(page, "46-hosted-not-paid", false);
    expect(await activationsOf(j.t, owner.companyId)).toEqual([]);
    expect(await page.getByRole("link", { name: "Resume checkout" }).getAttribute("href")).toMatch(/^https:\/\/checkout\.useautumn\.com\//);
    billing.payPage(owner.companyId);
    await page.getByRole("button", { name: "Check again" }).click();
    await results(page);
    expect(attaches()).toBe(1);
    expect(billing.state.pages).toHaveLength(1);
    expect(await activationsOf(j.t, owner.companyId)).toHaveLength(1);
    expect(j.problems).toEqual([]);
  });
});
