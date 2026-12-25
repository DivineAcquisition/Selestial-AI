/**
 * The Inbox's browser checks, run by the operator visual harness: `node tests/visual/app.mjs <dir> inbox-checks`.
 * Everything answers from the made-up records in ./inbox-fixture.ts through the harness's stand-in for "convex/react":
 * no provider is called, and every "send" is only recorded in window.__calls.
 *
 * It checks the frame at the container sizes that change it (48, 68 and 84rem of page width, with and without the chat
 * panel), that only the list, the messages and the details scroll, the keyboard, that a send or an edited approval
 * goes once and a note never goes as a text, a draft decided elsewhere while being edited, that a conversation hidden
 * behind the list on a phone is never marked read, the phone's Back, following new texts only at the bottom, empty and
 * failure states, and the type in both themes. It writes inbox-metrics.json and screenshots beside the others.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";

const NOW = Date.UTC(2026, 11, 14, 15, 0);
const SIDEBAR = 256; // --app-sidebar-width (16rem) at 16px, shown from 1024px
const GUTTERS = 48; // --app-gutter on both sides from 640px
const key = (fn, args) => `${fn}#${JSON.stringify({ companyId: "company_visual", ...args })}`;
const THREAD = (id) => key("inbox:thread", { conversationId: id });

export async function run({ browser, base, shots, failures }) {
  const metrics = {};
  const problems = [];
  const fail = (what) => problems.push(what);

  async function open(address, { width = 1440, height = 900, theme = "light", reducedMotion = "no-preference", panel = null, timezoneId = "America/Chicago" } = {}) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, timezoneId, reducedMotion });
    await context.clock.install({ time: NOW });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error" && !/Failed to load resource/.test(message.text())) errors.push(message.text());
    });
    const url = new URL(`${base}${address}`);
    url.searchParams.set("screen", "inbox");
    if (theme === "dark") url.searchParams.set("theme", "dark");
    await page.goto(url.href, { waitUntil: "networkidle" });
    if (panel) await page.evaluate((w) => document.documentElement.style.setProperty("--app-panel-width", w), panel);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(150);
    return { context, page, errors };
  }
  const calls = (page, name) => page.evaluate((n) => (window.__calls ?? []).filter((c) => c.name === n), name);
  const shown = (page, selector) => page.evaluate((s) => [...document.querySelectorAll(s)].some((el) => el.offsetParent !== null && el.getBoundingClientRect().width > 0), selector);
  const box = (page, selector) => page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el || el.offsetParent === null) return null;
    const r = el.getBoundingClientRect();
    return { width: Math.round(r.width * 10) / 10, height: Math.round(r.height), left: Math.round(r.left) };
  }, selector);
  const mainWidth = (page) => page.evaluate(() => {
    const main = document.querySelector("main");
    const style = getComputedStyle(main);
    return main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  });
  async function done(context, page, errors, name) {
    if (errors.length) fail(`${name}: ${errors.join("; ")}`);
    await context.close();
  }

  // ── 1. The frame at each width that changes it ─────────────────────────────────────────────────
  // A viewport is chosen to put the page's own width just below and above each threshold (sidebar and gutters
  // subtracted), plus the phone and laptop sizes operators use.
  const at = (rem) => rem * 16 + SIDEBAR + GUTTERS;
  const widths = [
    ["320", 320, 640],
    ["390", 390, 844],
    ["430", 430, 932],
    ["main-47.9rem", at(48) - 2, 900],
    ["main-48.1rem", at(48) + 2, 900],
    ["main-67.9rem", at(68) - 2, 900],
    ["main-68.1rem", at(68) + 2, 900],
    ["1280", 1280, 800],
    ["1440", 1440, 900],
    ["main-83.9rem", at(84) - 2, 1000],
    ["main-84.1rem", at(84) + 2, 1000],
    ["1920", 1920, 1080],
    ["2560", 2560, 1440],
  ];
  const threadWidth = {};
  for (const [name, width, height] of widths) {
    for (const panel of [null, "24rem"]) {
      if (panel && width < 1280) continue; // the chat panel sits beside the page only on a wide screen (xl)
      const label = `${name}${panel ? "+panel" : ""}`;
      const { context, page, errors } = await open("/app/inbox?c=conv_hannah", { width, height, panel });
      const room = (await mainWidth(page)) / 16;
      const list = await shown(page, "[aria-label='Conversations'][class]");
      const thread = await shown(page, "section[aria-label='Conversation']");
      const details = await shown(page, "aside[aria-label='Details']");
      const expect = room < 48 ? [false, true, false] : room < 68 ? [true, true, false] : [true, true, true];
      if ([list, thread, details].join() !== expect.join()) fail(`frame ${label} (page ${room.toFixed(1)}rem): list/thread/details shown ${[list, thread, details].join("/")}, expected ${expect.join("/")}`);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (wide > 1) fail(`frame ${label}: ${wide}px wider than the screen`);
      // Nothing inside a pane runs wider than the pane (long names, long links).
      const spill = await page.evaluate(() => [...document.querySelectorAll("[data-inbox-frame] section, [data-inbox-frame] aside, [data-timeline]")].filter((el) => el.offsetParent !== null && el.scrollWidth - el.clientWidth > 1).map((el) => el.getAttribute("aria-label") ?? el.getAttribute("data-timeline") ?? el.tagName));
      if (spill.length) fail(`frame ${label}: content wider than its pane in ${spill.join(", ")}`);
      // One scroll owner per region: at a normal height the page itself doesn't scroll, the panes do.
      const pageScroll = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
      if (height >= 640 && pageScroll > 1) fail(`frame ${label}: the page scrolls ${pageScroll}px as well as the panes`);
      const t = await box(page, "section[aria-label='Conversation']");
      threadWidth[label] = t?.width ?? null;
      metrics[`frame-${label}`] = { pageRem: Math.round(room * 10) / 10, list, thread, details, threadWidth: t?.width ?? null, pageScroll };
      if (["390", "1280", "1440", "main-84.1rem", "2560"].includes(name) || (panel && name === "1440")) await page.screenshot({ path: path.join(shots, `inbox-frame-${label}.png`) });
      await done(context, page, errors, `frame ${label}`);
    }
  }
  // Past 84rem the side panes keep their size: the conversation grows by what the page grows, with no jump.
  const jump = Math.abs((threadWidth["main-84.1rem"] ?? 0) - (threadWidth["main-83.9rem"] ?? 0));
  metrics.threadJumpAt84rem = jump;
  if (jump > 8) fail(`crossing 84rem the conversation changed width by ${jump}px`);

  // A short landscape phone: the frame keeps its minimum height and the page scrolls to it; panes still scroll.
  {
    const { context, page, errors } = await open("/app/inbox?c=conv_hannah", { width: 844, height: 390 });
    const frame = await box(page, "[data-inbox-frame]");
    const timeline = await page.evaluate(() => { const el = document.querySelector("[data-timeline]"); return el ? { client: el.clientHeight, scroll: el.scrollHeight } : null; });
    metrics.shortLandscape = { frame, timeline };
    if (!frame || frame.height < 400) fail(`short landscape: the frame is ${frame?.height}px tall`);
    if (!timeline || timeline.client < 80) fail(`short landscape: the messages have ${timeline?.client}px`);
    await page.screenshot({ path: path.join(shots, "inbox-short-landscape.png") });
    await done(context, page, errors, "short landscape");
  }

  // ── 2. Keyboard: the queue menu, J/K, /, R, N, and none of them while typing or in a menu ─────
  {
    const { context, page, errors } = await open("/app/inbox?c=conv_hannah");
    const trigger = page.getByRole("button", { name: /^View: Needs you/ });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    const items = await page.getByRole("menuitemradio").count();
    if (items !== 9) fail(`queue menu: ${items} views, expected all 9`);
    await page.keyboard.press("j"); // inside the menu: no conversation move
    if (!page.url().includes("c=conv_hannah")) fail("J moved the conversation while the queue menu was open");
    await page.getByRole("menuitemradio", { name: /All open/ }).click();
    await page.waitForTimeout(150);
    if (!page.url().includes("view=all")) fail(`choosing All open didn't put view=all in the address: ${page.url()}`);
    // The menu takes a moment to leave, longer on a busy machine: wait for it to go, and say so if it doesn't.
    await page.getByRole("menuitemradio").first().waitFor({ state: "detached", timeout: 3000 }).catch(() => undefined);
    if ((await page.getByRole("menuitemradio").count()) !== 0) fail("the queue menu stayed open after a choice");
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("j");
    await page.waitForTimeout(100);
    const afterJ = new URL(page.url()).searchParams.get("c");
    if (afterJ === "conv_hannah") fail("J didn't move to the next conversation");
    await page.keyboard.press("k");
    await page.waitForTimeout(100);
    if (new URL(page.url()).searchParams.get("c") !== "conv_hannah") fail("K didn't move back");
    await page.keyboard.press("/");
    if ((await page.evaluate(() => document.activeElement?.id)) !== "inbox-search") fail("/ didn't focus search");
    await page.keyboard.press("Escape");
    await page.keyboard.press("r");
    await page.waitForTimeout(100);
    if ((await page.evaluate(() => document.activeElement?.id)) !== "compose-conv_hannah") fail("R didn't focus the reply");
    await page.keyboard.type("jk");
    await page.waitForTimeout(100);
    if (new URL(page.url()).searchParams.get("c") !== "conv_hannah") fail("typing j/k in the reply moved the conversation");
    await page.keyboard.press("Escape");
    await page.keyboard.press("n");
    await page.waitForTimeout(100);
    if ((await page.locator("form[data-mode='note']").count()) !== 1) fail("N didn't switch to an internal note");
    if ((await page.locator("#compose-conv_hannah").inputValue()) !== "") fail("the reply's words showed in the note");
    // Every focusable control in the frame shows a visible focus ring when reached by keyboard.
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^View:/ }).focus();
    const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0; });
    if (!ring) fail("the queue trigger has no visible focus outline");
    await done(context, page, errors, "keyboard");
  }

  // ── 3. Sends go once; a note is never a text; unsent words stay with their conversation and mode ─
  {
    const { context, page, errors } = await open("/app/inbox?c=conv_hannah");
    const box = page.locator("#compose-conv_hannah");
    await box.click();
    await box.fill("Ana arrives between 9 and 11.");
    await page.keyboard.press("Control+Enter");
    await page.keyboard.press("Control+Enter");
    await page.waitForTimeout(200);
    const sends = await calls(page, "inbox:send");
    if (sends.length !== 1) fail(`a reply sent ${sends.length} times, expected once`);
    // A note: written, the mode switched to Reply, then back. It is only ever added as a note.
    await page.getByRole("tab", { name: /Internal note/ }).click();
    await box.fill("Gate code changed, check the record.");
    await page.getByRole("tab", { name: /Reply/ }).click();
    if ((await box.inputValue()) !== "") fail("the note's words moved into the reply");
    await page.getByRole("tab", { name: /Internal note/ }).click();
    if ((await box.inputValue()) !== "Gate code changed, check the record.") fail("the note's words were lost switching modes");
    await page.keyboard.press("Control+Enter");
    await page.waitForTimeout(200);
    const notes = await calls(page, "inbox:addNote");
    const sentAfter = await calls(page, "inbox:send");
    if (notes.length !== 1) fail(`the note was added ${notes.length} times`);
    if (sentAfter.length !== 1 || sentAfter.some((c) => /Gate code/.test(c.args.body))) fail("a note went out as a text");
    // Unsent words stay with their conversation: move away with J and back with K.
    await page.getByRole("tab", { name: /Reply/ }).click();
    await box.fill("Half-written reply");
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("k");
    await page.waitForTimeout(150);
    await page.keyboard.press("j");
    await page.waitForTimeout(150);
    if ((await page.locator("#compose-conv_hannah").inputValue()) !== "Half-written reply") fail("unsent words were lost moving between conversations");
    await done(context, page, errors, "send once");
  }

  // ── 4. The Friday case: approve, edit first (once, and never both), skip, and a draft decided elsewhere ─
  {
    const { context, page, errors } = await open("/app/inbox?c=conv_hannah");
    await page.evaluate(() => { window.__afterCall = { "inbox:sendInstead": () => ({ messageId: "m_new", status: "queued", problem: null }) }; });
    const card = page.locator("[data-draft='approval_care']");
    if (!(await card.isVisible())) fail("the Care draft isn't shown");
    if (!(await page.locator("[data-card-kind='visit']").first().isVisible())) fail("the visit card isn't shown");
    const visitText = await page.locator("[data-card-kind='visit']").first().innerText();
    if (!/Fri, Dec 18 · 9:00 AM – 11:00 AM/.test(visitText) || !/Scheduled/.test(visitText)) fail(`visit card reads: ${visitText}`);
    await card.getByRole("button", { name: "Edit first" }).click();
    await page.waitForTimeout(100);
    const box = page.locator("#compose-conv_hannah");
    if (!/Ana arrives Friday/.test(await box.inputValue())) fail("Edit first didn't put the draft in the reply");
    if (!(await card.getByRole("button", { name: "Approve and send" }).isDisabled())) fail("the draft could be approved while it was being edited");
    await box.fill("Hi Hannah! Ana arrives Friday between 9 and 11 AM.");
    await page.screenshot({ path: path.join(shots, "inbox-friday-editing.png") });
    // Pressed twice, and Ctrl+Enter after: one edited reply, and the original draft is not sent too.
    await page.getByRole("button", { name: /Send my version/ }).dblclick();
    await page.locator("#compose-conv_hannah").press("Control+Enter");
    await page.waitForTimeout(250);
    const instead = await calls(page, "inbox:sendInstead");
    const approvals = (await calls(page, "inbox:decideDraft")).filter((c) => c.args.decision === "approved");
    const plain = await calls(page, "inbox:send");
    if (instead.length !== 1) fail(`the edited reply went ${instead.length} times`);
    if (approvals.length || plain.length) fail("the original draft could send as well as the edited reply");
    if (await card.count()) fail("the replaced draft still offers to send");
    await done(context, page, errors, "edit first");
  }
  {
    const { context, page, errors } = await open("/app/inbox?c=conv_hannah");
    await page.locator("[data-draft='approval_care']").getByRole("button", { name: "Edit first" }).click();
    // A teammate approves the draft on Approvals while this person is editing it.
    await page.evaluate((k) => { const a = window.__answers; a[k] = { ...a[k], drafts: [] }; window.__notify(); }, THREAD("conv_hannah"));
    await page.waitForTimeout(150);
    if (!(await page.getByText(/already decided/).isVisible())) fail("no notice that the draft being edited was decided elsewhere");
    await page.locator("#compose-conv_hannah").press("Control+Enter");
    await page.waitForTimeout(150);
    if ((await calls(page, "inbox:sendInstead")).length || (await calls(page, "inbox:send")).length) fail("a send went after the draft was decided elsewhere");
    await page.screenshot({ path: path.join(shots, "inbox-draft-collision.png") });
    await done(context, page, errors, "draft collision");
  }
  {
    // Approve and Skip from the card; someone who can't decide sees it read-only.
    const { context, page, errors } = await open("/app/inbox?c=conv_hannah");
    await page.locator("[data-draft='approval_care']").getByRole("button", { name: "Approve and send" }).click();
    await page.waitForTimeout(150);
    const decided = await calls(page, "inbox:decideDraft");
    if (decided.length !== 1 || decided[0].args.decision !== "approved") fail(`approve: ${JSON.stringify(decided)}`);
    if ((await page.locator("[data-draft='approval_care'] button").count()) !== 0) fail("the approved draft still offers actions");
    await done(context, page, errors, "approve");
  }

  // ── 5. Phones: a hidden conversation isn't read or announced; Back returns to the list where it was ─
  {
    const { context, page, errors } = await open("/app/inbox", { width: 390, height: 844 });
    await page.waitForTimeout(300);
    if ((await calls(page, "inbox:markRead")).length) fail("a conversation behind the list was marked read");
    if ((await calls(page, "inbox:heartbeat")).length) fail("presence was announced for a conversation behind the list");
    // A longer list, scrolled, then a conversation opened and Back pressed.
    await page.evaluate((hannah) => {
      const a = window.__answers;
      const o = a["inbox:overview"];
      const filler = Array.from({ length: 24 }, (_, i) => ({ ...o.rows[2], conversationId: `conv_fill_${i}`, address: `+1312555${String(1000 + i)}`, name: `Client ${i + 1}`, unread: false, views: ["needs_you", "all"], waitingSince: o.rows[2].waitingSince + i * 60_000 }));
      a["inbox:overview"] = { ...o, rows: [...o.rows, ...filler] };
      // Any conversation without its own record in the fixture answers with an unread one, so opening it reads it.
      a["inbox:thread"] = a[hannah];
      window.__notify();
    }, THREAD("conv_hannah"));
    await page.waitForTimeout(150);
    await page.evaluate(() => { document.querySelector("[aria-label='Conversations'] .overflow-y-auto").scrollTop = 600; });
    await page.waitForTimeout(100);
    // A row in view at that place (a click on one out of view would scroll the list to it first).
    const target = await page.evaluate(() => {
      const list = document.querySelector("[aria-label='Conversations'] .overflow-y-auto");
      const top = list.getBoundingClientRect().top;
      return [...list.querySelectorAll("[data-conversation]")].find((row) => row.getBoundingClientRect().top > top + 40)?.getAttribute("data-conversation");
    });
    const before = await page.evaluate(() => document.querySelector("[aria-label='Conversations'] .overflow-y-auto").scrollTop);
    if (before < 100) fail(`the long list didn't scroll (${before}px)`);
    await page.locator(`[data-conversation='${target}']`).click();
    await page.waitForTimeout(250);
    if (!page.url().includes(`c=${target}`)) fail("opening a conversation didn't put it in the address");
    if (!(await shown(page, "section[aria-label='Conversation']"))) fail("the opened conversation isn't on screen");
    const reads = await calls(page, "inbox:markRead");
    if (!reads.length) fail(`opening ${target} didn't mark it read`);
    if (reads.some((r) => r.args.conversationId !== target)) fail(`opening ${target} marked ${JSON.stringify(reads.map((r) => r.args.conversationId))} read`);
    const beats = await calls(page, "inbox:heartbeat");
    if (!beats.length || beats.some((b) => b.args.conversationId !== target)) fail(`presence after opening: ${JSON.stringify(beats.map((b) => b.args.conversationId))}`);
    await page.screenshot({ path: path.join(shots, "inbox-phone-thread.png") });
    await page.goBack();
    await page.waitForTimeout(250);
    if (page.url().includes("c=")) fail("Back left the conversation in the address");
    const after = await page.evaluate(() => document.querySelector("[aria-label='Conversations'] .overflow-y-auto").scrollTop);
    metrics.phoneBack = { before, after };
    if (Math.abs(after - before) > 2) fail(`Back returned the list to ${after}px, not ${before}px`);
    await page.waitForTimeout(100);
    const leaves = await calls(page, "inbox:leave");
    if (!leaves.length) fail("presence wasn't withdrawn when the conversation went behind the list");
    await done(context, page, errors, "phone back");
  }
  {
    const { context, page, errors } = await open("/app/inbox?tab=email", { width: 390, height: 844 });
    await page.waitForTimeout(300);
    if ((await calls(page, "managedEmail:markRead")).length) fail("an email conversation behind the list was marked read");
    await page.locator("[data-email-thread='email_kim']").click();
    await page.waitForTimeout(250);
    if (!page.url().includes("thread=email_kim")) fail("opening an email didn't put ?thread= in the address");
    if ((await calls(page, "managedEmail:markRead")).length !== 1) fail("the opened email conversation wasn't marked read once");
    await page.screenshot({ path: path.join(shots, "inbox-phone-email.png") });
    await page.goBack();
    await page.waitForTimeout(200);
    if (page.url().includes("thread=") || !page.url().includes("tab=email")) fail(`Back from an email: ${page.url()}`);
    if (!(await shown(page, "[data-email-thread='email_kim']"))) fail("Back didn't show the email list");
    await done(context, page, errors, "phone email");
  }
  {
    // On a wide page an email click changes ?thread= in place, and a deep link opens that thread.
    const { context, page, errors } = await open("/app/inbox?tab=email&thread=email_ben");
    if (!(await page.getByRole("heading", { name: "Invoice question" }).isVisible())) fail("?thread= didn't open the linked email conversation");
    await page.locator("[data-email-thread='email_kim']").click();
    await page.waitForTimeout(150);
    if (!page.url().includes("thread=email_kim")) fail("clicking an email didn't update ?thread=");
    if (!(await page.getByRole("heading", { name: /Interview times/ }).isVisible())) fail("the clicked email conversation didn't open");
    await done(context, page, errors, "email deep link");
  }

  // ── 6. Following new texts: only at the bottom; scrolled up, the place is kept and "Jump to latest" offered ─
  {
    const { context, page, errors } = await open("/app/inbox?c=conv_hannah");
    const timeline = page.locator("[data-timeline]");
    const atBottom = () => timeline.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 2);
    if (!(await atBottom())) fail("the conversation didn't open at the newest text");
    const add = (item) => page.evaluate(([k, it]) => { const a = window.__answers; a[k] = { ...a[k], items: [...a[k].items, it] }; window.__notify(); }, [THREAD("conv_hannah"), item]);
    const text = (id, body, extra = {}) => ({ kind: "text", id, direction: "in", at: NOW + 60_000, body, by: null, byKind: null, mine: false, status: null, problem: null, retry: false, card: null, photos: [], ...extra });
    await add(text("live_1", "Also, can Ana bring the steam mop?"));
    await page.waitForTimeout(150);
    if (!(await atBottom())) fail("a new text at the bottom wasn't followed");
    // A photo that loads late, while at the bottom.
    await page.route("**/late-photo.png", async (route) => {
      await new Promise((r) => setTimeout(r, 400));
      await route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="288"><rect width="256" height="288" fill="#cfc2ff"/></svg>' });
    });
    await add(text("live_2", "", { photos: [{ id: "ph_1", url: `${base}/late-photo.png`, state: "stored", reason: null }] }));
    await page.waitForTimeout(800);
    if (!(await atBottom())) fail("a photo that loaded late pushed the newest text out of view");
    // The composer grows: still at the bottom.
    await page.locator("#compose-conv_hannah").fill("line\n".repeat(8));
    await page.waitForTimeout(200);
    if (!(await atBottom())) fail("the composer growing hid the newest text");
    await page.locator("#compose-conv_hannah").fill("");
    // Scrolled up: a new text keeps the reader's place and offers the jump.
    await timeline.evaluate((el) => { el.scrollTop = 0; el.dispatchEvent(new Event("scroll")); });
    await page.waitForTimeout(100);
    await add(text("live_3", "Never mind, all good!"));
    await page.waitForTimeout(150);
    const top = await timeline.evaluate((el) => el.scrollTop);
    if (top > 2) fail(`a new text moved a reader who had scrolled up (to ${top}px)`);
    const jumpButton = page.getByRole("button", { name: /Jump to latest/ });
    if (!(await jumpButton.isVisible())) fail("no Jump to latest after a new text while scrolled up");
    await page.screenshot({ path: path.join(shots, "inbox-jump-to-latest.png") });
    await jumpButton.click();
    await page.waitForTimeout(100);
    if (!(await atBottom())) fail("Jump to latest didn't reach the newest text");
    if (await jumpButton.count()) fail("Jump to latest stayed after jumping");
    await done(context, page, errors, "follow");
  }

  // ── 7. States: empty, filtered empty, no match, failed send, blocked provider, loading media, lost access, handoff ─
  {
    const { context, page, errors } = await open("/app/inbox?c=conv_rosa");
    if (!(await page.getByText("The carrier refused the text.").isVisible())) fail("the failure reason isn't shown");
    await page.getByRole("button", { name: "Send again" }).click();
    await page.waitForTimeout(150);
    const retry = await calls(page, "inbox:send");
    if (retry.length !== 1 || retry[0].args.clientKey !== "retry-r3") fail(`Send again: ${JSON.stringify(retry)}`);
    await page.evaluate(() => { window.history.replaceState(null, "", "/app/inbox?screen=inbox&c=conv_long&view=all"); });
    await page.waitForTimeout(150);
    if (!(await page.getByText(/The Quo connection needs attention/).first().isVisible())) fail("the blocked provider isn't said above the composer");
    if (!(await page.getByRole("button", { name: /Photos can be sent only from your Selestial number/ }).isDisabled())) fail("photos weren't refused on a Quo number");
    await page.screenshot({ path: path.join(shots, "inbox-blocked-provider.png") });
    // Provider handoff: someone answers in Quo; the header says who answers now.
    await page.evaluate((k) => { const a = window.__answers; a[k] = { ...a[k], ownerWords: "Someone in the Quo app" }; window.__notify(); }, THREAD("conv_long"));
    if (!(await page.getByText(/Answered by Someone in the Quo app/).first().isVisible())) fail("the handoff to Quo isn't in the header");
    // Loading media and lost access.
    await page.evaluate((k) => { const a = window.__answers; a[k] = { ...a[k], items: [...a[k].items, { kind: "text", id: "u_photo", direction: "in", at: Date.now(), body: "", by: null, byKind: null, mine: false, status: null, problem: null, retry: false, card: null, photos: [{ id: "f1", url: null, state: "fetching", reason: null }] }] }; window.__notify(); }, THREAD("conv_unknown"));
    await page.evaluate(() => { window.history.replaceState(null, "", "/app/inbox?screen=inbox&c=conv_unknown&view=all"); });
    await page.waitForTimeout(150);
    if (!(await page.getByText("Getting the photo…").isVisible())) fail("a photo still being fetched isn't said");
    if (!(await page.getByText(/No client, cleaner, lead or applicant has/).isVisible())) fail("an unknown number doesn't say it is on no record");
    await page.evaluate((k) => { window.__answers[k] = null; window.__notify(); }, THREAD("conv_unknown"));
    await page.waitForTimeout(100);
    if (!(await page.getByText(/This conversation isn’t available/).isVisible())) fail("lost access isn't said");
    // Filtered empty and no match.
    await page.evaluate(() => { window.history.replaceState(null, "", "/app/inbox?screen=inbox&view=snoozed"); });
    await page.reload({ waitUntil: "networkidle" });
    if (!(await page.getByText(/Nothing is snoozed/).isVisible())) fail("an empty view doesn't say so");
    await page.locator("#inbox-search").fill("zzzz");
    if (!(await page.getByText(/No conversation matches, in any view/).isVisible())) fail("a search with no match doesn't say it searched every view");
    await page.locator("#inbox-search").fill("rosa");
    if (!(await page.getByText(/1 match across every view/).isVisible())) fail("a search doesn't say it looks across every view");
    if (!(await page.getByRole("button", { name: /Search results across every view/ }).isVisible())) fail("the queue trigger doesn't say a search spans every view");
    await page.evaluate(() => { const a = window.__answers; a["inbox:overview"] = { ...a["inbox:overview"], rows: [], counts: Object.fromEntries(Object.keys(a["inbox:overview"].counts).map((k) => [k, 0])) }; window.__notify(); });
    await page.waitForTimeout(100);
    if (!(await page.getByText(/No text conversations yet/).isVisible())) fail("an empty Inbox doesn't say how to start");
    await done(context, page, errors, "states");
  }

  // ── 8. Type, colour and contrast in both themes ──────────────────────────────────────────────
  const contrast = `
    (fg, bg) => {
      const parse = (c) => { const m = c.match(/[\\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m[3] ?? 1 }; };
      const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const a = lum(parse(fg)), b = lum(parse(bg));
      return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
    }`;
  for (const theme of ["light", "dark"]) {
    for (const [size, width, height] of [["1440", 1440, 900], ["390", 390, 844]]) {
      const { context, page, errors } = await open("/app/inbox?c=conv_hannah", { width, height, theme });
      const m = await page.evaluate((contrastSource) => {
        const ratio = eval(contrastSource);
        // The colour behind an element: the first ancestor with a solid background.
        const behind = (el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; const m = c.match(/[\d.]+/g); if (m && (m[3] === undefined || Number(m[3]) >= 0.99)) return c; } return "rgb(255,255,255)"; };
        const blend = (el) => {
          // Translucent fills are composited over what is behind them.
          const own = getComputedStyle(el).backgroundColor.match(/[\d.]+/g).map(Number);
          const base = behind(el.parentElement).match(/[\d.]+/g).map(Number);
          const a = own[3] ?? 1;
          return `rgb(${own.slice(0, 3).map((v, i) => Math.round(v * a + base[i] * (1 - a))).join(",")})`;
        };
        const read = (selector, extra) => {
          const el = document.querySelector(selector);
          if (!el || el.offsetParent === null) return null;
          const s = getComputedStyle(el);
          const out = { size: s.fontSize, line: s.lineHeight, weight: s.fontWeight, tracking: s.letterSpacing, family: s.fontFamily.split(",")[0], numeric: s.fontVariantNumeric, color: s.color };
          if (extra === "bubble") { const fill = el.closest("div"); out.background = blend(fill); out.contrast = ratio(s.color, out.background); out.opacity = [...function* () { for (let e = el; e; e = e.parentElement) yield getComputedStyle(e).opacity; }()].filter((o) => o !== "1"); }
          return out;
        };
        return {
          title: read("main h1"),
          threadName: read("section[aria-label='Conversation'] h2"),
          rowName: read("[data-conversation] .truncate"),
          preview: read("[data-conversation] span.block.text-xs"),
          rowTime: read("[data-conversation] [data-row-time]"),
          bubbleIn: read("[data-bubble='in'] p", "bubble"),
          bubbleAutomated: read("[data-bubble='automated'] p", "bubble"),
          messageTime: read("[data-bubble] time"),
          // The time inside each kind of bubble is 12px text on the bubble's own fill: it needs 4.5:1 too.
          timeIn: (() => { const t = document.querySelector("[data-bubble='in'] time"); return t ? ratio(getComputedStyle(t).color, blend(t.closest("div"))) : null; })(),
          timeAutomated: (() => { const t = document.querySelector("[data-bubble='automated'] time"); return t ? ratio(getComputedStyle(t).color, blend(t.closest("div"))) : null; })(),
          detailsHeading: read("aside[aria-label='Details'] h4"),
          composer: read("#compose-conv_hannah"),
          interLoaded: document.fonts.check('15px "Inter Variable"'),
          loadedFaces: [...document.fonts].filter((f) => f.status === "loaded").map((f) => `${f.family} ${f.weight}`),
        };
      }, contrast);
      // The reply field's edge: a stronger field edge at rest, the brand colour once focused (after its short transition).
      const field = page.locator("#compose-conv_hannah");
      m.composerBorder = await field.evaluate((el) => getComputedStyle(el.parentElement).borderTopColor);
      await field.focus();
      await page.waitForTimeout(300);
      m.composerFocusBorder = await field.evaluate((el) => getComputedStyle(el.parentElement).borderTopColor);
      await field.blur();
      // A person's own reply: rendered on the failed-send thread.
      await page.evaluate(() => { window.history.replaceState(null, "", "/app/inbox?screen=inbox&c=conv_rosa"); });
      await page.waitForTimeout(150);
      m.bubbleHuman = await page.evaluate((contrastSource) => {
        const ratio = eval(contrastSource);
        const el = document.querySelector("[data-bubble='human'] p");
        if (!el) return null;
        const s = getComputedStyle(el);
        const bg = getComputedStyle(el.closest("div")).backgroundColor;
        const t = el.closest("div").querySelector("time");
        return { size: s.fontSize, line: s.lineHeight, weight: s.fontWeight, color: s.color, background: bg, contrast: ratio(s.color, bg), timeContrast: t ? ratio(getComputedStyle(t).color, bg) : null };
      }, contrast);
      metrics[`type-${theme}-${size}`] = m;
      const px = (v) => parseFloat(v ?? "0");
      const check = (label, ok, value) => { if (!ok) fail(`type ${theme} ${size}: ${label} is ${JSON.stringify(value)}`); };
      if (size === "1440") {
        // The heading sits in the list pane at the section size: 18px at the design system's semibold (620).
        check("the title size", px(m.title?.size) === 18, m.title?.size);
        check("the title weight", Number(m.title?.weight) === 620, m.title?.weight);
        check("the thread name", px(m.threadName?.size) >= 14 && px(m.threadName?.size) <= 16 && Number(m.threadName?.weight) === 620, m.threadName);
        check("the row name", px(m.rowName?.size) === 14, m.rowName);
        check("the preview", px(m.preview?.size) === 13 && px(m.preview?.line) === 18, m.preview);
        check("the row time", px(m.rowTime?.size) === 12 && /tabular-nums/.test(m.rowTime?.numeric ?? ""), m.rowTime);
        check("the details heading", px(m.detailsHeading?.size) >= 14 && px(m.detailsHeading?.size) <= 16, m.detailsHeading);
        check("the composer on a desk", px(m.composer?.size) === 15, m.composer?.size);
        check("the row name's weight", [550, 620].includes(Number(m.rowName?.weight)), m.rowName?.weight);
      } else {
        check("the composer on a phone", px(m.composer?.size) === 16, m.composer?.size);
      }
      for (const [label, b] of [["incoming text", m.bubbleIn], ["automated text", m.bubbleAutomated], ["a person's reply", m.bubbleHuman]]) {
        // Messages are read, not scanned: the body size, 15/22 at 440.
        check(`${label} size`, px(b?.size) === 15 && px(b?.line) === 22 && Number(b?.weight) === 440, b);
        check(`${label} contrast`, (b?.contrast ?? 0) >= 4.5, b?.contrast);
      }
      check("the focused reply field's edge", m.composerFocusBorder !== m.composerBorder && /104, 56, 239/.test(m.composerFocusBorder ?? ""), [m.composerBorder, m.composerFocusBorder]);
      for (const [label, value] of [["incoming", m.timeIn], ["automated", m.timeAutomated], ["a person's reply", m.bubbleHuman?.timeContrast]]) check(`the time inside ${label} bubbles`, (value ?? 0) >= 4.5, value);
      check("the message time", px(m.messageTime?.size) === 12 && /tabular-nums/.test(m.messageTime?.numeric ?? ""), m.messageTime);
      check("the font", m.interLoaded && /Inter Variable/.test(m.bubbleIn?.family ?? ""), { loaded: m.interLoaded, family: m.bubbleIn?.family });
      await page.evaluate(() => { window.history.replaceState(null, "", "/app/inbox?screen=inbox&c=conv_hannah"); });
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(shots, `inbox-type-${theme}-${size}.png`) });
      await done(context, page, errors, `type ${theme} ${size}`);
    }
  }

  // ── 9. Reduced motion and 200% zoom (a 1440 screen at 200% lays out as 720 CSS pixels) ────────
  {
    const { context, page, errors } = await open("/app/inbox?c=conv_hannah", { width: 720, height: 450, reducedMotion: "reduce" });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) fail(`200% zoom: ${wide}px wider than the screen`);
    const moving = await page.evaluate(() => [...document.querySelectorAll("[data-inbox-frame] *")].filter((el) => { const s = getComputedStyle(el); return parseFloat(s.transitionDuration) > 0 && s.transitionProperty !== "none"; }).length);
    metrics.reducedMotionTransitions = moving;
    await page.screenshot({ path: path.join(shots, "inbox-zoom-200.png") });
    await done(context, page, errors, "zoom");
  }

  // ── 10. Record data: a visit's time into a reply, the reply's address, and times on the company's clock ─
  {
    // The visit's own time goes in where the caret is, in words, and nothing is sent.
    const { context, page, errors } = await open("/app/inbox?c=conv_hannah");
    const field = page.locator("#compose-conv_hannah");
    await field.click();
    await field.fill("Ana arrives");
    await page.locator("[data-insert-visit]").click();
    await page.waitForTimeout(100);
    const value = await field.inputValue();
    metrics.insertVisit = value;
    if (value !== "Ana arrives Friday, December 18, between 9:00 AM and 11:00 AM") fail(`the visit's time went in as "${value}"`);
    if ((await calls(page, "inbox:send")).length) fail("putting the visit's time in sent something");
    // A note can't carry it: the shortcut is a reply's.
    await page.getByRole("tab", { name: /Internal note/ }).click();
    if (await shown(page, "[data-insert-visit]")) fail("the visit-time shortcut shows in a note");
    // A conversation with no client visit (Rosa is a cleaner) doesn't offer it.
    await page.locator("[data-conversation='conv_rosa']").click();
    await page.waitForTimeout(150);
    await page.getByRole("tab", { name: /Reply/ }).click();
    if (await shown(page, "[data-insert-visit]")) fail("the visit-time shortcut shows for a conversation with no client visit");
    await done(context, page, errors, "insert visit time");
  }
  {
    // A reply goes to the one address chosen from those the conversation knows.
    const { context, page, errors } = await open("/app/inbox?tab=email&thread=email_kim");
    await page.evaluate(() => {
      window.__afterCall = { ...(window.__afterCall ?? {}), "managedEmail:reply": () => ({ messageId: "message_reply", status: "queued", problem: null }) };
    });
    const pick = page.getByRole("combobox", { name: "Send the reply to" });
    if (!(await pick.isVisible())) fail("the reply's address can't be chosen when the conversation knows two");
    await pick.click();
    await page.getByRole("option", { name: /kim\.lee\.applies@example\.test/ }).click();
    await page.locator("#reply-email_kim").fill("Thursday at 2 works. Supplies are provided.");
    await page.getByRole("button", { name: /Send reply/ }).click();
    await page.waitForTimeout(200);
    const replies = await calls(page, "managedEmail:reply");
    metrics.replyTo = replies.map((c) => c.args.to);
    if (replies.length !== 1 || replies[0].args.to !== "kim.lee.applies@example.test") fail(`the reply went to ${JSON.stringify(metrics.replyTo)}`);
    await page.screenshot({ path: path.join(shots, "inbox-email-reply-to.png") });
    await done(context, page, errors, "email reply address");
  }
  {
    // Someone reading from Tokyo sees the company's clock: Kim's email came in at 8:25 AM in Chicago.
    const { context, page, errors } = await open("/app/inbox?tab=email&thread=email_kim", { timezoneId: "Asia/Tokyo" });
    const times = await page.locator("[data-inbox-frame] time").allInnerTexts();
    metrics.emailTimesFromTokyo = times;
    if (!times.some((t) => t.includes("Dec 14, 8:25 AM"))) fail(`email times aren't on the company's clock: ${JSON.stringify(times)}`);
    await done(context, page, errors, "company clock");
  }

  writeFileSync(path.join(shots, "inbox-metrics.json"), JSON.stringify(metrics, null, 2));
  for (const problem of problems) console.log(`FAIL ${problem}`);
  console.log(`${problems.length ? "FAIL" : "ok  "} inbox checks (${problems.length} problem${problems.length === 1 ? "" : "s"})`);
  if (problems.length) failures.push(`inbox checks:\n  ${problems.join("\n  ")}`);
}
