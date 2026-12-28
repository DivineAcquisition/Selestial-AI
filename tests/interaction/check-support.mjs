import assert from "node:assert/strict";
import path from "node:path";

/**
 * Help beside the work (./support-help.tsx): what each page suggests, that nothing is asked, sent or changed until a
 * press, one question however fast the presses, a safe retry, and a late answer that never takes over Help.
 */
export async function checkSupport({ check, base, shots }) {
  const desk = { viewport: { width: 1280, height: 900 } };
  const phone = { viewport: { width: 360, height: 760 } };
  const ASK = "supportAssistant:ask";
  const go = async (page, place, name, extra = "") => {
    page.setDefaultTimeout(8000);
    await page.goto(`${base}?screen=support&place=${place}&case=${name}${extra}`);
    await page.getByLabel("Unsaved note").waitFor();
  };
  const strip = (page) => page.locator("[data-help-suggestion]");
  const askButton = (page) => strip(page).getByRole("button", { name: "Ask AI about this" });
  const panel = (page) => page.locator("#help-support");
  const calls = (page, name) => page.evaluate((wanted) => window.__calls.filter((row) => !wanted || row.name === wanted), name);
  const setCase = (page, name) => page.evaluate((to) => window.__setCase(to), name);
  /** What asking returns: a new conversation each time, as the server answers a question it hasn't seen. */
  const answers = (page) =>
    page.evaluate((ask) => {
      let made = 0;
      window.__afterCall = { [ask]: () => ({ ok: true, requestId: `conversation-${(made += 1)}` }) };
    }, ASK);
  const fits = async (page, name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${name} scrolls sideways`);
    if (shots) await page.screenshot({ path: path.join(shots, `support-${name}.png`) });
  };

  const SURFACES = [
    ["texting", "rejected", "Registration wasn't approved."],
    ["integrations", "expired", "An inbox needs reconnecting."],
    ["migration", "import", "The last import run stopped before it finished."],
    ["billing", "billing", "A payment failed."],
    ["first-work", "paused", "Some of your agents are paused."],
  ];
  for (const [size, viewport] of Object.entries({ desk, phone })) {
    await check(`support: each page says its own problem at ${size} width, opens nothing and calls nothing`, async (page) => {
      for (const [place, name, title] of SURFACES) {
        await go(page, place, name);
        await strip(page).getByRole("heading", { name: title }).waitFor();
        assert.equal(await strip(page).count(), 1, `${place}: one suggestion`);
        assert.equal(await panel(page).count(), 0, `${place}: Help stayed closed`);
        assert.equal(await page.getByRole("dialog").count(), 0, `${place}: no dialog`);
        assert.deepEqual(await calls(page), [], `${place}: calls on load`);
        const box = await strip(page).boundingBox();
        assert.ok(box.height <= (size === "desk" ? 120 : 220), `${place}: ${Math.round(box.height)}px tall`);
        for (const button of await strip(page).getByRole("button").all()) {
          const at = await button.boundingBox();
          assert.ok(at.x >= 0 && at.x + at.width <= viewport.viewport.width, `${place}: a button is off the screen`);
        }
        await fits(page, `${place}-${size}`);
      }
    }, viewport);
  }

  await check("support: a registration in review and a healthy account suggest nothing, and a cleared record takes its suggestion away", async (page) => {
    for (const name of ["pending", "healthy"]) {
      await go(page, "texting", name);
      assert.equal(await strip(page).count(), 0, name);
    }
    await go(page, "texting", "rejected");
    assert.match(await strip(page).innerText(), /No reason was recorded\./);
    await setCase(page, "pending");
    await strip(page).waitFor({ state: "detached" });
    assert.deepEqual(await calls(page), []);
  });

  await check("support: a rapid double press asks once, in fixed words, and pressing again opens the same conversation", async (page) => {
    await go(page, "texting", "rejected");
    await answers(page);
    await page.getByLabel("Unsaved note").fill("Half-typed");
    await askButton(page).evaluate((button) => {
      button.focus();
      button.click();
      button.click();
    });
    await panel(page).getByText("Question in conversation-1").waitFor();
    const sent = await calls(page, ASK);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].args.text, 'Account health shows this about our business texting registration: "Registration wasn\'t approved." What is the current status, and what should we do next?');
    assert.equal(sent[0].args.page, "/app/texting");
    assert.match(sent[0].args.clientKey, /^[A-Za-z0-9_-]{8,64}$/);
    assert.equal(await page.getByLabel("Unsaved note").inputValue(), "Half-typed");
    await fits(page, "answer-desk");
    await panel(page).getByRole("button", { name: "Close Help & Support" }).click();
    await page.waitForFunction(() => document.activeElement?.textContent === "See the answer");
    await page.keyboard.press("Enter");
    await panel(page).getByText("Question in conversation-1").waitFor();
    assert.equal((await calls(page, ASK)).length, 1);
  });

  await check("support: after a dropped connection the error stays in the suggestion and trying again is the same question", async (page) => {
    await go(page, "texting", "rejected");
    await answers(page);
    await page.evaluate((ask) => (window.__failNext = ask), ASK);
    await askButton(page).click();
    await strip(page).getByRole("alert").filter({ hasText: "it's only asked once" }).waitFor();
    assert.equal(await panel(page).count(), 0);
    await askButton(page).click();
    await panel(page).getByText("Question in conversation-1").waitFor();
    const [first, second] = await calls(page, ASK);
    assert.equal(first.args.clientKey, second.args.clientKey);
  });

  await check("support: a refusal is said beside the button, and reporting and the status still work", async (page) => {
    await go(page, "texting", "rejected");
    await page.evaluate((ask) => (window.__afterCall = { [ask]: () => ({ ok: false, state: "limited", words: "You've asked the assistant a lot this hour." }) }), ASK);
    await askButton(page).click();
    await strip(page).getByRole("alert").filter({ hasText: "a lot this hour" }).waitFor();
    await strip(page).getByRole("button", { name: "Report a problem" }).click();
    await panel(page).getByRole("heading", { name: "Report a problem" }).waitFor();
    await panel(page).getByRole("combobox").filter({ hasText: "Phone and texting" }).waitFor();
    // Opening the form sends nothing.
    assert.equal((await calls(page, "supportRequests:create")).length, 0);
    await panel(page).getByRole("button", { name: "Close Help & Support" }).click();
    await strip(page).getByRole("button", { name: "Review status" }).click();
    await panel(page).getByRole("heading", { name: "Phone and texting" }).waitFor();
  });

  await check("support: with AI unavailable the suggestion keeps its status, review and report", async (page) => {
    await go(page, "texting", "rejected", "&ai=off");
    await strip(page).getByRole("button", { name: "Review status" }).waitFor();
    await strip(page).getByRole("button", { name: "Report a problem" }).waitFor();
    assert.equal(await askButton(page).count(), 0);
    await fits(page, "ai-off-desk");
  });

  const late = async (page, meanwhile) => {
    await answers(page);
    await page.evaluate((ask) => (window.__holdNext = ask), ASK);
    await askButton(page).click();
    await strip(page).getByRole("button", { name: "Asking…" }).waitFor();
    await meanwhile();
    await page.evaluate(() => window.__release());
    await page.waitForTimeout(300);
  };
  await check("support: an answer that arrives late doesn't take over what the person opened in Help since", async (page) => {
    await go(page, "texting", "rejected");
    await late(page, async () => {
      await page.getByRole("button", { name: "Sign-in code trouble" }).click();
      await panel(page).getByRole("heading", { name: "Report a problem" }).waitFor();
    });
    await panel(page).getByRole("heading", { name: "Report a problem" }).waitFor();
    await panel(page).getByRole("combobox").filter({ hasText: "Signing in and team access" }).waitFor();
    assert.equal(await panel(page).getByText(/Question in/).count(), 0);
    await strip(page).getByRole("button", { name: "See the answer" }).click();
    await panel(page).getByText("Question in conversation-1").waitFor();
  });

  await check("support: an answer that arrives after Help was opened and closed, the company switched, the role changed or the problem cleared opens nothing", async (page) => {
    await go(page, "texting", "rejected");
    await late(page, async () => {
      await strip(page).getByRole("button", { name: "Review status" }).click();
      await panel(page).getByRole("button", { name: "Close Help & Support" }).click();
    });
    assert.equal(await panel(page).count(), 0, "after closing Help");
    for (const button of ["Switch company", "Become Office"]) {
      await go(page, "texting", "rejected");
      await late(page, () => page.getByRole("button", { name: button }).click());
      assert.equal(await panel(page).count(), 0, button);
      // The other company starts afresh; Office is shown no diagnostics.
      if (button === "Switch company") await askButton(page).waitFor();
      else assert.equal(await strip(page).count(), 0);
    }
    await go(page, "texting", "rejected");
    await late(page, () => setCase(page, "healthy"));
    assert.equal(await panel(page).count(), 0, "after the record cleared");
  });

  await check("support: dismissing by keyboard keeps the place on the page, lasts while the problem does, and a new one shows", async (page) => {
    await go(page, "texting", "rejected");
    const dismiss = strip(page).getByRole("button", { name: /^Dismiss/ });
    await dismiss.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    if (shots) await page.screenshot({ path: path.join(shots, "support-focus.png") });
    assert.notEqual(await dismiss.evaluate((node) => getComputedStyle(node).outlineStyle), "none", "focus is visible");
    await page.keyboard.press("Enter");
    await strip(page).waitFor({ state: "detached" });
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), "BODY");
    await setCase(page, "rejected");
    await page.waitForTimeout(100);
    assert.equal(await strip(page).count(), 0, "stays dismissed");
    await setCase(page, "healthy");
    await setCase(page, "rejected");
    await strip(page).waitFor();
    assert.deepEqual(await calls(page), []);
  });

  await check("support: Office, a limited member and a support session see no diagnostics; the usual ways to help stay", async (page) => {
    for (const extra of ["&role=office", "&role=manager&limited=1", "&support=1"]) {
      await go(page, "texting", "rejected", extra);
      assert.equal(await strip(page).count(), 0, extra);
      const kind = extra === "&support=1" ? "link" : "button";
      await page.getByRole(kind, { name: "Get answers" }).waitFor();
      await page.getByRole(kind, { name: "Report a problem" }).waitFor();
    }
    await go(page, "billing", "billing", "&role=manager");
    assert.equal(await strip(page).count(), 0, "billing is the Owner's");
  });

  await check("support: an issue with a card isn't said twice, and its card explains it by its reference; once fixed it's gone", async (page) => {
    await go(page, "integrations", "expired-card");
    const card = page.getByRole("article").filter({ hasText: "Your inbox needs reconnecting" });
    await card.waitFor();
    assert.equal(await strip(page).count(), 0);
    await go(page, "home", "expired-card");
    await fits(page, "home-card-desk");
    await answers(page);
    await card.getByRole("button", { name: "Ask AI about this" }).dblclick();
    await panel(page).getByText("Question in conversation-1").waitFor();
    const sent = await calls(page, ASK);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].args.text, "Explain our open issue INC-4K2Q9D: what does it affect, what has been done, and what should we do next?");
    assert.equal(sent[0].args.incidentId, "incident1");
    assert.equal(sent[0].args.page, "/app");
    await setCase(page, "healthy");
    await card.waitFor({ state: "detached" });
    await panel(page).getByText("Question in conversation-1").waitFor();
  });

  await check("support: on a phone the answer fills the screen and the issue card fits", async (page) => {
    await go(page, "home", "expired-card");
    await fits(page, "home-card-phone");
    await go(page, "texting", "rejected");
    await answers(page);
    await askButton(page).click();
    await panel(page).getByText("Question in conversation-1").waitFor();
    await fits(page, "answer-phone");
  }, phone);
}
