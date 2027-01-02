/**
 * Fills a public form the way a visitor would, page by page, until it says it is done. It answers what it
 * has an answer for, picks the first choice of anything else, and stops with the words on the page when the
 * way forward is missing.
 *
 * @param {import("playwright").Page} page
 * @param {string} name What this form is called in messages and screenshots.
 * @param {RegExp} done The words that say it went through.
 * @param {Record<string, string>} answers What to type, by a pattern of the field's label. An empty one leaves the field alone.
 * @param {(page: import("playwright").Page, name: string) => Promise<unknown>} [seen] Called on every page, for a screenshot.
 */
export async function fillPublicForm(page, name, done, answers, seen = async () => {}) {
  let [step, tries] = [0, 0];
  while (step < 14) {
    await page.waitForTimeout(500);
    if (await page.getByText(done).first().isVisible().catch(() => false)) return step;
    await seen(page, `${name}-${step}`);
    for (const box of await page.locator("input:visible:not([aria-hidden=true]), textarea:visible").all()) {
      if (await box.isDisabled()) continue;
      const type = (await box.getAttribute("type")) ?? "text";
      const label = await box.evaluate((el) => [el.getAttribute("aria-label"), ...[...(el.labels ?? [])].map((row) => row.textContent), el.getAttribute("autocomplete"), el.name].filter(Boolean).join(" "));
      if (type === "checkbox") { if (/agree|consent|confirm|certif|true|18|authorized/i.test(label) && !(await box.isChecked())) await box.check({ force: true }); continue; }
      if (type === "radio" || type === "file" || type === "hidden") continue;
      if (await box.inputValue()) continue;
      const key = Object.keys(answers).find((rule) => new RegExp(rule, "i").test(label));
      if (key && answers[key]) await box.fill(answers[key]);
    }
    // Whatever is still to be chosen: the first answer to each question, a day, the service, then the first free day and time.
    for (const group of await page.locator("[role=radiogroup]:visible").all()) if (!(await group.locator("[aria-checked=true]").count())) await group.locator("[role=radio]:enabled").first().click();
    for (const list of await page.locator("select:visible").all()) if (!(await list.inputValue())) await list.selectOption({ index: 1 });
    for (const list of await page.locator("[role=combobox]:visible").all()) if (/choose/i.test((await list.textContent()) ?? "")) {
      await list.click();
      // A choice made while the list is still opening isn't taken, and it stays open over the page: chosen again, as a person would.
      const options = page.locator("[role=option]:visible");
      for (let picks = 0; picks < 5; picks += 1) {
        await options.last().click();
        if (await options.first().waitFor({ state: "hidden", timeout: 1_000 }).then(() => true, () => false)) break;
      }
    }
    const days = page.locator("[role=checkbox]:visible");
    if ((await days.count()) && !(await page.locator("[role=checkbox][aria-checked=true]").count())) { const when = days.filter({ hasText: /^Daytime$/ }); await ((await when.count()) ? when : days).first().click(); }
    const service = page.getByRole("button", { name: /^Choose (Standard clean|Office cleaning)$/ });
    if ((await service.count()) && !(await page.getByRole("button", { name: "Selected" }).count())) { await service.click(); await page.waitForTimeout(600); }
    const free = page.getByRole("button", { name: /^[A-Z][a-z]+ \d{1,2}$/ }).and(page.locator(":enabled"));
    if (await free.count()) { await free.first().click(); await page.waitForTimeout(600); const time = page.locator("button:visible:enabled").filter({ hasText: /\d{1,2}(:\d\d)?\s?(AM|PM)/i }); if (await time.count()) await time.first().click(); await page.waitForTimeout(500); }
    const next = page.getByRole("button", { name: /^(continue|start my application|see my price|save and continue|save details|send|request a|request my|submit|agree|book|confirm|sign|review)/i }).and(page.locator(":enabled")).last();
    // Still pricing or saving what was just chosen: the button comes back by itself, sooner or later by how busy the machine is.
    // Or the page before was still on screen when this one was answered: whatever is there now is answered again.
    if (!(await next.first().waitFor({ timeout: 3_000 }).then(() => true, () => false))) {
      tries += 1;
      if (tries < 6) continue;
      throw new Error(`${name} stopped at: ${(await page.evaluate(() => document.body.innerText)).slice(0, 600)}`);
    }
    await next.click();
    [step, tries] = [step + 1, 0];
  }
  throw new Error(`${name} never finished: ${(await page.evaluate(() => document.body.innerText)).slice(0, 600)}`);
}
