import assert from "node:assert/strict";
import path from "node:path";

/**
 * Release notes end to end in a browser (./releases.tsx): the changelog's filter and its links, What's new in Help &
 * Support, the product news choice, and HQ's queue, edition and settings. Nothing is sent: every call is recorded.
 */
export async function checkReleases({ check, base, shots }) {
  const phone = { viewport: { width: 360, height: 760 } };
  const open = async (page, part, rest = "") => {
    page.setDefaultTimeout(8000);
    await page.goto(`${base}?screen=releases&part=${part}${rest}`);
    await page.locator("#root > *").first().waitFor();
  };
  const calls = (page, name) => page.evaluate((wanted) => window.__calls.filter((row) => !wanted || row.name === wanted), name);
  const fits = async (page, name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${name} scrolls sideways`);
    if (shots) await page.screenshot({ path: path.join(shots, `releases-${name}.png`), fullPage: true });
  };
  const note = (page, id) => page.locator(`[id="${id}"]`);

  await check("releases: the changelog filters by reader from the keyboard, and says how many it shows", async (page) => {
    await open(page, "changelog");
    const all = await page.locator("ol > li").count();
    const developers = page.getByRole("button", { name: "Developers", exact: true });
    await page.getByRole("button", { name: "Everything" }).focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    assert.equal(await developers.evaluate((node) => node === document.activeElement), true, "Tab reaches Developers");
    await page.keyboard.press("Enter");
    assert.equal(await developers.getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("ol > li:visible").count(), 1);
    assert.match(await page.getByRole("status").innerText(), /1 update shown/);
    assert.match(page.url(), /audience=developers/);
    await page.getByRole("button", { name: "Everything" }).click();
    assert.equal(await page.locator("ol > li:visible").count(), all);
  });

  await check("releases: a link to a note shows it even when the filter in the address would hide it", async (page) => {
    await open(page, "changelog", "&audience=developers#2026-11-25-care");
    await note(page, "2026-11-25-care").waitFor({ state: "visible" });
    assert.equal(await page.getByRole("button", { name: "Everything" }).getAttribute("aria-pressed"), "true");
    await page.waitForFunction(() => {
      const { top, bottom } = document.getElementById("2026-11-25-care").getBoundingClientRect();
      return top >= 0 && bottom <= window.innerHeight;
    });
    // Then a filter chosen by hand stands, and a new link opens it again.
    await page.getByRole("button", { name: "Developers", exact: true }).click();
    assert.equal(await note(page, "2026-11-25-care").isVisible(), false);
    await page.evaluate(() => (window.location.hash = "2026-12-05-marketing"));
    await note(page, "2026-12-05-marketing").waitFor({ state: "visible" });
  });

  await check("releases: every note has a link of its own that the keyboard can reach and see", async (page) => {
    await open(page, "changelog");
    const link = note(page, "2026-12-06-docs").getByRole("link", { name: /^Link to/ });
    await link.focus();
    assert.equal(await link.evaluate((node) => getComputedStyle(node).opacity), "1");
    assert.equal(await link.getAttribute("href"), "#2026-12-06-docs");
  });

  await check("releases: the changelog, and an empty one, on a phone", async (page) => {
    await open(page, "changelog");
    await fits(page, "changelog-phone");
    await open(page, "changelog-empty");
    await page.getByText("Nothing has shipped here yet").waitFor();
  }, phone);

  await check("releases: What's new marks what it shows as seen once, and stays still while it is read", async (page) => {
    await open(page, "news");
    assert.equal(await page.getByText("New to you").count(), 2);
    await page.waitForTimeout(150);
    const seen = await calls(page, "releaseFeed:seen");
    assert.equal(seen.length, 1);
    assert.equal(seen[0].args.ids.length, 3);
    // The answer changed underneath. The list on screen didn't.
    assert.equal(await page.getByText("New to you").count(), 2);
    assert.equal(await page.getByRole("dialog").count(), 0);
    const all = page.getByRole("link", { name: /See every update/ });
    assert.equal(await all.getAttribute("href"), "/updates");
    await page.getByText("How to use it").first().click();
    await page.getByText("Choose a backup cleaner on the visit, then save.").waitFor({ state: "visible" });
    await fits(page, "whats-new");
  }, phone);

  await check("releases: What's new that can't load says so, and what is beside it still works", async (page) => {
    await open(page, "news-failed");
    await page.getByText(/didn.t load here/).waitFor();
    await page.getByLabel("Unsaved note").fill("still typing");
    assert.equal(await page.getByLabel("Unsaved note").inputValue(), "still typing");
    assert.deepEqual(await calls(page), []);
  });

  await check("releases: product news is off, and developer changes are asked about only once it is on", async (page) => {
    await open(page, "preferences");
    const developers = page.getByRole("switch", { name: "Developer changes" });
    assert.equal(await developers.count(), 0);
    await page.getByRole("switch", { name: "Product news" }).click();
    await developers.waitFor();
    assert.equal(await page.getByRole("radio").count(), 0, "only major updates are emailed, so there is no how often");
    await developers.focus();
    await page.keyboard.press("Space");
    await page.waitForTimeout(100);
    assert.deepEqual((await calls(page, "notifications:setProductNews")).at(-1).args, { companyId: "c", frequency: "major", developers: true });
    await fits(page, "preferences");
  }, phone);

  for (const [size, viewport] of Object.entries({ desk: { viewport: { width: 1440, height: 1000 } }, phone })) {
    await check(`releases: HQ's queue, edition and settings fit at ${size} width`, async (page) => {
      for (const part of ["queue", "editing", "scheduled", "sent", "settings"]) {
        await open(page, part);
        await page.getByRole("heading", { level: 1 }).waitFor();
        await fits(page, `${part}-${size}`);
      }
    }, viewport);
  }

  await check("releases: HQ shows a Dispatch-only reader less than a full-platform one, in the subject too", async (page) => {
    await open(page, "editing");
    const reader = page.getByLabel("As seen by");
    await page.getByRole("button", { name: "Plain text" }).click();
    await reader.selectOption("full");
    await page.locator("pre", { hasText: "Read an applicant" }).waitFor();
    await reader.selectOption("dispatch");
    const text = page.locator("pre", { hasText: "Choose who Dispatch asks first" }).last();
    await text.waitFor();
    assert.doesNotMatch(await text.innerText(), /applicant/i);
    await page.getByRole("button", { name: "Phone" }).click();
    assert.equal(await page.locator("iframe").getAttribute("sandbox"), "", "the preview can run nothing");
  });

  await check("releases: an approval names the revision and the count on screen, and a change has to be saved first", async (page) => {
    await open(page, "editing");
    await page.getByRole("radio", { name: /Publish only/ }).check();
    const publish = page.getByRole("button", { name: "Publish only", exact: true });
    assert.equal(await publish.isEnabled(), true);
    await page.getByLabel("Subject").fill("A better subject");
    assert.equal(await publish.isDisabled(), true);
    await page.getByText(/Save your changes first/).waitFor();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const [saved] = await calls(page, "releases:save");
    assert.equal(saved.args.subject, "A better subject");
    assert.deepEqual(await calls(page, "releases:approve"), []);
    await publish.click();
    const [approved] = await calls(page, "releases:approve");
    assert.deepEqual(Object.keys(approved.args).sort(), ["editionId", "eligible", "mode", "revision"]);
    assert.equal(approved.args.mode, "publish_only");
  });

  await check("releases: the updates page puts what needs doing first, with its steps, and fits a phone", async (page) => {
    await open(page, "updates");
    const first = page.locator("section").first().locator("ol > li").first();
    assert.match(await first.innerText(), /Action required[\s\S]*What to do[\s\S]*1[\s\S]*Booking rules/);
    assert.equal(await first.getByRole("link", { name: "Open Booking rules" }).getAttribute("href"), "/app/agents/sales/booking-forms?panel=rules");
    await fits(page, "updates-phone");
  }, phone);

  await check("releases: a service notice is offered only what someone has to act on", async (page) => {
    await open(page, "queue");
    await page.getByRole("button", { name: "New edition" }).click();
    const dialog = page.getByRole("dialog");
    assert.equal(await dialog.getByRole("checkbox", { name: /own pipeline/ }).count(), 1);
    assert.equal(await dialog.getByRole("checkbox", { name: /book again after paying/ }).count(), 0, "a small fix isn't emailed");
    await dialog.getByLabel("What it is").selectOption("service");
    assert.equal(await dialog.getByLabel("Who it is for").isDisabled(), true);
    assert.equal(await dialog.getByRole("checkbox").count(), 1);
    await dialog.getByRole("checkbox", { name: /Check what customers pay/ }).click();
    await dialog.getByRole("button", { name: "Start with these" }).click();
    assert.deepEqual((await calls(page, "releases:create"))[0].args, { kind: "announcement", audience: "product", reach: "affected", entryIds: ["2026-12-28-booking-form-payments"] });
  });

  await check("releases: canceling asks once more, and pausing everything asks why", async (page) => {
    await open(page, "scheduled");
    await page.getByRole("button", { name: "Cancel edition" }).click();
    assert.deepEqual(await calls(page), []);
    await page.getByRole("button", { name: "Keep it" }).click();
    await open(page, "queue");
    await page.getByRole("button", { name: "Pause every update email" }).click();
    await page.getByRole("dialog").getByRole("textbox").fill("A wrong link");
    await page.getByRole("button", { name: "Pause now" }).click();
    assert.deepEqual((await calls(page, "releases:pauseAll"))[0].args, { reason: "A wrong link" });
  });
}
