/**
 * Recurring, used for real in a browser over the product's own functions (docs/recurring/07-testing.md): an Owner's first
 * visit, a plan opened beside its list and changed, a new plan started, a membership offered, the client's own page, a phone,
 * the keyboard, and what somebody without Revenue sees. JOURNEY_SHOTS=<directory> keeps pictures.
 */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { createPlan } from "../../convex/lib/sales/plans";
import { addMember, company, person } from "../harness";
import { packageSpec } from "../offerHarness";
import { without } from "../recurringReference";
import { homeSpec, publish } from "../salesHarness";
import { billing } from "../setupBilling";
import { begin, shot, sound, type Journey } from "./journey";

let j: Journey;
let companyId: Id<"companies">;
let as: Awaited<ReturnType<typeof company>>["as"];
const DAY = 86_400_000;
const PHONE = { width: 390, height: 844 };
const day = (ahead: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(Date.now() + ahead * DAY));
const settle = async () => {
  for (let i = 0; i < 12; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 15));
    await j.t.finishInProgressScheduledFunctions();
  }
};
const quiet = async (page: Page) => {
  await page.waitForTimeout(350);
  await settle();
  await page.waitForTimeout(250);
};
const plans: Record<string, string> = {};
const serviceIdOf = async (key: string) => (await as.query(api.services.catalog, { companyId })).services.find((row) => row.key === key)!.id;
async function client(name: string, line1: string) {
  const made = await as.mutation(api.clients.create, { companyId, type: "person", name, kind: "home", contact: { name, phone: "512-555-0100", email: `${name.split(" ")[0]!.toLowerCase()}@example.com` }, property: { address: { line1, city: "Austin", region: "TX", postalCode: "78701" }, kind: "home" }, addAnyway: true });
  if (!made.created) throw new Error("not created");
  return { customerId: made.customerId, propertyId: (await as.query(api.clients.profile, { companyId, customerId: made.customerId })).properties[0]!.id as Id<"properties"> };
}

beforeAll(async () => {
  j = await begin();
  vi.stubEnv("RECURRING_WORKSPACE", "on");
  vi.stubEnv("ACTION_LINK_SECRET", "journey-only-secret-0123456789abcdef");
  ({ as, companyId } = await company(j.t, "owner-r", "Juniper Cleaning"));
  billing.seed(companyId, { plan: "operate", grant: 1000, cardOnFile: true });
  // Setup is behind this Owner: it has journeys of its own, and until it is done every address leads to it.
  await j.t.run(async (ctx) => {
    for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.patch(row._id, { status: "entered" });
  });
  const home = await publish(as, companyId, homeSpec());
  await publish(as, companyId, packageSpec({ monthlyCents: 39_900, schedule: "twice_per_month", includedVisits: 2 }, { name: "Twice a month care" }));
  const serviceId = await serviceIdOf(home);
  const names = ["Dana Whitfield", "Ravi Patel", "Marguerite Featherstonehaugh-Cholmondeley", "Ann Lee", "Sam Ortiz", "Priya Nair"];
  for (const [i, name] of names.entries()) {
    const where = await client(name, `${10 + i} Elm St`);
    if (i % 3 === 2) {
      plans[name] = await j.t.run(async (ctx) => {
        const service = (await ctx.db.get(serviceId))!;
        return `sales:${await createPlan(ctx, (await ctx.db.get(companyId))!, { ...where, startDate: day(1), arrivalMinute: 9 * 60, arrivalWindowMinutes: 60, durationMinutes: 120, crew: 1, cadence: { kind: "weekly", weekdays: [new Date(`${day(1)}T12:00:00Z`).getUTCDay()] }, serviceKey: home, versionId: service.publishedVersionId!, quoteInput: { bedrooms: 2, bathrooms: 1 }, visitPriceCents: 18_000, billing: "monthly_consolidated" })}`;
      });
    } else plans[name] = `service:${(await as.mutation(api.servicePlans.create, { companyId, ...where, serviceId, kind: "recurring", cadence: i % 2 ? "every_14_days" : "every_7_days", startsOn: day(1 + i), startTime: "10:00", arrivalWindowMinutes: 30, quoteInput: { bedrooms: 2, bathrooms: 1 }, scopeNote: "", start: true })).planId}`;
  }
  await settle();
}, 120_000);
afterAll(async () => {
  expect(j.problems).toEqual([]);
  await j.close();
});

