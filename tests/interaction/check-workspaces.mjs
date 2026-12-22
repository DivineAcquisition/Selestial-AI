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
  await check(
    "Agent progress opens beside the conversation, follows the run record and resizes from the keyboard",
    async (page) => {
      page.setDefaultTimeout(8000);
      await page.goto(root + "&agent=sales&mode=thread");
      await page.getByText("Weekend hiring", { exact: true }).waitFor();
      assert.equal(await page.getByRole("complementary", { name: "Work preview" }).count(), 0, "a finished run with no work opens no preview");
      const step = (id, kind, extra) => ({ id, kind, text: null, tool: null, decision: null, why: null, input: null, output: null, display: [], approval: null, at: Date.now(), words: null, asked: [], ...extra });
      const words = (title, detail = null) => ({ title, detail, inputFacts: [], resultFacts: [] });
      await page.evaluate(
        ({ steps }) => {
          const thread = window.__answers["agentChat:thread"];
          const message = { ...thread.messages[0], text: "Prepare an estimate for Dana Reed's deep clean and send it once I approve." };
          message.run = { ...message.run, status: "running", result: null, finishedAt: null, steps };
          window.__answers["agentChat:thread"] = { ...thread, messages: [message] };
          window.__answers["agentChat:agents"] = window.__answers["agentChat:agents"].map((a) => ({ ...a, activity: "working" }));
          window.__notify();
        },
        {
          steps: [
            step("m1", "model", { asked: ["Looking up the customer"] }),
            step("t1", "tool", { tool: "find_customer", decision: "read", words: words("Looked up the customer", "Dana Reed · 3 bedrooms") }),
            step("m2", "model", { asked: ["Working out the price", "Preparing the estimate", "Sending the estimate"] }),
            step("t2", "tool", { tool: "price", decision: "executed", words: words("Worked out the price", "Deep clean · $240") }),
          ],
        },
      );
      const panel = page.getByRole("complementary", { name: "Work preview" });
      await panel.getByText("Sending the estimate").waitFor();
      assert.match(await panel.innerText(), /Preparing[\s\S]*You asked[\s\S]*2 of 4 done/);
      assert.equal(await panel.locator('[data-state="working"]').count(), 1);
      // The conversation keeps one line for the work the preview shows.
      await page.getByText(/shown in the preview/).waitFor();
      const handle = page.getByRole("separator", { name: "Resize preview" });
      assert.equal(await handle.getAttribute("aria-valuenow"), "58");
      await capture(page, "progress-running");
      await handle.focus();
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowLeft");
      assert.equal(await handle.getAttribute("aria-valuenow"), "62");
      await page.keyboard.press("End");
      assert.equal(await handle.getAttribute("aria-valuenow"), "40");
      await handle.dblclick();
      assert.equal(await handle.getAttribute("aria-valuenow"), "58");
      await page.evaluate(() => {
        const thread = window.__answers["agentChat:thread"];
        const message = thread.messages[0];
        const steps = [
          ...message.run.steps,
          { ...message.run.steps[3], id: "t3", tool: "prepare_estimate", words: { title: "Prepared the estimate", detail: null, inputFacts: [], resultFacts: [] } },
          { ...message.run.steps[3], id: "t4", tool: "send_estimate", decision: "proposed", approval: { id: "ap1", status: "pending", summary: "Send the $240 estimate to Dana Reed" }, words: { title: "Send the estimate", detail: "Waits for your approval", inputFacts: [], resultFacts: [] } },
        ];
        window.__answers["agentChat:thread"] = { ...thread, messages: [{ ...message, run: { ...message.run, status: "waiting_approval", steps } }] };
        window.__notify();
      });
      await panel.getByText("Needs your approval").first().waitFor();
      await panel.getByText(/waiting for your decision in the conversation/).waitFor();
      await capture(page, "progress-approval");
      await page.evaluate(() => {
        const thread = window.__answers["agentChat:thread"];
        const message = thread.messages[0];
        const steps = message.run.steps.map((s) => (s.approval ? { ...s, approval: { ...s.approval, status: "approved" } } : s));
        window.__answers["agentChat:thread"] = { ...thread, messages: [{ ...message, run: { ...message.run, status: "done", result: "I sent the estimate to Dana Reed.", finishedAt: Date.now(), steps } }] };
        window.__answers["agentChat:agents"] = window.__answers["agentChat:agents"].map((a) => ({ ...a, activity: "idle" }));
        window.__notify();
      });
      await panel.getByText("Finished.", { exact: false }).waitFor();
      assert.match(await panel.innerText(), /4 steps done/);
      await capture(page, "progress-done");
      await page.evaluate(() => document.documentElement.classList.add("dark"));
      await capture(page, "progress-dark");
      await page.evaluate(() => document.documentElement.classList.remove("dark"));
      await page.setViewportSize({ width: 390, height: 844 });
      await capture(page, "progress-phone");
      // Opening the thread marks it read; watching the run itself sends nothing.
      assert.deepEqual(await page.evaluate(() => [...new Set(window.__calls.map((c) => c.name))].filter((name) => name !== "agentChat:read")), [], "watching the run sends nothing");
    },
    { viewport: { width: 1440, height: 900 } },
  );
  await check(
    "Sales estimate opens beside the conversation, reprices from an edit and keeps the quote apart until saved",
    async (page) => {
      page.setDefaultTimeout(8000);
      await page.goto(root + "&agent=sales&mode=thread");
      await page.getByText("Weekend hiring", { exact: true }).waitFor();
      await page.evaluate(() => {
        window.__answers["agentChat:thread"] = { ...window.__answers["agentChat:thread"], selling: { opportunityId: "opp1", draftId: "draft1" } };
        window.__notify();
      });
      const panel = page.getByRole("complementary", { name: "Work preview" });
      const quote = panel.getByRole("region", { name: "Quote", exact: true });
      await quote.getByText("Saved, not sent").waitFor();
      assert.match(await quote.innerText(), /Quoted\s*\$240/);
      assert.equal(await panel.getByRole("link", { name: /Open full booking/ }).getAttribute("href"), "/app/agents/sales/book/draft1");
      await capture(page, "estimate-quoted");
      await panel.getByRole("button", { name: "More: Cleaners" }).click();
      await panel.locator('[data-standing="changed"]').waitFor();
      assert.match(await quote.innerText(), /Quoted\s*\$240[\s\S]*With your changes\s*\$300[\s\S]*still shows \$240/);
      const saved = await page.evaluate(() => window.__calls.filter((c) => c.name === "sales:saveDraft").map((c) => [c.args.revision, c.args.body.service.input.crewSize]));
      assert.deepEqual(saved, [[3, 5]], "one autosave with its revision");
      await capture(page, "estimate-changed");
      await quote.getByRole("button", { name: "Save quote at $300" }).click();
      await panel.locator('[data-standing="matches"]').waitFor();
      assert.match(await quote.innerText(), /Quoted\s*\$300/);
      assert.deepEqual(await page.evaluate(() => window.__calls.filter((c) => c.name === "sales:saveQuoteFromDraft").map((c) => c.args)), [{ companyId: "c", draftId: "draft1", revision: 4 }]);
      await quote.getByRole("button", { name: "Ask Sales to send it" }).click();
      await page.waitForFunction(() => document.querySelector("textarea")?.value.includes("Send the saved quote"));
      assert.equal(await page.evaluate(() => window.__calls.filter((c) => c.name === "agentChat:send").length), 0, "asking only fills the composer");
      await page.evaluate(() => document.documentElement.classList.add("dark"));
      await capture(page, "estimate-dark");
      await page.evaluate(() => document.documentElement.classList.remove("dark"));
      await page.setViewportSize({ width: 390, height: 844 });
      await capture(page, "estimate-phone");
    },
    { viewport: { width: 1440, height: 900 } },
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
