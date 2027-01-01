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
  /** What is moving in the conversation now. */
  const moving = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect.target?.closest("[data-reading]")).length);
  /** Once the work has ended, so has everything that showed it. */
  const stops = async (page) => {
    await page.waitForTimeout(700);
    assert.equal(await moving(page), 0, "nothing moves once the work is done");
  };
  /** What Recruiter's front page keeps behind one press: making an application, conversations, controls. */
  const more = (page) => page.getByRole("button", { name: "More for Recruiter" }).click();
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
      // Retention opens a client's record beside its Home, so there it is a press; everywhere else it is a link.
      await (agent === "retention" ? page.getByRole("main").getByRole("button", { name: /: Dana Reed$/ }) : page.locator('main a[href="' + href + '"]')).first().waitFor();
      await capture(page, agent + "-brief");
      await page.locator('main a[href$="?work=records"]').click();
      const panel = page.locator("main");
      await panel.locator('a[href="' + href + '"]').first().waitFor();
      if (agent === "dispatch") assert.match(await panel.innerText(), /1 of 2 accepted · Offer pending/);
      assert.equal(await panel.getByText(evidence[agent], { exact: false }).count(), 0);
      await panel.getByRole("button", { name: "View details" }).first().click();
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
      // In Chat, addressed to this agent, with the words waiting.
      await page.waitForURL("**/app/chat?to=" + agent + "*");
      await page.waitForFunction(() => document.querySelector("textarea")?.value.length > 0);
      assert.equal(await page.locator("[data-recipient], [data-chat-composer]").first().count(), 1);
      assert.equal(await page.evaluate(() => window.__calls.length), 0);
    });
  }
  await check(
    "Recruiter briefing leads to Chat; the draft, the application beside it, and the way back are kept",
    async (page) => {
      page.setDefaultTimeout(8000);
      await page.goto(root);
      await page.getByText("2 people are waiting on you.").waitFor();
      const composer = page.getByLabel("Message Recruiter", { exact: true });
      // The briefing has no message box of its own: it opens the one in Chat.
      assert.equal(await page.locator("main textarea").count(), 0);
      assert.match(await page.getByRole("link", { name: /Maya/ }).getAttribute("href"), /applicants\?open=candidate0/);
      const arrow = page.locator('button[aria-controls][aria-label*="Recruiter"]').first();
      await arrow.focus();
      await page.keyboard.press("Enter");
      assert.equal(new URL(page.url()).pathname, "/app/agents/recruiter");
      await arrow.press("Space");
      await capture(page, "recruiter-brief");
      await more(page);
      await page.getByRole("menuitem", { name: /^Create application/ }).click();
      await page.getByText("Continue selected role").click();
      await page.waitForURL("**/app/chat?to=recruiter*");
      await page.waitForFunction(() => document.querySelector("textarea")?.value.includes("Weekend cleaner"));
      assert.equal(await page.evaluate(() => window.__calls.length), 0);
      await composer.fill("Prepare a weekend application");
      await page.evaluate(() => (window.__failNext = "agentChat:send"));
      await composer.press("Enter");
      await page.getByRole("alert").first().waitFor();
      assert.equal(await composer.inputValue(), "Prepare a weekend application");
      await composer.press("Enter");
      await page.waitForURL("**/app/chat/agent/thread1*");
      await page.getByRole("heading", { level: 1, name: "Weekend hiring" }).waitFor();
      const keys = await page.evaluate(() => window.__calls.filter((c) => c.name === "agentChat:send").map((c) => c.args.clientKey));
      assert.equal(keys.length, 2);
      assert.equal(keys[0], keys[1]);
      await capture(page, "recruiter-chat");
      await page.evaluate(() => {
        window.__answers["agentChat:thread"] = { ...window.__answers["agentChat:thread"], recruiting: { needId: "n1", formId: "f1" } };
        window.__notify();
      });
      const panel = page.getByRole("complementary", { name: "Application" });
      await panel.getByText("Private draft", { exact: true }).waitFor();
      assert.equal(await panel.getByRole("link", { name: "Open full form" }).getAttribute("href"), "/app/agents/recruiter/forms/f1");
      await capture(page, "recruiter-split");
      await page.setViewportSize({ width: 1660, height: 960 });
      await capture(page, "recruiter-wide");
      await panel.getByText("Publish application", { exact: true }).click();
      await page.getByText("Confirm publication", { exact: true }).waitFor();
      await page.evaluate(() => {
        const old = window.__answers["recruiterSetup:workspace"];
        window.__answers["recruiterSetup:workspace"] = { ...old, setup: { ...old.setup, revision: 9 } };
        window.__notify();
      });
      await page.getByText(/draft changed/).waitFor();
      assert.equal(await page.getByText("Confirm publication", { exact: true }).count(), 0);
      await page.setViewportSize({ width: 390, height: 844 });
      await capture(page, "recruiter-mobile-preview");
      await page.getByRole("button", { name: "Close application" }).click();
      await composer.fill("Keep these edits");
      await page.locator("[data-chat-return]").click();
      await page.getByText("2 people are waiting on you.").waitFor();
      await capture(page, "recruiter-phone");
      await page.goBack();
      await page.waitForURL("**/app/chat/agent/thread1*");
      await page.waitForFunction(() => document.querySelector("textarea")?.value === "Keep these edits");
      await page.locator("[data-history-toggle]").click();
      await page.getByRole("dialog").getByRole("link", { name: /Weekend hiring/ }).waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Open menu" }).click();
      await page.getByRole("dialog").getByRole("link", { name: "Chat", exact: true }).waitFor();
      await page.keyboard.press("Escape");
    },
    { viewport: { width: 1366, height: 820 } },
  );
  await check(
    "Opening Chat on its list leaves nothing over the app: the list is beside the conversation, or in a drawer that closes",
    async (page) => {
      page.setDefaultTimeout(8000);
      await page.goto(root);
      // The app's router follows the link in place; here a link is a plain one.
      const follow = async () => {
        await more(page);
        const href = await page.getByRole("menuitem", { name: /^Earlier chats/ }).getAttribute("href");
        await page.keyboard.press("Escape");
        await page.getByRole("menu").waitFor({ state: "detached" });
        assert.match(href, /^\/app\/chat\?view=history/);
        await page.evaluate((to) => history.pushState(null, "", to), href);
      };
      await follow();
      const rail = page.getByRole("complementary").getByRole("navigation", { name: "Conversations" });
      await rail.waitFor();
      // A backdrop that never finished closing would take every press from here on.
      await page.locator("[data-new-chat]").click({ position: { x: 5, y: 5 } });
      assert.equal(await page.locator('[data-slot="sheet-backdrop"]').count(), 0);
      // Hiding the list, or unfolding the sidebar over its room, only does that.
      await page.getByRole("button", { name: "Hide conversations" }).click();
      await rail.waitFor({ state: "detached" });
      assert.equal(await page.getByRole("dialog").count(), 0);
      await page.getByRole("button", { name: "Show conversations" }).click();
      await rail.waitFor();
      await page.getByRole("button", { name: "Expand sidebar" }).click();
      await rail.waitFor({ state: "detached" });
      assert.equal(await page.getByRole("dialog").count(), 0);
      await page.getByRole("button", { name: "Collapse sidebar" }).click();
      await rail.waitFor();
      await page.goBack();
      await page.getByText("2 people are waiting on you.").waitFor();
      // On a phone the same link opens the list over the page, and it goes away when closed.
      await page.setViewportSize({ width: 390, height: 844 });
      await follow();
      await page.getByRole("dialog").getByRole("button", { name: "Close conversations" }).click();
      await page.locator('[data-slot="sheet-backdrop"]').waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Open menu" }).click();
      await page.getByRole("dialog").getByRole("link", { name: "Chat", exact: true }).waitFor();
    },
    { viewport: { width: 1366, height: 820 } },
  );
  await check(
    "An agent's page address for one conversation opens it in Chat, and its work reads step by step there",
    async (page) => {
      page.setDefaultTimeout(8000);
      await page.goto(root + "&agent=sales&mode=thread");
      await page.waitForURL("**/app/chat/agent/thread1*");
      await page.getByRole("heading", { level: 1, name: "Weekend hiring" }).waitFor();
      const step = (id, kind, extra) => ({ id, kind, text: null, tool: null, decision: null, why: null, input: null, output: null, display: [], approval: null, at: Date.now(), words: null, asked: [], ...extra });
      const words = (title, detail = null) => ({ title, detail, inputFacts: [], resultFacts: [] });
      const show = (run) =>
        page.evaluate((run) => {
          const thread = window.__answers["agentChat:thread"];
          const message = { ...thread.messages[0], text: "Prepare an estimate for Dana Reed's deep clean and send it once I approve." };
          window.__answers["agentChat:thread"] = { ...thread, messages: [{ ...message, run: { ...message.run, ...run } }] };
          window.__notify();
        }, run);
      const steps = [
        step("m1", "model", { asked: ["Looking up the customer"] }),
        step("t1", "tool", { tool: "find_customer", decision: "read", words: words("Looked up the customer", "Dana Reed · 3 bedrooms") }),
        step("m2", "model", { asked: ["Working out the price", "Sending the estimate"] }),
        step("t2", "tool", { tool: "price", decision: "executed", words: words("Worked out the price", "Deep clean · $240") }),
      ];
      await show({ status: "running", result: null, finishedAt: null, steps });
      await page.getByText("Sending the estimate").waitFor();
      await page.getByRole("button", { name: "Stop Sales" }).waitFor();
      // A light goes round its face and over its words while it works, and only then.
      assert.ok((await moving(page)) > 0, "work that is running shows it");
      await capture(page, "progress-running");
      const asked = (approval) => [...steps, step("t4", "tool", { tool: "send_estimate", decision: "proposed", approval: { id: "ap1", summary: "Send the $240 estimate to Dana Reed", ...approval }, words: words("Send the estimate", "Waits for your approval") })];
      const card = page.locator("[data-approval]");
      await show({ status: "waiting_approval", steps: asked({ status: "pending", carriedOut: null }) });
      await card.getByText("Wants your approval").waitFor();
      await capture(page, "progress-approval");
      await show({ status: "running", steps: asked({ status: "approved", carriedOut: null }) });
      await card.getByText("Approved. Not carried out yet.").waitFor();
      await show({ status: "done", result: "I sent the estimate to Dana Reed.", finishedAt: Date.now(), steps: asked({ status: "approved", carriedOut: { ok: true, detail: "Sent" } }) });
      await card.getByText("Approved and carried out").waitFor();
      await stops(page);
      await capture(page, "progress-done");
      assert.deepEqual(await page.evaluate(() => [...new Set(window.__calls.map((c) => c.name))].filter((name) => name !== "agentChat:read")), [], "watching the run sends nothing");
    },
    { viewport: { width: 1440, height: 900 } },
  );
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const still = reducedMotion === "reduce";
    await check(
      still ? "With reduced motion a reply shows its words as they come, and nothing moves" : "A reply is written out as its words come, stays in view, lets the person read back, and stops moving when it is done",
      async (page) => {
        page.setDefaultTimeout(8000);
        await page.goto(root + "&agent=sales&mode=thread");
        await page.getByRole("heading", { level: 1, name: "Weekend hiring" }).waitFor();
        const said = (id, text) => ({ messageId: id, role: "user", status: "complete", answeredBy: null, text, parts: [], contextRefs: [], attachments: [], createdAt: Date.now() });
        const reply = (id, status, parts) => ({ ...said(id, null), role: "assistant", status, parts });
        const step = (stepId, tool, status, summary = null) => ({ stepId, tool, agent: null, status, summary, preview: null, link: null, record: null, result: null, mine: true });
        const earlier = [said("u1", "Who is off this week?"), reply("a1", "complete", [{ kind: "text", text: "Nobody is off this week." }]), said("u2", "Get Friday covered, and tell me who you asked.")];
        const show = (status, parts, steps = {}) =>
          page.evaluate((thread) => {
            window.__answers["chat:thread"] = thread;
            window.__notify();
          }, { conversation: { conversationId: "general1", title: "Friday cover", state: "working", pinned: false, shelf: "active", updatedAt: 1, createdAt: 1 }, modelKey: null, run: { status, stopping: false, error: null, canRetry: false }, messages: [...earlier, ...(parts ? [reply("a2", status === "completed" ? "complete" : "streaming", parts)] : [])], steps, artifacts: {}, agreements: {} });
        await show("completed", null);
        await page.evaluate(() => history.pushState(null, "", "/app/chat/general1"));
        await page.getByText("Nobody is off this week.").waitFor();
        // What was there when it opened is simply there.
        assert.equal(await page.locator("[data-reading] .chat-enter").count(), 0);

        await show("queued", []);
        await page.getByText("Working on a reply…").waitFor();
        await capture(page, "chat-asked" + (still ? "-still" : ""));
        assert.equal((await moving(page)) > 0, !still, "asked");
        const steps = { s1: step("s1", "find_records", "done", "Found 2 visits on Friday morning."), s2: step("s2", "company_profile", "running") };
        const work = [{ kind: "step", stepId: "s1" }, { kind: "step", stepId: "s2" }];
        await show("running", work, steps);
        await page.getByText("Found 2 visits on Friday morning.").waitFor();
        await capture(page, "chat-working" + (still ? "-still" : ""));
        steps.s2 = { ...steps.s2, status: "done" };

        // One save's worth of words, watched frame by frame.
        const first = "**Maria Lopez** can take Friday morning. She is free from eight until noon, lives ten minutes away, and cleaned the same house twice last month without a single note.";
        await page.evaluate(() => {
          const seen = (window.__seen = []);
          const look = () => {
            const words = document.querySelector("[data-reading] ol > li:last-child .an-markdown")?.textContent ?? "";
            if (words && words !== seen.at(-1)) seen.push(words);
            window.__look = requestAnimationFrame(look);
          };
          look();
        });
        await show("running", [...work, { kind: "text", text: first }], steps);
        await page.getByText("without a single note.").waitFor();
        const seen = await page.evaluate(() => (cancelAnimationFrame(window.__look), window.__seen));
        const whole = first.replaceAll("*", "");
        assert.equal(seen.at(-1), whole);
        if (still) assert.deepEqual(seen, [whole]);
        else assert.ok(seen.length >= 6, `written out over ${seen.length} frames`);
        assert.ok(seen.every((words) => whole.startsWith(words)), "never a mark, never a word out of place");

        // Longer than the page: its end stays in view.
        const line = (n) => `\n\nLine ${n}. Jo Park is the second choice, and can start at nine if Maria says no before Thursday evening.`;
        const long = (n) => first + Array.from({ length: n }, (_, i) => line(i + 1)).join("");
        const rest = () => page.locator("[data-reading]").evaluate((box) => Math.round(box.scrollHeight - box.clientHeight - box.scrollTop));
        for (let n = 4; n <= 24; n += 4) {
          await show("running", [...work, { kind: "text", text: long(n) }], steps);
          await page.waitForTimeout(150);
        }
        await page.getByText("Line 24.").waitFor();
        await page.waitForFunction(() => { const box = document.querySelector("[data-reading]"); return box.scrollHeight - box.clientHeight - box.scrollTop < 2; });
        // Words can come again before the browser has said where the page now is. That is not the person leaving the end.
        await page.evaluate(async (longer) => {
          const thread = window.__answers["chat:thread"];
          for (const text of longer) {
            const messages = thread.messages.map((message) => ({ ...message, parts: message.parts.map((part) => (part.kind === "text" && message.messageId === "a2" ? { ...part, text } : part)) }));
            window.__answers["chat:thread"] = { ...thread, messages };
            window.__notify();
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
        }, Array.from({ length: 30 }, (_, i) => long(24 + (i + 1) * 6)));
        await page.getByText("Line 204.").waitFor();
        await page.waitForFunction(() => { const box = document.querySelector("[data-reading]"); return box.scrollHeight - box.clientHeight - box.scrollTop < 2; });
        assert.equal(await page.getByRole("button", { name: "Latest" }).count(), 0);
        // Reading back while it writes: the page stays where the person put it.
        await page.locator("[data-reading]").hover();
        await page.mouse.wheel(0, -500);
        await page.getByRole("button", { name: "Latest" }).waitFor();
        await page.waitForTimeout(300);
        const place = await page.locator("[data-reading]").evaluate((box) => box.scrollTop);
        await show("running", [...work, { kind: "text", text: long(210) }], steps);
        await page.getByText("Line 210.").waitFor({ state: "attached" });
        assert.equal(await page.locator("[data-reading]").evaluate((box) => box.scrollTop), place);
        // Back at the end by hand after a long stretch arrived, then up again: still the person's place, not the end's.
        const latest = page.getByRole("button", { name: "Latest" });
        await show("running", [...work, { kind: "text", text: long(260) }], steps);
        await page.getByText("Line 260.").waitFor({ state: "attached" });
        await page.locator("[data-reading]").hover();
        await page.mouse.wheel(0, 20000);
        await latest.waitFor({ state: "detached" });
        await page.waitForTimeout(300);
        await page.mouse.wheel(0, -400);
        await latest.waitFor();
        await page.waitForTimeout(300);
        const again = await page.locator("[data-reading]").evaluate((box) => box.scrollTop);
        await show("running", [...work, { kind: "text", text: long(264) }], steps);
        await page.getByText("Line 264.").waitFor({ state: "attached" });
        assert.equal(await page.locator("[data-reading]").evaluate((box) => box.scrollTop), again);
        await latest.click();
        await page.getByRole("button", { name: "Latest" }).waitFor({ state: "detached" });
        assert.ok((await rest()) < 2);

        await show("completed", [...work, { kind: "text", text: long(264) }], steps);
        await page.getByRole("button", { name: "Copy" }).last().waitFor();
        await stops(page);
        await capture(page, "chat-done" + (still ? "-still" : ""));
      },
      { viewport: { width: 1440, height: 900 }, reducedMotion },
    );
  }
  await check(
    "Sales estimate opens beside the conversation, reprices from an edit and keeps the quote apart until saved",
    async (page) => {
      page.setDefaultTimeout(8000);
      await page.goto(root + "&agent=sales&mode=thread");
      await page.getByRole("heading", { level: 1, name: "Weekend hiring" }).waitFor();
      await page.evaluate(() => {
        window.__answers["agentChat:thread"] = { ...window.__answers["agentChat:thread"], selling: { opportunityId: "opp1", draftId: "draft1" } };
        window.__notify();
      });
      const panel = page.getByRole("complementary", { name: "Estimate" });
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