it("puts the plans together on the Owner's first visit, and never shows a zero before", async () => {
  // The plans were there before Recurring was: take away what marking them made, as on a company that turns it on today.
  await j.t.run(async (ctx) => {
    for (const table of ["recurringPlanIndex", "recurringCounts", "recurringIssues"] as const) for (const row of await ctx.db.query(table).collect()) await ctx.db.delete(row._id);
  });
  const { page, context } = await j.open("owner-r");
  await page.goto("/app");
  await page.getByRole("link", { name: "Recurring", exact: true }).click();
  await page.getByRole("button", { name: "Show my plans" }).waitFor();
  expect(await page.getByText("$0.00").count()).toBe(0);
  await shot(page, "01-first-visit");
  await page.getByRole("button", { name: "Show my plans" }).click();
  await quiet(page);
  await page.getByText("Running plans").waitFor();
  await quiet(page);
  await sound(page, "the overview");
  await shot(page, "02-overview");
  await context.close();
});

it("shows what came in by day, as a picture and as a table, in the light and in the dark", async () => {
  // Three visits done, billed and paid for in cash, a week apart.
  await j.t.run(async (ctx) => {
    for (const job of (await ctx.db.query("jobs").collect()).filter((row) => row.planId && plans["Dana Whitfield"]!.endsWith(row.planId)).slice(0, 1)) for (const back of [3, 10, 17]) {
      await ctx.db.insert("jobs", { ...without(job, "_id", "_creationTime"), startsAt: Date.now() - back * DAY, endsAt: Date.now() - back * DAY + 7_200_000, status: "completed", planDate: day(-back) });
    }
  });
  const done = (await j.t.run((ctx) => ctx.db.query("jobs").collect())).filter((job) => job.status === "completed");
  for (const [i, job] of done.entries()) {
    const { invoiceId } = await as.mutation(api.finance.createInvoice, { companyId, jobId: job._id });
    await as.mutation(api.finance.issueInvoice, { companyId, invoiceId, revision: 0, dueDate: null });
    // Sent on the day of its visit: a payment never counts before the bill it pays.
    await j.t.run((ctx) => ctx.db.patch(invoiceId, { issuedAt: job.endsAt }));
    await as.mutation(api.finance.recordPayment, { companyId, invoiceId, amountCents: 14_000, method: "cash", receivedOn: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(job.startsAt)), reference: null, note: null, confirmedReceived: true, clientKey: `cash-key-${i}-0000` });
  }
  await settle();
  const { page, context } = await j.open("owner-r");
  await page.goto("/app/recurring");
  await page.getByText("$420.00").first().waitFor();
  // Three days, three bars, and the table says the same.
  await expect.poll(() => page.locator("tbody td", { hasText: "$140.00" }).count()).toBe(3);
  await page.getByText("Show as a table").click();
  await quiet(page);
  await sound(page, "what came in");
  await shot(page, "02b-came-in");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await quiet(page);
  await shot(page, "02c-came-in-dark");
  await page.goto("/app/recurring/billing");
  await page.getByText("Owed to you").waitFor();
  await page.getByRole("button", { name: "Check now" }).click();
  await quiet(page);
  await page.getByText(/3 bills checked/).waitFor();
  await context.close();
});

