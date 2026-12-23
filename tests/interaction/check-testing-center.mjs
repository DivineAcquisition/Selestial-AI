import assert from "node:assert/strict";
import path from "node:path";

/** Staff › Operations › Testing Center: keyboard, a phone's width, and results that read without their colour. */
export async function checkTestingCenter({ check, base, shots }) {
  const start = `${base}?screen=testing`;
  const phone = { viewport: { width: 390, height: 844 } };
  const calls = (page) => page.evaluate(() => (window.__calls ?? []).map((call) => call.name));
  const shot = async (page, name) => {
    await page.evaluate(() => document.fonts.ready);
    if (shots) await page.screenshot({ path: path.join(shots, `testing-center-${name}.png`), fullPage: true });
  };
  const fits = async (page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "the page scrolls sideways");

  await check("testing center: a check's evidence opens from the keyboard and says every stage in words", async (page) => {
    await page.goto(start);
    const item = page.getByRole("listitem").filter({ hasText: "Cal.com booking to one prospect" }).first();
    const button = item.getByRole("button", { name: "See evidence" });
    await button.focus();
    await page.keyboard.press("Enter");
    const hide = item.getByRole("button", { name: "Hide evidence" });
    assert.equal(await hide.getAttribute("aria-expanded"), "true");
    assert.equal(await hide.evaluate((node) => node === document.activeElement), true, "the button keeps the focus");
    const stages = item.getByRole("list").getByRole("listitem");
    assert.equal(await stages.count(), 9);
    for (const text of await stages.allInnerTexts()) assert.match(text, /Yes|No|Doesn't apply|Not reached/);
    await shot(page, "evidence");
    await page.keyboard.press("Enter");
    await item.getByRole("button", { name: "See evidence" }).waitFor();
  });

  await check("testing center: a check that couldn't run is retried, one that passed is run anew, each by its own call", async (page) => {
    await page.goto(start);
    await page.getByText("Can't run here").waitFor();
    await page.getByRole("button", { name: /^Retry: One event/ }).click();
    await page.getByRole("button", { name: /^Run: Stop all agents/ }).click();
    assert.deepEqual(await calls(page), ["testingCenter:retry", "testingCenter:start"]);
  });

  await check("testing center: filters say what they show, and every row has its result as a word", async (page) => {
    await page.goto(start);
    const group = page.getByRole("group", { name: "Show" });
    await group.getByRole("button", { name: /^Planned/ }).click();
    assert.equal(await group.getByRole("button", { name: /^Planned/ }).getAttribute("aria-pressed"), "true");
    await page.getByRole("combobox", { name: /^Agent/ }).selectOption("company");
    await page.getByText("quickbooks payments").first().waitFor();
    assert.equal(await page.getByText("Planned", { exact: true }).count(), 8);
    await fits(page);
  });

  await check("testing center: fits a phone, and its buttons can be tapped", async (page) => {
    await page.goto(start);
    await page.getByText("Messages waiting to go").waitFor();
    await fits(page);
    for (const button of await page.getByRole("button", { name: /^(Run|Retry|See evidence)/ }).all()) assert.ok((await button.boundingBox()).height >= 28, "a button too small to tap");
    await shot(page, "phone");
  }, phone);
}
