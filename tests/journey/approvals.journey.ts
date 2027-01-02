/**
 * Approvals in a browser, on a computer and a phone: one decision wears the outline and has the one filled button, a tap
 * approves nothing and a hold approves it, skipping keeps its reason, several are decided together, and a message a client
 * wrote is called theirs. Each answer is asked of the backend again afterwards. docs/design-system/08-approvals-desk.md.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Page } from "playwright";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { presenter } from "../presenterHarness";
import { juniper, still } from "./everything";
import { begin, shot, sound, type Journey } from "./journey";

let j: Journey;
let companyId: Id<"companies">;
beforeAll(async () => {
  j = await begin();
  companyId = await juniper(j);
}, 120_000);
afterAll(() => j.close());

const HOUR = 3_600_000;
const ask = (summary: string, hours: number) =>
  j.t.mutation(internal.approvals.request, { companyId, action: "sales.follow_up", summary, reason: `Why: ${summary}.`, authorizes: `Only this: ${summary}.`, ifWaiting: "Nothing is sent.", decideBy: Date.now() + hours * HOUR });
const statuses = async (status: "approved" | "skipped") => (await j.t.withIdentity(presenter).query(api.approvals.list, { companyId, status })).map((row) => row.summary);
/** The held buttons and Decide buttons drawn filled, by the decision they are on. */
const filled = (page: Page) => page.locator("[data-decision] button.ui-btn-primary");
const card = (page: Page, title: string) => page.locator("article[data-decision]").filter({ hasText: title });
async function hold(page: Page, button: ReturnType<Page["locator"]>) {
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1_200);
  await page.mouse.up();
}

it.each([
  ["a computer", { width: 1280, height: 900 }],
  ["a phone", { width: 390, height: 844 }],
] as const)("decisions are made one at a time and together, on %s", async (size, viewport) => {
  const named = (words: string) => `${words} from ${size}`;
  const [first, second, third, fourth] = [named("Follow up with Ana"), named("Follow up with Ben"), named("Follow up with Cleo"), named("Follow up with Dev")];
  for (const [index, title] of [first, second, third, fourth].entries()) await ask(title, 1 + index);
  const { page } = await j.open("presenter", { viewport });
  await page.goto("/app/approvals");
  await still(page);

  const count = async () => Number((await page.getByRole("heading", { level: 1 }).innerText()).match(/^(\d+) waiting for you/)![1]);
  const before = await count();
  expect(before).toBe(await page.locator("article[data-decision]").count());
  // The soonest is next: the only one outlined, and the only filled button.
  const next = page.locator("article[aria-current=true]");
  expect(await next.count()).toBe(1);
  expect(await next.innerText()).toContain(first);
  expect(await filled(page).count()).toBe(1);
  expect(await next.locator("button.ui-btn-primary").innerText()).toContain("Hold to approve");

  // A client's own message is the client's, not something the agent sent.
  await page.getByRole("heading", { name: /^The client wrote: "/ }).first().waitFor();
  expect(await page.getByText("Sent a message").count()).toBe(0);
  await sound(page, "Approvals");
  await shot(page, `approvals-${size}`);

  // Everything a card says is there: what a yes does, why it asks, what waiting costs.
  await card(page, first).getByText("Why Sales asks").click();
  for (const words of [`Only this: ${first}.`, `Why: ${first}.`, "Nothing is sent."]) await card(page, first).getByText(words).waitFor();

  // A tap does nothing. Held, it is approved, and the next one takes the outline.
  await card(page, first).getByRole("button", { name: "Hold to approve" }).click();
  expect(await statuses("approved")).not.toContain(first);
  await hold(page, card(page, first).getByRole("button", { name: "Hold to approve" }));
  await page.locator("[data-decision-result]").filter({ hasText: first }).waitFor();
  await card(page, first).waitFor({ state: "detached" });
  expect(await statuses("approved")).toContain(first);
  expect(await next.innerText()).toContain(second);
  expect(await filled(page).count()).toBe(1);

  // The keys act on the outlined one: s asks why.
  await page.keyboard.press("s");
  await card(page, second).getByText("Why skip it?").waitFor();
  await card(page, second).locator("form").getByRole("button", { name: "Skip" }).click();
  await card(page, second).waitFor({ state: "detached" });
  expect(await statuses("skipped")).toContain(second);

  // j moves the outline; a selection moves the filled button to the bar that decides them all.
  await page.keyboard.press("j");
  await expect.poll(() => next.innerText()).toContain(fourth);
  await page.keyboard.press("x");
  await card(page, third).getByRole("checkbox").click();
  const bar = page.getByRole("region", { name: "Decide the selected proposals" });
  await bar.getByText("2 selected").waitFor();
  expect(await filled(page).count()).toBe(0);
  await sound(page, "Approvals with two selected");
  await shot(page, `approvals-selected-${size}`, false);
  await hold(page, bar.getByRole("button", { name: "Hold to approve 2" }));
  await page.getByText("Approved 2 proposals.").waitFor();
  expect(await statuses("approved")).toEqual(expect.arrayContaining([third, fourth]));

  // The grouped review still opens, and the page says the same after it is asked again.
  await page.getByRole("button", { name: "Review all in groups" }).click();
  await page.getByRole("dialog").getByText("Handed to you", { exact: true }).waitFor();
  await shot(page, `approvals-review-all-${size}`, false);
  await page.keyboard.press("Escape");
  await page.reload();
  await still(page);
  expect(await count()).toBe(before - 4);
  // What is handed to a person opens its record.
  await next.getByRole("button", { name: "Decide" }).click();
  await page.getByRole("dialog").first().waitFor();
  expect(j.problems).toEqual([]);
  await page.context().close();
}, 90_000);

it("a long queue adds one line with the way into the grouped review, and a group is skipped from there", async () => {
  for (let n = 1; n <= 20; n += 1) await ask(`Reminder ${n}`, 20 + n);
  const { page } = await j.open("presenter", { viewport: { width: 390, height: 844 } });
  await page.goto("/app/approvals");
  await still(page);
  await page.getByText(/^Review them in \d+ groups, and decide or close a whole group at once$/).waitFor();
  expect(await page.getByRole("button", { name: "Review all in groups" }).count()).toBe(0);
  await sound(page, "a long queue");
  await shot(page, "approvals-long", false);
  await page.getByRole("button", { name: "Review all", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Hold to approve 20" }).waitFor();
  await shot(page, "approvals-long-review", false);
  await dialog.getByRole("button", { name: "Skip 20" }).click();
  await dialog.locator("form").getByRole("button", { name: "Skip 20" }).click();
  await dialog.getByText("Skipped 20 of 20").waitFor();
  expect((await statuses("skipped")).filter((title) => title.startsWith("Reminder ")).length).toBe(20);
  await page.context().close();
}, 90_000);