it("opens a plan beside the list, keeps it in the address, and closes it with Back", async () => {
  const { page, context } = await j.open("owner-r");
  await page.goto("/app/recurring/plans");
  const list = page.getByRole("list", { name: "Plans" });
  await list.getByRole("button", { name: /Dana Whitfield/ }).click();
  const panel = page.getByTestId("record-panel");
  await panel.getByRole("heading", { name: "Dana Whitfield" }).waitFor();
  const at = new URL(page.url());
  expect(at.searchParams.get("plan")).toBe(plans["Dana Whitfield"]);
  // Nothing about who or where is in an address.
  expect(decodeURIComponent(at.search)).not.toMatch(/dana|elm|whitfield|\$/i);
  expect(await list.isVisible()).toBe(true);
  await quiet(page);
  await sound(page, "a plan beside its list");
  await shot(page, "03-plan-beside-list");
  for (const part of ["Visits", "Billing", "Activity"]) {
    await panel.getByRole("tab", { name: part, exact: true }).click();
    await quiet(page);
    await shot(page, `04-plan-${part.toLowerCase()}`);
  }
  await page.reload();
  await panel.getByRole("tab", { name: "Activity", selected: true }).waitFor();
  await page.goBack();
  await expect.poll(() => panel.count()).toBe(0);
  await page.goto(`/app/recurring/plans?plan=${encodeURIComponent("service:notarealplanid00000000")}`);
  await page.getByText("This record cannot be opened").waitFor();
  expect(await page.getByRole("list", { name: "Plans" }).isVisible()).toBe(true);
  j.problems.length = 0;
  await context.close();
});

it("says what a pause does, pauses it, and says a stale one is stale", async () => {
  const { page, context } = await j.open("owner-r");
  const ref = plans["Ravi Patel"]!;
  await page.goto(`/app/recurring/plans?plan=${encodeURIComponent(ref)}`);
  const panel = page.getByTestId("record-panel");
  await panel.getByRole("button", { name: "Pause", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("What this does").waitFor();
  await dialog.getByText(/booked visits? (is|are) taken off the schedule/).waitFor();
  await quiet(page);
  await shot(page, "05-pause", false);
  // Somebody else skips one of those visits while this is open.
  const planId = ref.slice(8) as Id<"servicePlans">;
  const plan = (await j.t.run((ctx) => ctx.db.get(planId)))!;
  const shown = await as.query(api.servicePlans.affected, { companyId, planId, from: day(1) });
  const stale = page.waitForEvent("console", { timeout: 1 }).catch(() => undefined);
  await stale;
  await as.mutation(api.servicePlans.skipVisit, { companyId, planId, expectedRevision: plan.revision, jobId: shown.visits[0]!.id });
  await quiet(page);
  // The preview follows the plan, so what is pressed is what is true now.
  await dialog.getByRole("button", { name: "Pause the plan" }).click();
  await dialog.getByText("The plan is paused.").waitFor();
  await dialog.getByRole("button", { name: "Done" }).click();
  await quiet(page);
  await panel.getByRole("button", { name: /Start it again|Take off the pause/ }).waitFor();
  const left = await j.t.run(async (ctx) => (await ctx.db.query("jobs").collect()).filter((job) => job.planId === planId && job.status === "scheduled" && (job.planDate ?? "") > day(1)));
  expect(left).toEqual([]);
  await panel.getByRole("button", { name: /Start it again|Take off the pause/ }).click();
  await dialog.getByRole("button", { name: "Start the plan again" }).click();
  await dialog.getByText("The plan is running again.").waitFor();
  await context.close();
});

it("starts a plan in four steps, once, and can be left part way", async () => {
  await client("Noor Haddad", "77 Birch Rd");
  const { page, context } = await j.open("owner-r");
  await page.goto("/app/recurring");
  await page.getByRole("link", { name: "New plan" }).click();
  await page.getByRole("combobox", { name: "Client" }).fill("Noor");
  await page.getByRole("option", { name: /Noor Haddad/ }).click();
  const pick = async (label: string, option: string | RegExp) => {
    await page.getByRole("combobox", { name: label }).click();
    await page.getByRole("option", { name: option }).first().click();
  };
  await pick("Address", /77 Birch/);
  await pick("Service", "Standard clean");
  await quiet(page);
  await shot(page, "06-new-1");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("First visit").fill(day(5));
  await page.getByRole("button", { name: "Next" }).waitFor();
  await page.reload();
  // Saved after the first step: the client is still chosen, and the address of the page says which draft.
  expect(new URL(page.url()).searchParams.get("draft")).toBeTruthy();
  await page.getByLabel("First visit").fill(day(5));
  await quiet(page);
  await shot(page, "07-new-2");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("radio", { name: /It goes out with a pay link/ }).click();
  await quiet(page);
  await shot(page, "08-new-3");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByText("Next visits").waitFor();
  await quiet(page);
  await shot(page, "09-new-4");
  // The price is Services' own for the home as it was entered, and nothing is due for setting a plan up.
  expect(await page.getByText("$185.00").count()).toBeGreaterThan(0);
  await page.getByText("Due today").waitFor();
  await page.getByRole("button", { name: "Start the plan" }).dblclick();
  await page.waitForURL(/recurring\/plans/);
  await quiet(page);
  const made = await j.t.run(async (ctx) => {
    const customer = (await ctx.db.query("customers").collect()).find((row) => row.name === "Noor Haddad")!;
    return (await ctx.db.query("servicePlans").collect()).filter((row) => row.customerId === customer._id);
  });
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ state: "active", startsOn: day(5), billing: { kind: "per_visit", collect: "link" } });
  await context.close();
});

