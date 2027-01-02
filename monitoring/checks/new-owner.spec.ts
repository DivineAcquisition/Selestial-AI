import { expect, test, type Page } from "@playwright/test";

import { answerSignUp } from "./sign-up.mjs";

const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
/** Nobody: example.com is set aside for this, and the button that would send it is never pressed. */
const OWNER = { email: "production-check@example.com", password: "Tidy-Harbor-Window-47-Lane", name: "Production Check", birth: "1985-04-02" };

/** What broke in the page's own code, which a visitor would meet as a screen that does nothing. */
function watch(page: Page) {
  const broke: string[] = [];
  page.on("pageerror", (error) => broke.push(error.message));
  return broke;
}

for (const [size, viewport] of Object.entries(SIZES)) {
  test.describe(size, () => {
    test.use({ viewport });

    test("goes from the marketing site to the last step of sign-up", async ({ page }) => {
      const broke = watch(page);
      await page.goto("https://www.selestial.io/");
      // It comes in above the page and pushes it down, so it is answered first. Kept in this browser; nothing is sent.
      await page.getByRole("region", { name: "Cookie choices" }).getByRole("button", { name: "Reject optional" }).click();
      await page.getByRole("link", { name: "Start free trial" }).first().click();
      await page.waitForURL((url) => url.pathname === "/signup");
      const create = await answerSignUp(page, OWNER);
      // It waits for the sign-in service, so this also says that one is answering.
      await expect(create).toBeEnabled();
      expect(broke).toEqual([]);
    });
  });
}

test("the sign-in page is ready", async ({ page }) => {
  const broke = watch(page);
  await page.goto("https://app.selestial.io/login");
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password", { exact: true }).fill(OWNER.password);
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled();
  expect(broke).toEqual([]);
});

/** No such company: the page can only say so once it has asked the backend, which is what this is for. */
for (const [what, address, words] of [
  ["booking", "https://link.selestial.io/b/no-such-company/no-such-form", "This booking page isn't available"],
  ["application", "https://link.selestial.io/apply/no-such-company", "This page isn't available"],
] as const) {
  test(`the ${what} page gets its answer from the backend`, async ({ page }) => {
    const broke = watch(page);
    await page.goto(address);
    await expect(page.getByText(words).first()).toBeVisible({ timeout: 20_000 });
    expect(broke).toEqual([]);
  });
}
