import assert from "node:assert/strict";
import path from "node:path";

export async function checkWorkspaces({ check, base, shots }) {
  async function capture(page, name) {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name + " overflow");
    if (shots) await page.screenshot({ path: path.join(shots, name + ".png") });
  }
  const root = base + "?screen=workspace";
  const destinations = [
    ["sales", "pipeline?open="],
    ["dispatch", "dispatch-board?open="],
    ["retention", "recovery?case="],
    ["customer-care", "requests?open="],
    ["quality", "reviews?review="],
    ["marketing", "campaigns/"],
  ];
  const evidence = {
    sales: "Email consent missing",
    dispatch: "Jo Park",
    retention: "Service frequency changed",
    "customer-care": "Open the request to retry delivery.",
    quality: "Sink photo missing",
    marketing: "Make moving day easier",
  };
  for (const [agent, destination] of destinations) {
    await check(agent + " shows its record and hands off without executing", async (page) => {
      page.setDefaultTimeout(12000);
      await page.goto(root + "&agent=" + agent);
      const href = "/app/agents/" + agent + "/" + destination + "record123";
      await page
        .locator('main a[href="' + href + '"]')
        .first()
        .waitFor();
      await capture(page, agent + "-brief");
      await page.locator('main a[href$="?work=records"]').click();
      const panel = page.getByRole("complementary", { name: "Work preview" });
      await panel.locator('a[href="' + href + '"]').waitFor();
      if (agent === "dispatch") assert.match(await panel.innerText(), /1 of 2 accepted · Offer pending/);
      assert.equal(await panel.getByText(evidence[agent], { exact: false }).count(), 0);
      await panel.getByRole("button", { name: "View details" }).click();
      await panel.getByText(evidence[agent], { exact: false }).first().waitFor();
      if (agent === "dispatch") {
        await panel.locator("summary").click();
        await panel.getByText(/Schedule conflict/).waitFor();
      }
      if (agent === "customer-care") assert.doesNotMatch(await panel.innerText(), /private text/);
      if (agent === "retention") assert.match(await panel.innerText(), /No consent/);
      await capture(page, agent + "-work");
      await panel.getByRole("button", { name: "Hide details" }).click();
      await panel.getByText(evidence[agent], { exact: false }).first().waitFor({ state: "detached" });
      await panel.getByRole("button", { name: /Ask / }).click();
      await page.waitForFunction(() => document.querySelector("textarea")?.value.length > 0);
      assert.equal(await page.evaluate(() => window.__calls.length), 0);
    });
  }
  await check(
    "Recruiter briefing, draft, split, keyboard, history and return",
    async (page) => {
      page.setDefaultTimeout(6000);
      await page.goto(root);
      await page.getByText("Two applicants are ready for review.").waitFor();
      const composer = page.getByLabel("Message Recruiter", { exact: true });
      assert.equal(await page.getByLabel("Talk to your agents").count(), 0);
      assert.match(await page.getByRole("link", { name: /Maya Lewis/ }).getAttribute("href"), /applicants\?open=candidate0/);
      const arrow = page.locator('button[aria-controls][aria-label*="Recruiter"]').first();
      await arrow.focus();
      await page.keyboard.press("Enter");
      assert.equal(new URL(page.url()).pathname, "/app/agents/recruiter");
      await arrow.press("Space");
      await capture(page, "recruiter-brief");
      await page.getByText("Create application", { exact: true }).click();
      await page.getByText("Continue selected role").click();
      await page.waitForFunction(() => document.querySelector("textarea")?.value.includes("Weekend cleaner"));
      assert.equal(await page.evaluate(() => window.__calls.length), 0);
      await composer.fill("Prepare a weekend application");
      await page.evaluate(() => (window.__failNext = "agentChat:send"));
      await composer.press("Enter");
      await page.getByRole("alert").first().waitFor();
      assert.equal(await composer.inputValue(), "Prepare a weekend application");
      await composer.press("Enter");
      await page.getByText("Weekend hiring", { exact: true }).waitFor();
      const keys = await page.evaluate(() => window.__calls.filter((c) => c.name === "agentChat:send").map((c) => c.args.clientKey));
      assert.equal(keys.length, 2);
      assert.equal(keys[0], keys[1]);
      await capture(page, "recruiter-chat");
      await page.evaluate(() => {
        window.__answers["agentChat:thread"] = { ...window.__answers["agentChat:thread"], recruiting: { needId: "n1", formId: "f1" } };
        window.__notify();
      });
      await page.getByText("Private draft", { exact: true }).waitFor();
      await capture(page, "recruiter-split");
      await page.setViewportSize({ width: 1660, height: 960 });
      await capture(page, "recruiter-wide");
      await page.getByRole("button", { name: "Expand preview" }).click();
      await page.getByRole("button", { name: "Restore split" }).click();
      await page.getByText("Publish application", { exact: true }).click();
      await page.getByText("Confirm publication", { exact: true }).waitFor();
      await page.evaluate(() => {
        const old = window.__answers["recruiterSetup:workspace"];
        window.__answers["recruiterSetup:workspace"] = { ...old, setup: { ...old.setup, revision: 9 } };
        window.__notify();
      });
      await page.getByText(/draft changed/).waitFor();
      assert.equal(await page.getByText("Confirm publication", { exact: true }).count(), 0);
      await page.setViewportSize({ width: 768, height: 1024 });
      await capture(page, "recruiter-tablet");
      await page.setViewportSize({ width: 390, height: 844 });
      await capture(page, "recruiter-mobile-preview");
      await page.getByLabel("Close preview").click();
      await composer.fill("Keep these edits");
      await page.getByRole("link", { name: "Recruiter briefing" }).click();
      await page.getByText("Two applicants are ready for review.").waitFor();
      await capture(page, "recruiter-phone");
      await page.goBack();
      await page.getByLabel("Close preview").click();
      assert.equal(await composer.inputValue(), "Keep these edits");
      await page.goForward();
      await page.getByRole("button", { name: "History", exact: true }).click();
      await page.getByText("Weekend hiring").waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Open menu" }).click();
      await page.getByRole("dialog").getByRole("link", { name: "Applicants", exact: true }).waitFor();
      await page.keyboard.press("Escape");
    },
    { viewport: { width: 1366, height: 820 } },
  );
  for (const [mode, selector] of [
    ["before", "Recruiter finds"],
    ["error", "The owner switched this agent off."],
    ["locked", "Explore Operate"],
    ["setup", "Hiring role"],
  ]) {
    await check("Recruiter " + mode, async (page) => {
      page.setDefaultTimeout(9000);
      await page.goto(root + "&mode=" + mode);
      if (mode === "before") await page.getByPlaceholder("Find an applicant").first().waitFor({ state: "attached" });
      else await page.getByText(selector, { exact: false }).first().waitFor();
      await capture(page, "recruiter-" + mode);
    });
  }
}