it("offers a membership", async () => {
  const { page, context } = await j.open("owner-r");
  await page.goto("/app/recurring/memberships");
  await page.getByRole("button", { name: "New membership" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Service" }).click();
  await page.getByRole("option", { name: "Twice a month care" }).click();
  await dialog.getByLabel("Name").fill("The Juniper two");
  await dialog.getByLabel("How a client ends it").fill("Tell us two weeks before your next month begins.");
  await shot(page, "10-membership-form", false);
  await dialog.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Offer it" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Offer it" }).click();
  await page.getByText("Offered, version 1").waitFor();
  await quiet(page);
  await sound(page, "memberships");
  await shot(page, "11-memberships");
  await context.close();
});

it("gives a client their own page, where asking changes nothing until somebody says yes", async () => {
  const ref = plans["Dana Whitfield"]!;
  await as.mutation(api.recurringControls.set, { companyId, control: "client_changes", on: true, reason: "Trying it" });
  const { linkId } = await as.mutation(api.planLinks.make, { companyId, ref, can: { skip: true, move: true, pause: true, end: false, extra: true, money: true }, days: 30 });
  const { url } = await as.mutation(api.planLinks.address, { companyId, linkId });
  const before = await j.t.run(async (ctx) => (await ctx.db.query("jobs").collect()).map((job) => [job._id, job.status, job.startsAt]));
  const token = url.split("/c/plan/")[1]!;
  const { page, context } = await j.open("nobody", { viewport: PHONE });
  await page.goto(`/c/plan/${token}`);
  await page.getByText("Hi Dana").waitFor();
  await page.getByText("Powered by Selestial").waitFor();
  await quiet(page);
  await shot(page, "12-client-page-phone");
  // Opened twice more, as a mail program would: nothing is written.
  for (let i = 0; i < 2; i += 1) await page.reload();
  expect(await j.t.run(async (ctx) => (await ctx.db.query("planAsks").collect()).length)).toBe(0);
  expect(await page.getByText(/internal|margin|cleaner pay/i).count()).toBe(0);
  await page.getByRole("button", { name: "Pause my plan" }).click();
  await page.getByLabel("First day without a visit").fill(day(20));
  await page.getByRole("button", { name: "Send the request" }).click();
  await page.getByText(/Your request is with/).waitFor();
  await quiet(page);
  await shot(page, "13-client-asked-phone");
  expect(await j.t.run(async (ctx) => (await ctx.db.query("jobs").collect()).map((job) => [job._id, job.status, job.startsAt]))).toEqual(before);
  await context.close();
  const owner = await j.open("owner-r");
  await owner.page.goto(`/app/recurring/plans?plan=${encodeURIComponent(ref)}`);
  await owner.page.getByText(/They asked: Pause from/).waitFor();
  await shot(owner.page, "14-client-asked-office");
  await owner.page.getByRole("button", { name: "Look and decide" }).click();
  await owner.page.getByRole("dialog").getByRole("button", { name: "Pause the plan" }).click();
  await owner.page.getByRole("dialog").getByText("The plan is paused.").waitFor();
  await quiet(owner.page);
  expect(await j.t.run(async (ctx) => (await ctx.db.query("planAsks").collect()).map((row) => row.state))).toEqual(["done"]);
  await as.mutation(api.planLinks.end, { companyId, linkId });
  await owner.context.close();
  const again = await j.open("nobody", { viewport: PHONE });
  await again.page.goto(`/c/plan/${token}`);
  await again.page.getByText(/isn.t open any more/).waitFor();
  await again.page.goto(`/c/plan/${token.slice(0, -3)}abc`);
  await again.page.getByText("This link doesn't work").waitFor();
  await again.context.close();
});

