/**
 * The areas with a way of working of their own, used for real before and after any change of look: an agreement answered one
 * question at a time while its paper fills in, a service made from a ready one, a job priced in the studio, a workflow
 * changed on its canvas, and a deal moved along the pipeline. What each is for is checked, not how it is drawn, so a restyle passes and a flattened one doesn't.
 * docs/design-system/11-white-glass.md lists them all. Each asks again after a reload, so what was done is on the backend.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Page } from "playwright";

import { juniper, still } from "./everything";
import { begin, shot, sound, type Journey } from "./journey";

let j: Journey;
beforeAll(async () => {
  j = await begin();
  await juniper(j);
}, 120_000);
afterAll(() => j.close());

const SIZES = [
  ["a computer", { width: 1280, height: 900 }],
  ["a phone", { width: 390, height: 844 }],
] as const;
const open = async (viewport: { width: number; height: number }, at: string): Promise<Page> => {
  const { page } = await j.open("presenter", { viewport });
  await page.goto(at);
  await still(page);
  return page;
};

it.each(SIZES)("an agreement is built one answer at a time, and its paper fills in, on %s", async (size, viewport) => {
  const page = await open(viewport, "/app/agreements/new");
  await page.getByRole("button", { name: /Eastside Bungalow/ }).click();
  await page.getByRole("button", { name: /An office/ }).click();
  await page.waitForURL(/\/app\/agreements\/(?!new)/);
  await still(page);
  const steps = page.getByRole("list", { name: "Where this agreement is" });
  expect((await steps.getByRole("listitem").allInnerTexts()).map((step) => step.trim())).toEqual(["Write", "Read", "Sign", "In force"]);

  const toGo = async () => Number((await page.getByRole("heading", { name: /\d+ answers? to go/ }).innerText()).match(/\d+/)![0]);
  const before = await toGo();
  const question = page.locator("form").filter({ has: page.getByRole("button", { name: "Decide later" }) });
  await question.getByRole("textbox").fill("Rae Okafor, Owner");
  await question.getByRole("button", { name: "Save" }).click();
  await page.getByRole("heading", { name: `${before - 1} answers to go` }).waitFor();

  // A blank on the paper opens its own question, and the answer is then on the paper.
  const paper = page.getByRole("list", { name: "What it says, in short" });
  await page.getByRole("button", { name: "Price", exact: true }).click();
  const answers = page.getByRole("dialog", { name: "Every answer" });
  const price = answers.getByRole("textbox", { name: /price|charge|cost/i }).first();
  await price.fill("260");
  await answers.getByRole("button", { name: /^Save/ }).first().click();
  await page.keyboard.press("Escape");
  await answers.waitFor({ state: "hidden" });
  await page.getByText("$260", { exact: true }).first().waitFor();
  await paper.waitFor();

  await page.getByRole("button", { name: "Every word", exact: true }).click();
  await page.getByText("Rae Okafor, Owner").first().waitFor();
  await shot(page, `agreement-${size}`);
  await page.reload();
  await still(page);
  expect(await toGo()).toBe(before - 2);
  await page.getByText("$260", { exact: true }).first().waitFor();
  await sound(page, "the agreement");
  await page.context().close();
}, 90_000);

it.each(SIZES)("a service is made from a ready one, and a job is priced line by line in the studio, on %s", async (size, viewport) => {
  const page = await open(viewport, "/app/services/new");
  await page.getByRole("button", { name: /Start from a ready one/ }).or(page.getByRole("link", { name: /Start from a ready one/ })).click();
  await page.getByRole("button", { name: /Move-in \/ move-out clean/ }).click();
  await page.getByRole("dialog", { name: "Move-in / move-out clean" }).getByRole("button", { name: "Use this one" }).click();
  await page.waitForURL(/\/app\/services\/(?!new)/);
  await still(page);
  // Ready to sell but for one thing: the example's prices have to become theirs first.
  await page.getByRole("heading", { name: "Move-in / move-out clean needs 1 thing." }).waitFor();
  await page.getByText("Are these your prices?").waitFor();
  await shot(page, `service-${size}`);
  await page.goto("/app/services");
  await still(page);
  await page.getByText("Move-in / move-out clean").first().waitFor();

  await page.goto("/app/services/studio");
  await still(page);
  // 3 bedrooms and 2 bathrooms, then a fourth: the price, its line and the time all follow.
  await page.getByText("$330", { exact: true }).first().waitFor();
  await page.getByRole("button", { name: "More: Bedrooms" }).first().click();
  await page.getByText("$365", { exact: true }).first().waitFor();
  await page.getByText("$220 with 1 bed and 1 bath + 3 more bedrooms × $35 + 1 more bathroom × $40").waitFor();
  await page.getByText("1 cleaner, about 5 hours").waitFor();
  await sound(page, "the studio");
  await page.context().close();
}, 90_000);

it("a workflow is changed on its canvas, step by step, and the draft keeps it", async () => {
  const page = await open(SIZES[0][1], "/app/agents/sales/playbook#workflows");
  const steps = page.locator(".react-flow__node");
  const titles = async () => (await steps.allInnerTexts()).map((words) => words.match(/A quote is sent|Wait before reminder \d|Send reminder \d|Comes to you/)?.[0]);
  const whole = ["A quote is sent", "Wait before reminder 1", "Send reminder 1", "Wait before reminder 2", "Send reminder 2", "Wait before reminder 3", "Send reminder 3", "Comes to you"];
  expect((await titles()).sort()).toEqual([...whole].sort());

  // Nobody has changed anything yet, so it doesn't say they have.
  expect(await page.getByText(/unsaved edits/).count()).toBe(0);
  const choose = async (title: string) => {
    await page.getByRole("button", { name: "Show the whole workflow" }).click();
    await steps.filter({ hasText: title }).click();
  };
  // The last reminder and its wait come off, and the steps either side close up.
  for (const title of ["Send reminder 3", "Wait before reminder 3"]) {
    await choose(title);
    await page.getByRole("button", { name: `Take “${title}” off` }).click();
    await steps.filter({ hasText: title }).waitFor({ state: "detached" });
  }
  await choose("Wait before reminder 2");
  await page.getByRole("textbox", { name: "Wait before reminder 2", exact: true }).or(page.getByRole("spinbutton", { name: "Wait before reminder 2", exact: true })).fill("96");
  await steps.filter({ hasText: "96 hours later" }).waitFor();
  await page.getByRole("button", { name: "Start a draft" }).click();
  await page.getByText(/^Draft saved/).waitFor();
  await shot(page, "canvas");

  await page.reload();
  await still(page);
  await steps.filter({ hasText: "96 hours later" }).waitFor();
  expect((await titles()).sort()).toEqual(whole.filter((title) => !title.endsWith("3")).sort());

  // A step goes back on from the list on the left.
  await page.getByRole("button", { name: "Add Wait" }).click();
  await expect.poll(() => steps.count()).toBe(7);
  await page.context().close();
}, 90_000);

it("a deal is added, dropped on an empty stage, moved from a phone and lost with its reason, and the pipeline keeps it", async () => {
  const board = "/app/agents/sales/pipeline?pipeline=residential";
  let page = await open(SIZES[0][1], board);
  const stage = (name: string) => page.getByRole("group", { name: "Stage to show" }).getByRole("button", { name: new RegExp(`${name}$`) });
  const count = async (name: string) => Number((await stage(name).innerText()).match(/\d+/)![0]);
  const column = (name: string) => page.getByRole("region", { name, exact: true });
  const deal = () => page.getByRole("button", { name: "Maple Court, weekly", exact: true });

  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: "A deal by hand" }).click();
  await page.getByRole("textbox", { name: "Deal" }).fill("Maple Court, weekly");
  await page.getByRole("button", { name: "Add", exact: true }).last().click();
  await column("New").getByRole("button", { name: "Maple Court, weekly", exact: true }).waitFor();

  // A stage with nothing in it has no column, and its place in the row takes the deal.
  const before = await count("Quote ready");
  expect(await column("Quote ready").count()).toBe(before ? 1 : 0);
  await page.locator("article", { has: deal() }).dragTo(stage("Quote ready"));
  await column("Quote ready").getByRole("button", { name: "Maple Court, weekly", exact: true }).waitFor();
  expect(await count("Quote ready")).toBe(before + 1);
  // Pressed, a stage is shown alone; pressed again, the others are back.
  await stage("Quote ready").click();
  expect(await page.locator("[data-stages]").getByRole("region").count()).toBe(1);
  await stage("Quote ready").click();
  await shot(page, "pipeline-a computer");
  await sound(page, "the pipeline");
  await page.context().close();

  page = await open(SIZES[1][1], board);
  await stage("Quote ready").click();
  await deal().waitFor();
  await shot(page, "pipeline-a phone");
  await sound(page, "the pipeline on a phone");
  await page.getByRole("button", { name: "More for Maple Court, weekly" }).click();
  await page.getByRole("menuitem", { name: "Move to Details" }).click();
  await stage("Details").click();
  await deal().waitFor();
  await page.getByRole("button", { name: "More for Maple Court, weekly" }).click();
  await page.getByRole("menuitem", { name: "Move to Lost" }).click();
  const why = page.getByRole("dialog").or(page.getByRole("alertdialog"));
  await why.getByRole("textbox").fill("Went with a neighbor");
  await why.getByRole("button", { name: "Mark as lost" }).click();
  await deal().waitFor({ state: "detached" });
  await page.reload();
  await still(page);
  await page.getByRole("button", { name: /^Lost/ }).click();
  await page.getByRole("region", { name: "Lost deals" }).getByText("Maple Court, weekly").waitFor();
  await page.context().close();
}, 90_000);
