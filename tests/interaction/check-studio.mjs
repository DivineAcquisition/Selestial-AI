import assert from "node:assert/strict";
import path from "node:path";

/** The Workflows page and editor (./studio.tsx): what a person does, start to finish, on a computer and on a phone. */
export async function checkStudio({ check, base, shots }) {
  const root = `${base}?screen=workflows`;
  const shot = async (page, name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${name} scrolls sideways`);
    if (shots) await page.screenshot({ path: path.join(shots, `studio-${name}.png`) });
  };
  const calls = (page, name) => page.evaluate((only) => (window.__calls ?? []).filter((call) => call.name === only), name);
  const node = (page, id) => page.locator(`.react-flow__node[data-id="${id}"]`);
  const saved = (page) => page.getByTestId("workflow-editor").getByText(/^Saved/).waitFor();
  const wide = { viewport: { width: 1440, height: 900 } };
  const phone = { viewport: { width: 390, height: 844 } };

  await check("studio: the page lists every workflow, keeps its search in the address, and comes back to the same list from the editor", async (page) => {
    await page.goto(root);
    await page.getByRole("heading", { name: "Workflows", exact: true }).waitFor();
    await shot(page, "hub");
    await page.getByLabel("Search workflows").fill("applicants");
    const table = page.getByRole("table", { name: "Workflows" });
    assert.equal(await table.getByRole("row").count(), 2 + (await table.getByRole("link", { name: "Application reminders" }).count()));
    await table.getByRole("link", { name: "Remind unfinished applicants" }).click();
    await node(page, "remind").waitFor();
    await page.getByRole("link", { name: "Back to Workflows" }).click();
    assert.equal(await page.getByLabel("Search workflows").inputValue(), "applicants");
    assert.match(page.url(), /q=applicants/);
  }, wide);

  await check("studio: a message step is edited beside the canvas, saved once, undone, and moving a step sends no edit", async (page) => {
    await page.goto(`${root}&open=wf1`);
    await node(page, "remind").click();
    await page.getByRole("tab", { name: "Message" }).waitFor();
    await shot(page, "editor");
    await page.getByLabel("Name on the canvas").fill("Friendly nudge");
    await node(page, "remind").getByText("Friendly nudge").waitFor();
    await saved(page);
    assert.equal((await calls(page, "workflowStudio:edit")).length, 1);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('.react-flow__node[data-id="remind"]')?.textContent?.includes("Friendly nudge"));
    await saved(page);
    const before = (await calls(page, "workflowStudio:edit")).length;
    const box = await node(page, "remind").boundingBox();
    await page.mouse.move(box.x + 120, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 220, box.y + 60, { steps: 6 });
    await page.mouse.up();
    await page.waitForFunction(() => window.__calls.some((call) => call.name === "workflowStudio:saveLayout"));
    assert.equal((await calls(page, "workflowStudio:edit")).length, before);
  }, wide);

  await check("studio: asking Selestial changes the draft on the canvas, shows what changed, and Undo takes it back", async (page) => {
    await page.goto(`${root}&open=wf1`);
    await node(page, "wait").waitFor();
    const ask = page.getByLabel("Ask Selestial to change this workflow");
    await ask.fill("Wait two days before the reminder");
    await ask.press("Enter");
    await page.getByTestId("outside-change").getByRole("button", { name: "See what changed" }).click();
    await shot(page, "ai-diff");
    await page.getByTestId("outside-change").getByRole("button", { name: "Undo" }).click();
    await saved(page);
    const sent = (await calls(page, "workflowStudio:edit")).at(-1);
    assert.equal(sent.args.edits[0].definition.steps.find((step) => step.id === "wait").wait.amount, 24);
  }, wide);

  await check("studio: from scratch: choose what starts it, add a step, see the test fail, fix it, see it pass, and publish it", async (page) => {
    await page.goto(root);
    await page.getByRole("button", { name: "New workflow" }).click();
    await page.getByRole("menuitem", { name: "Start from scratch" }).click();
    await page.getByTestId("workflow-editor").waitFor();
    await page.getByRole("combobox", { name: "Starts when" }).or(page.getByLabel("Starts when", { exact: true })).first().click();
    await page.getByRole("option", { name: /application link/i }).first().click();
    const add = page.getByRole("complementary", { name: "Add a step" }).or(page.getByTestId("step-palette")).first();
    await add.getByRole("button", { name: /^Wait\b.*Minutes/ }).click();
    await page.locator(".react-flow__node").nth(1).waitFor();
    await saved(page);
    const added = (await calls(page, "workflowStudio:edit")).flatMap((call) => call.args.edits).find((edit) => edit.op === "add_step");
    assert.equal(added.after, null);
    await page.getByRole("button", { name: "Test run" }).click();
    await page.getByTestId("test-panel").getByText("It can't be tested yet").waitFor();
    assert.equal(await page.getByText(/There is no step/).count(), 0);
    await shot(page, "test-failed");
    await add.getByRole("button", { name: /^Email a reminder to finish applying/ }).click();
    await add.getByRole("button", { name: /^End\b/ }).click();
    await saved(page);
    await page.getByRole("button", { name: "Test run" }).click();
    await page.getByTestId("test-panel").getByRole("heading", { name: "Passed" }).waitFor();
    await page.getByRole("button", { name: "Review and publish" }).click();
    await page.getByTestId("review-sheet").getByRole("button", { name: /^Publish/ }).click();
    await page.getByText("Version 1 is live.").waitFor();
  }, wide);

  await check("studio: describing it builds a draft and opens it with the conversation beside it", async (page) => {
    await page.goto(`${root}&company=new`);
    await page.getByRole("button", { name: "Remind unfinished applicants" }).first().click();
    await page.getByRole("button", { name: "Build it" }).click();
    await page.getByTestId("workflow-editor").waitFor();
    await page.getByText("I built it as a draft").waitFor();
    assert.equal((await calls(page, "chat:send"))[0].args.origin.kind, "workflow");
    await shot(page, "ai-built");
  }, wide);

  await check("studio: a teammate's newer version is never overwritten: both are shown and the person picks", async (page) => {
    await page.goto(`${root}&open=wf1`);
    await node(page, "remind").click();
    await page.evaluate(() => {
      window.__studio.quiet("wf1", [{ op: "edit_step", stepId: "wait", wait: { amount: 36, unit: "hours" } }]);
    });
    await page.getByLabel("Name on the canvas").fill("My name for it");
    await page.getByRole("button", { name: "Compare and choose" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Keep both" }).waitFor();
    await shot(page, "conflict");
    assert.equal(await page.evaluate(() => window.__studio.rows[0].draft.steps.find((step) => step.id === "remind").title ?? null), null);
    await page.getByRole("dialog").getByRole("button", { name: "Keep both" }).click();
    await saved(page);
    const kept = await page.evaluate(() => window.__studio.rows[0].draft.steps.filter((step) => ["wait", "remind"].includes(step.id)).map((step) => step.title ?? step.wait.amount));
    assert.deepEqual(kept, [36, "My name for it"]);
  }, wide);

  for (const [name, viewport] of [["tablet", { width: 768, height: 1024 }], ["laptop", { width: 1280, height: 800 }]])
    await check(`studio: the page and the editor fit a ${name}`, async (page) => {
      await page.goto(root);
      await page.getByRole("table", { name: "Workflows" }).waitFor();
      await shot(page, `${name}-hub`);
      await page.goto(`${root}&open=wf1`);
      await page.getByText("Wait 24 hours").first().waitFor();
      await shot(page, `${name}-editor`);
    }, { viewport });

  await check("studio: templates say what is ready and what is coming, and using one makes a draft", async (page) => {
    await page.goto(`${root}&view=templates`);
    await page.getByRole("button", { name: /^Use/ }).first().waitFor();
    await shot(page, "templates");
    await page.getByRole("button", { name: /^Use/ }).first().click();
    await page.getByTestId("workflow-editor").waitFor();
    assert.equal((await calls(page, "workflowStudio:publish")).length, 0);
  }, wide);

  await check("studio: a test plays one record through the canvas, and publishing says who it reaches first", async (page) => {
    await page.goto(`${root}&open=wf2`);
    await node(page, "first").waitFor();
    await page.getByRole("button", { name: "Test run" }).click();
    await page.getByTestId("test-panel").getByRole("heading", { name: "Passed" }).waitFor();
    await shot(page, "test-passed");
    await page.getByRole("button", { name: "Review and publish" }).click();
    const sheet = page.getByTestId("review-sheet");
    await sheet.getByText("Every step is complete").waitFor();
    await shot(page, "review");
    await sheet.getByRole("button", { name: "Publish this version" }).click();
    await page.getByText("Version 2 is live.").waitFor();
    assert.equal((await calls(page, "workflowStudio:publish")).length, 1);
  }, wide);

  await check("studio: the quote demo tries just under, at and just over the limit, and shows what each version did", async (page) => {
    await page.goto(`${root}&open=wf2`);
    await node(page, "first").waitFor();
    await page.getByRole("button", { name: "Test run" }).click();
    const panel = page.getByTestId("test-panel");
    await panel.getByRole("heading", { name: "Passed" }).waitFor();
    for (const amount of ["$1,999.99, just under your limit", "$2,000, exactly your limit", "$2,000.01, just over your limit"]) await panel.getByText(`The amount is ${amount}`).first().waitFor({ state: "attached" });
    await panel.getByText("The amount is $2,000.01, just over your limit").first().click();
    await shot(page, "quote-limit");
    await page.getByRole("button", { name: "Results and versions" }).click();
    const sheet = page.getByRole("dialog", { name: "Results and versions" });
    await sheet.getByText("Only real records are counted, never tests.", { exact: false }).waitFor();
    assert.match(await sheet.textContent(), /confirmed delivered/);
    assert.doesNotMatch(await sheet.textContent(), /\$|revenue|saved you/i, "no money is claimed");
    await shot(page, "results");
  }, wide);

  await check("studio: the call-out demo starts from its template, is tested on every way it can go, and is published", async (page) => {
    await page.goto(`${root}&view=templates`);
    await page.getByRole("button", { name: "Use the template “Find replacement coverage”" }).click();
    await node(page, "find").waitFor();
    await shot(page, "callout");
    await page.getByRole("button", { name: "Test run" }).click();
    await page.getByTestId("test-panel").getByRole("heading", { name: "Passed" }).waitFor();
    await page.getByRole("button", { name: "Review and publish" }).click();
    const sheet = page.getByTestId("review-sheet");
    await sheet.getByText("Every step is complete").waitFor();
    await shot(page, "callout-review");
    await sheet.getByRole("button", { name: /^Publish/ }).click();
    await page.getByText(/is live\./).first().waitFor();
    assert.equal((await calls(page, "workflowStudio:publish")).length, 1);
  }, wide);

  await check("studio: run history opens one record's real path and why it was skipped", async (page) => {
    await page.goto(`${root}&view=runs`);
    await page.getByText("Skipped at 10:02 am because the application was submitted at 9:57 am.").first().click();
    await page.getByTestId("run-detail").getByRole("heading", { name: "What happened" }).waitFor();
    await shot(page, "run-history");
  }, wide);

  await check("studio: a step that asks an agent says whether it waits: an older one goes on, and choosing to wait is one edit", async (page) => {
    await page.goto(`${root}&open=wf4`);
    await node(page, "offer").click();
    const choice = page.getByRole("combobox", { name: "Before the next step" });
    await choice.waitFor();
    assert.match(await choice.innerText(), /Go on straight away/);
    assert.equal((await calls(page, "workflowStudio:edit")).length, 0);
    await choice.click();
    await page.getByRole("option", { name: "Wait until the agent has finished" }).click();
    await saved(page);
    assert.match(await choice.innerText(), /Wait until the agent has finished/);
    await node(page, "offer").getByText("Waits until the agent has finished").waitFor();
    assert.deepEqual((await calls(page, "workflowStudio:edit")).map((call) => call.args.edits.map((edit) => edit.inputs)), [[{ then: "wait" }]]);
    await shot(page, "ask-agent");
  }, wide);

  await check("studio: a run waiting for an agent says for what, until when, and links to what the agents asked each other", async (page) => {
    await page.goto(`${root}&view=runs`);
    await page.getByRole("button", { name: /Dana Example/ }).click();
    const detail = page.getByTestId("run-detail");
    await detail.getByText("Marketing is waiting for an answer to go on.").waitFor();
    await detail.getByText(/waits for the agent until .* at the latest/).waitFor();
    assert.equal(await detail.getByRole("link", { name: "See what the agents asked each other" }).getAttribute("href"), "/app/agents/conversations?open=conversation1");
    await shot(page, "run-waiting-agent");
  }, wide);

  await check("studio: on a phone the list does everything the canvas does", async (page) => {
    await page.goto(`${root}&open=wf1`);
    await page.getByTestId("studio-outline").waitFor();
    await shot(page, "phone-outline");
    await page.getByRole("button", { name: /Email a reminder|application/i }).filter({ has: page.locator("[data-step]") }).first().or(page.locator('[data-step="remind"]')).first().click();
    await page.getByRole("dialog").getByRole("tab", { name: "Message" }).waitFor();
    await shot(page, "phone-step");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-step") === "remind");
    // Adding and reordering, with buttons only.
    await page.getByRole("button", { name: /^Add a step after .*Wait 24 hours/ }).or(page.getByRole("button", { name: /More for .*Wait 24 hours/ })).first().click();
    await shot(page, "phone-add");
    await page.goto(root);
    await page.getByRole("table", { name: "Workflows" }).waitFor();
    await shot(page, "phone-hub");
  }, phone);

  for (const width of [390, 360, 320])
    await check(`studio: every button in the editor's toolbar is on the screen on a ${width}px phone`, async (page) => {
      await page.goto(`${root}&open=wf1`);
      const names = ["Undo", "Redo", "Results and versions", "More for this workflow", "Test run", "Review and publish"];
      const boxes = [];
      for (const name of names) boxes.push({ name, box: await page.getByRole("button", { name, exact: true }).boundingBox() });
      for (const { name, box } of boxes) assert.ok(box && box.x >= 0 && box.x + box.width <= width, `${name} is off the screen: ${JSON.stringify(box)}`);
      boxes.sort((a, b) => a.box.x - b.box.x);
      for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i].box.x >= boxes[i - 1].box.x + boxes[i - 1].box.width, `${boxes[i].name} overlaps ${boxes[i - 1].name}`);
    }, { viewport: { width, height: 800 } });
}