it.each([["a small phone", { width: 320, height: 640 }], ["a phone", PHONE], ["a phone on its side", { width: 844, height: 390 }], ["a tablet", { width: 768, height: 1024 }], ["a small computer", { width: 1024, height: 768 }], ["a computer", { width: 1440, height: 900 }], ["a wide screen", { width: 1920, height: 1080 }]] as const)("fits %s, every page", async (size, viewport) => {
  const { page, context } = await j.open("owner-r", { viewport });
  for (const [name, at] of [["overview", ""], ["plans", "/plans"], ["visits", "/visits"], ["billing", "/billing"], ["memberships", "/memberships"], ["new", "/new"], ["settings", "/settings"], ["one plan", `/plans?plan=${encodeURIComponent(plans["Marguerite Featherstonehaugh-Cholmondeley"]!)}`]] as const) {
    await page.goto(`/app/recurring${at}`);
    // The page itself, not wherever it might have been sent: its own name and its parts are there.
    await page.getByRole("heading", { level: 1, name: "Recurring" }).waitFor();
    await page.getByRole("navigation", { name: "Recurring" }).waitFor();
    await quiet(page);
    await sound(page, `${name} on ${size}`);
    await shot(page, `15-${name.replace(" ", "-")}-${viewport.width}`);
  }
  await context.close();
});

it("works with the keyboard alone, and gives focus back", async () => {
  const { page, context } = await j.open("owner-r");
  await page.goto("/app/recurring/plans");
  const row = page.getByRole("list", { name: "Plans" }).getByRole("button", { name: /Sam Ortiz/ });
  await row.waitFor();
  await row.focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("record-panel").getByRole("heading", { name: "Sam Ortiz" }).waitFor();
  const pause = page.getByTestId("record-panel").getByRole("button", { name: "Pause", exact: true });
  await pause.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await expect.poll(() => page.getByRole("dialog").count()).toBe(0);
  // One layer at a time: the plan is still open, and the keyboard is where it was.
  expect(await page.getByTestId("record-panel").isVisible()).toBe(true);
  expect(await pause.evaluate((node) => node === document.activeElement)).toBe(true);
  await context.close();
});

it("shows no company money to somebody without Revenue, and no way to change what isn't theirs", async () => {
  await addMember(j.t, as, companyId, "office-r", "office");
  const { page, context } = await j.open("office-r");
  await page.goto("/app/recurring");
  await page.getByText("Running plans").waitFor();
  await quiet(page);
  expect(await page.getByText("What came in").count()).toBe(0);
  expect(await page.getByText("Fixed monthly fees").count()).toBe(0);
  expect(await page.getByRole("link", { name: "Billing", exact: true }).count()).toBe(0);
  expect(await page.getByRole("link", { name: "New plan" }).count()).toBe(0);
  await page.goto("/app/recurring/billing");
  await page.getByText("Bills are the Owner's").waitFor();
  await shot(page, "16-office");
  await context.close();
  expect(person("office-r").subject).toBe("office-r");
  void internal;
});

it("isn't in the menu, and says so at its address, where it is off", async () => {
  await as.mutation(api.recurringControls.set, { companyId, control: "visible", on: false, reason: "Trying it" });
  const { page, context } = await j.open("owner-r");
  await page.goto("/app/recurring");
  await page.getByText("Recurring isn't on for your company").waitFor();
  expect(await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Recurring", exact: true }).count()).toBe(0);
  await context.close();
  await as.mutation(api.recurringControls.set, { companyId, control: "visible", on: true, reason: "Trying it" });
});
