import assert from "node:assert/strict";
import path from "node:path";

/** Email answered by AI (./support-email.tsx): what staff can see and do about it, and what the customer sees. */
export async function checkSupportEmail({ check, base, shots }) {
  const desk = { viewport: { width: 1280, height: 1000 } };
  const phone = { viewport: { width: 360, height: 760 } };
  const go = async (page, view) => {
    page.setDefaultTimeout(8000);
    await page.goto(`${base}?screen=support-email&view=${view}`);
  };
  const calls = (page, name) => page.evaluate((wanted) => window.__calls.filter((row) => !wanted || row.name === wanted), name);
  const fits = async (page, name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${name} scrolls sideways`);
    if (shots) await page.screenshot({ path: path.join(shots, `email-${name}.png`), fullPage: true });
  };

  for (const [size, options] of Object.entries({ desk, phone })) {
    await check(`support email: the queue filters what AI is handling and what needs staff, at ${size} width`, async (page) => {
      await go(page, "queue");
      for (const name of ["AI handling", "Waiting on customer", "Needs staff", "Overdue", "Delivery failed"]) await page.getByRole("button", { name, exact: false }).first().waitFor();
      await page.getByRole("button", { name: "AI handling" }).click();
      await page.getByText("AI: waiting on the customer").waitFor();
      await fits(page, `queue-${size}`);
      await page.getByRole("button", { name: "Needs staff" }).click();
      await page.getByText("passed to staff").waitFor();
      assert.deepEqual(await calls(page), []);
    }, options);

    await check(`support email: a handed-over request shows what was checked, sent and tried, at ${size} width`, async (page) => {
      await go(page, "handed");
      const panel = page.locator("section, div").filter({ has: page.getByRole("heading", { name: "Email answered by AI" }) }).last();
      await page.getByText("They tried the step and it didn't help", { exact: true }).first().waitFor();
      const turns = page.getByRole("list", { name: "What the AI did, newest first" }).locator(":scope > li");
      assert.equal(await turns.count(), 3);
      assert.match(await turns.first().innerText(), /Passed to a person/);
      assert.match(await turns.first().innerText(), /Already given or tried: Open Texting and check the registration notice\./);
      await turns.last().getByText(/What it checked/).click();
      await turns.last().getByText(/Confirmed /).waitFor();
      await turns.last().getByText("What the customer was sent").click();
      await turns.last().getByText(/Hi Maya,/).waitFor();
      await page.getByRole("button", { name: "Resume automation" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Take over" }).count(), 0);
      // The reply box starts empty: nothing the AI wrote, and no note, is ever put in it.
      assert.equal(await page.getByLabel("Reply to the company").inputValue(), "");
      assert.ok(panel);
      await fits(page, `handed-${size}`);
      assert.deepEqual(await calls(page), []);
    }, options);

    await check(`support email: the customer sees the answer, a person and how to stop check-ins, at ${size} width`, async (page) => {
      await go(page, "member");
      await page.getByText("Selestial AI Support is answering this one.").waitFor();
      await page.getByText("AI reply, can be wrong").waitFor();
      await page.getByRole("button", { name: "This solved it" }).waitFor();
      await fits(page, `member-${size}`);
      const stop = page.getByRole("button", { name: "Stop check-ins" });
      await stop.focus();
      assert.notEqual(await stop.evaluate((node) => getComputedStyle(node).boxShadow), "none", "focus is visible");
      await page.keyboard.press("Enter");
      const asked = (name) => page.waitForFunction((wanted) => window.__calls.some((row) => row.name === wanted), name);
      await asked("supportEmailAgent:setCheckIns");
      assert.equal((await calls(page, "supportEmailAgent:setCheckIns"))[0].args.on, false);
      await page.getByRole("button", { name: "Ask for a person" }).click();
      await asked("supportEmailAgent:askForPerson");
      // Opening it only marks the reply as read: no model, no email, nothing else.
      assert.deepEqual([...new Set((await calls(page)).map((row) => row.name))].sort(), ["supportEmailAgent:askForPerson", "supportEmailAgent:setCheckIns", "supportRequests:markSeen"]);
    }, options);
  }

  await check("support email: a draft is staff's to change and send as their own reply, once", async (page) => {
    await go(page, "draft");
    await page.getByRole("heading", { name: "AI drafts for staff" }).waitFor();
    await page.getByText("Draft ready, not sent").waitFor();
    assert.equal(await page.getByText("Reply on its way").count(), 0, "a draft is never shown as going out");
    const box = page.getByLabel(/^Draft reply, written by AI/);
    assert.match(await box.inputValue(), /was declined/);
    assert.doesNotMatch(await box.inputValue(), /Selestial AI Support/);
    assert.equal(await page.getByRole("button", { name: "Take over" }).count(), 0);
    await fits(page, "draft-desk");
    await box.fill("Hi Maya, I'm looking into why.");
    await page.evaluate(() => (window.__holdNext = "supportEmailAgent:useDraft"));
    await page.getByRole("button", { name: "Send as my reply" }).dblclick();
    await page.waitForTimeout(200);
    const sent = await calls(page, "supportEmailAgent:useDraft");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].args.body, "Hi Maya, I'm looking into why.");
  }, desk);

  await check("support email: metrics say what each rate is out of", async (page) => {
    await go(page, "metrics");
    await page.getByRole("heading", { name: "Email answered by AI" }).waitFor();
    await page.getByText(/of 1\. Silence isn't counted/).waitFor();
    await fits(page, "metrics-desk");
  }, desk);
}
