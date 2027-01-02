/**
 * Agent conversations in a real browser, over the product's own functions (./build.mjs): nothing here is a drawn answer. The
 * owner types in the real chat, the agents' work runs through the real runtime with the model stood in for, and the screens
 * read the product's own queries again as it changes.
 *
 *   PLAYWRIGHT_CHROMIUM=/opt/pw-browsers/chromium node tests/collab/run.mjs [screenshot-directory] [name-pattern]
 *
 * What it covers: the regular-clean question from the owner's words to one supported answer, by the chat and by the card; a
 * changed schedule changing the answer; the shortage, the recovery and the shared objective; private chats kept private; the
 * filters, the address and Back; answering, noting, pausing and cancelling by keyboard; the settings switch; a phone. What it
 * can't: sign-in, Next.js routing and a real model or provider.
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { startSandbox } from "./build.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, "../../package.json"));
const { chromium } = require("playwright");

const shots = process.argv[2];
const only = process.argv[3] ? new RegExp(process.argv[3], "i") : null;
if (shots) mkdirSync(shots, { recursive: true });

const sandbox = await startSandbox({ live: false });
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const results = [];
const failures = [];
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const slug = (text) => text.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();

const truthy = (value, what) => {
  if (!value) throw new Error(what);
};
const same = (actual, expected, what) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

/** One story: its scene is made afresh, then `run` drives as many pages as it needs. */
async function check(name, scene, run) {
  if (only && !only.test(name)) return;
  const opened = [];
  const errors = [];
  const made = await sandbox.post("/scene", { scene, live: false });
  const page = async ({ as = "owner", viewport = DESKTOP, touch = false } = {}) => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, hasTouch: touch, isMobile: touch, reducedMotion: "reduce" });
    const tab = await context.newPage();
    await tab.addInitScript((who) => {
      window.__bare = true;
      window.__as = who;
    }, as);
    tab.on("pageerror", (error) => errors.push(String(error)));
    tab.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    opened.push(tab);
    return tab;
  };
  const tools = {
    page,
    ids: made.ids,
    /** Lets the agents' due work run, then waits until the page has read the result. */
    settle: async (tab, ms) => {
      await sandbox.post("/settle", ms ? { ms } : {});
      if (tab) await tab.waitForTimeout(700);
      if (tab) await tab.waitForFunction(() => window.__pendingQueries?.() === 0);
    },
    event: (event) => sandbox.post("/event", { event }),
    open: async (tab, where) => {
      await tab.goto(`${sandbox.base}${where}`);
      await tab.locator("#root main").locator("h1:visible, h2:visible, textarea:visible").first().waitFor();
      await tab.waitForTimeout(600);
      await tab.waitForFunction(() => window.__pendingQueries?.() === 0);
    },
    shot: async (tab, title, options = {}) => {
      if (shots) await tab.screenshot({ path: path.join(shots, `${title}.png`), ...options });
    },
  };
  try {
    await run(tools);
    if (errors.length) throw new Error(`The page reported errors:\n${errors.slice(0, 5).join("\n")}`);
    results.push(`ok   ${name}`);
  } catch (error) {
    results.push(`FAIL ${name}`);
    failures.push(`${name}\n  ${String(error?.message ?? error).split("\n").join("\n  ")}`);
    if (shots) for (const [index, tab] of opened.entries()) await tab.screenshot({ path: path.join(shots, `fail-${slug(name)}-${index}.png`), fullPage: true }).catch(() => undefined);
  }
  for (const tab of opened) await tab.context().close();
}

const ASKS = "Can we take a three-hour clean every Friday at 9 AM in Baltimore for the next eight weeks? If Friday is unreliable, find a better day. Don’t contact the customer or book anything yet.";
const ANSWERS = "Two cleaners. Keep the same lead if possible.";
const QUESTION = "Does this clean need one cleaner or two?";
const FINAL = "Thursday at 9 AM is the stronger option. A crew of 2 is free on 8 of 8 Thursdays and 6 of 8 Fridays. No slots have been reserved. Would you like a draft proposal?";

/** What a person must never be shown: a prompt, a tool's own data, an id written for a model. */
const PRIVATE = /requestId|You are (Sales|Dispatch)|toolCalls|"status":|inputSchema|<said|system prompt/i;
const visible = (tab) => tab.locator("body").innerText();
const quiet = async (tab, what) => {
  const text = await visible(tab);
  const found = PRIVATE.exec(text);
  truthy(!found, `${what} shows "${found?.[0]}", which is written for a model`);
};
const noSidewaysScroll = async (tab, what) => {
  const wide = await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  truthy(wide <= 1, `${what} scrolls sideways by ${wide}px`);
};
const say = async (tab, text) => {
  const box = tab.getByRole("textbox", { name: /message/i }).or(tab.locator("textarea[placeholder^='Message'], textarea[placeholder^='Add to']")).first();
  await box.fill(text);
  await box.press("Enter");
};
const card = (tab) => tab.getByRole("region", { name: "Agent conversation", exact: true });
const conversations = (tab) => tab.locator("button[data-conversation]");

await check("The owner asks Sales once, answers one question in the chat and gets one supported answer", "recurring", async ({ page, settle, open, shot }) => {
  const tab = await page();
  await open(tab, "/app/chat?to=sales");
  await say(tab, ASKS);
  await settle(tab);
  // One question, in the chat it came from, with the limits kept.
  await card(tab).getByText(QUESTION).waitFor();
  same(await tab.getByText(QUESTION).count(), 1, "the question's copies in the chat");
  await shot(tab, "01-sales-chat-question");
  await say(tab, ANSWERS);
  await settle(tab);
  await tab.getByText(FINAL).first().waitFor();
  same(await tab.getByText(FINAL).count(), 1, "the answer's copies in the chat");
  same(await card(tab).count(), 1, "the cards in the chat");
  await card(tab).getByRole("button", { name: /Agent conversation/ }).click();
  await card(tab).getByText("Checked against records").waitFor();
  await quiet(tab, "the chat");
  await card(tab).scrollIntoViewIfNeeded();
  await shot(tab, "02-sales-chat-answer");

  await card(tab).getByRole("link", { name: "Open the agent conversation" }).click();
  const detail = tab.getByRole("complementary", { name: "Agent conversation" });
  await detail.getByRole("region", { name: "Outcome and next step" }).getByText(FINAL).waitFor();
  for (const limit of ["No contact yet", "No booking yet"]) await detail.getByText(limit).waitFor();
  // The figures, and under them the dates they were counted from.
  await detail.getByText("Fridays fully covered").first().waitFor();
  await detail.getByText("6 of 8", { exact: true }).first().waitFor();
  await detail.locator("summary", { hasText: "Fridays at 9:00 AM" }).click();
  same(await detail.getByText("Devon: said they cannot work that day").count(), 2, "the Friday conflicts");
  for (const rests of await detail.locator("summary", { hasText: "What this rests on" }).all()) await rests.click();
  await detail.getByText("Checked record").first().waitFor();
  await quiet(tab, "the conversation");
  await noSidewaysScroll(tab, "the conversation");
  await shot(tab, "03-conversation-detail");
  await detail.locator("summary", { hasText: "Fridays at 9:00 AM" }).scrollIntoViewIfNeeded();
  await shot(tab, "04-conversation-dates");
});

await check("Another schedule gives another recommendation", "recurring", async ({ page, settle, open, event }) => {
  await event("devon-away-thursdays");
  const tab = await page();
  await open(tab, "/app/chat?to=sales");
  await say(tab, ASKS);
  await settle(tab);
  await say(tab, ANSWERS);
  await settle(tab);
  await tab.getByText("Friday at 9 AM is the stronger option. A crew of 2 is free on 6 of 8 Fridays and 5 of 8 Thursdays.").first().waitFor();
});

await check("On a phone: from Needs you to the question, the answer, and back to the same place", "recurring", async ({ page, settle, open, shot }) => {
  const tab = await page({ viewport: PHONE, touch: true });
  await open(tab, "/app/chat?to=sales");
  await say(tab, ASKS);
  await settle(tab);
  await card(tab).getByText(QUESTION).waitFor();
  await noSidewaysScroll(tab, "the chat on a phone");
  await shot(tab, "05-phone-chat-question");
  await open(tab, "/app/agents/conversations?view=needs_you");
  same(await conversations(tab).count(), 1, "the rows that need the owner");
  await shot(tab, "06-phone-list");
  await conversations(tab).first().click();
  const detail = tab.getByTestId("record-sheet");
  await detail.getByText(QUESTION).first().waitFor();
  // The whole screen is the conversation: the list is under it and out of reach.
  await tab.waitForTimeout(400);
  const over = await detail.boundingBox();
  same([over.x, over.y, over.width, over.height], [0, 0, tab.viewportSize().width, tab.viewportSize().height], "what the conversation covers on a phone");
  await noSidewaysScroll(tab, "the conversation on a phone");
  await shot(tab, "07-phone-question");
  await detail.getByRole("textbox", { name: "Your answer" }).fill(ANSWERS);
  await detail.getByRole("button", { name: "Send answer" }).click();
  await settle(tab);
  await detail.getByText(FINAL).first().waitFor();
  await shot(tab, "08-phone-answer");
  const tall = await detail.getByRole("button", { name: "Agent conversations" }).evaluate((node) => node.getBoundingClientRect().height);
  truthy(tall >= 44, `the way back is ${tall}px tall`);
  await detail.getByRole("button", { name: "Agent conversations" }).click();
  await tab.getByRole("tablist", { name: "Conversations to show" }).waitFor();
  truthy(!new URL(tab.url()).searchParams.has("open"), "closing left the conversation in the address");
  // The browser's own Back opens and closes it too.
  await tab.getByRole("tab", { name: /^Resolved/ }).click();
  await conversations(tab).first().click();
  await detail.waitFor();
  await tab.goBack();
  await conversations(tab).first().waitFor();
});

await check("By keyboard: open it, add a note, pause, resume and cancel, with what that stops", "recurring", async ({ page, settle, open, shot }) => {
  const tab = await page();
  await open(tab, "/app/chat?to=sales");
  await say(tab, ASKS);
  await settle(tab);
  await open(tab, "/app/agents/conversations");
  await conversations(tab).first().focus();
  await tab.keyboard.press("Enter");
  const detail = tab.getByRole("complementary", { name: "Agent conversation" });
  await detail.getByText(QUESTION).first().waitFor();
  const note = detail.getByRole("textbox", { name: "Add a note for the agents" });
  await note.focus();
  await tab.keyboard.type("They also have a dog.");
  await tab.keyboard.press("Tab");
  await tab.keyboard.press("Enter");
  await detail.getByText("Added. The agents read it with the answers.").waitFor();
  await detail.getByText("They also have a dog.").waitFor();
  await detail.getByRole("button", { name: "Pause", exact: true }).press("Enter");
  await detail.getByText("Paused. Nothing goes on until someone resumes it, and the time left is kept.").waitFor();
  await detail.getByRole("button", { name: "Resume", exact: true }).press("Enter");
  await detail.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await detail.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  const dialog = tab.getByRole("alertdialog");
  await dialog.getByText("1 open question, and any answer still on its way").waitFor();
  await dialog.getByText("Nothing. No agent has sent, booked or changed anything here.").waitFor();
  await shot(tab, "09-cancel");
  // Escape backs out and changes nothing.
  await tab.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await detail.getByText(QUESTION).first().waitFor();
  await detail.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await dialog.getByRole("button", { name: "Cancel the conversation" }).click();
  await detail.getByText("Cancelled. No agent goes on with it.").waitFor();
  await settle(tab, 3 * 24 * 60 * 60_000);
  await open(tab, "/app/agents/conversations?view=resolved");
  await tab.getByText("Cancelled").first().waitFor();
});

await check("A private chat's conversation is nobody else's, by the list, a search, the address or a count", "recurring", async ({ page, settle, open }) => {
  const mine = await page({ as: "manager" });
  await open(mine, "/app/chat?to=sales");
  await say(mine, ASKS);
  await settle(mine);
  await open(mine, "/app/agents/conversations");
  const id = await conversations(mine).first().getAttribute("data-conversation");
  const other = await page({ as: "office" });
  await open(other, `/app/agents/conversations?open=${id}&q=Friday`);
  await other.getByText("This conversation can’t be opened").waitFor();
  same(await conversations(other).count(), 0, "rows shown to someone else");
  truthy(!(await visible(other)).includes("Baltimore"), "the question's words are shown to someone else");
  await open(other, "/app/agents/conversations");
  same(await other.getByRole("tab", { name: /^Needs you/ }).innerText().then((text) => text.replace(/\s+/g, " ")), "Needs you 0", "someone else's count");
  // The Owner sees it, and whose it is, as everywhere else in Activity.
  const owner = await page();
  await open(owner, "/app/agents/conversations");
  await owner.getByText("manager-m’s chat").waitFor();
});

await check("The filters narrow the list, stay in the address and clear", "recurring", async ({ page, settle, open, ids }) => {
  const tab = await page();
  await open(tab, "/app/chat?to=sales");
  await say(tab, ASKS);
  await settle(tab);
  await open(tab, `/app/agents/conversations?record=customers:${ids.customerId}`);
  same(await conversations(tab).count(), 1, "conversations about the client");
  await tab.getByRole("searchbox", { name: "Search agent conversations" }).fill("window washing");
  await tab.getByText("Nothing matches").waitFor();
  await tab.getByRole("button", { name: "Clear the search and filters" }).click();
  await conversations(tab).first().waitFor();
  await tab.getByRole("combobox", { name: "Agent" }).click();
  await tab.getByRole("option", { name: "Marketing" }).click();
  await tab.getByText("Nothing matches").waitFor();
  await tab.getByRole("button", { name: "Clear filters" }).click();
  await tab.getByRole("tab", { name: /^Needs you/ }).click();
  same(new URL(tab.url()).searchParams.get("view"), "needs_you", "the view in the address");
  await conversations(tab).first().waitFor();
  await tab.getByRole("tab", { name: /^Active/ }).click();
  await tab.getByText("No agents are working together right now").waitFor();
});

await check("The client's page shows the same conversation, once", "recurring", async ({ page, settle, open, ids, shot }) => {
  const tab = await page();
  await open(tab, "/app/chat?to=sales");
  await say(tab, ASKS);
  await settle(tab);
  await open(tab, `/app/clients?open=${ids.customerId}`);
  const section = tab.getByRole("region", { name: "Agent conversations", exact: true });
  await section.scrollIntoViewIfNeeded();
  same(await section.locator("[data-conversation]").count(), 1, "conversations on the client");
  await shot(tab, "10-client");
  await section.locator("[data-conversation]").click();
  await tab.getByRole("complementary", { name: "Agent conversation" }).getByText(QUESTION).first().waitFor();
});

await check("The Owner switches it off and on: questions are kept, and the page says why nothing moves", "recurring", async ({ page, settle, open, shot }) => {
  const tab = await page();
  await open(tab, "/app/chat?to=sales");
  await say(tab, ASKS);
  await settle(tab);
  await open(tab, "/app/settings/agents");
  const section = tab.getByRole("region", { name: "Agents working together" });
  await section.scrollIntoViewIfNeeded();
  await shot(tab, "11-settings");
  await section.getByRole("switch", { name: "Let agents ask each other" }).click();
  await section.getByText("Agents work alone.").waitFor();
  await open(tab, "/app/agents/conversations");
  await tab.getByText("The Owner has switched off agents working together.").first().waitFor();
  same(await conversations(tab).count(), 1, "the kept question");
  const manager = await page({ as: "manager" });
  await open(manager, "/app/settings/agents");
  await manager.getByRole("region", { name: "Agents working together" }).getByText("Only the company’s Owner can change these.").waitFor();
  await open(tab, "/app/settings/agents");
  await section.getByRole("switch", { name: "Let agents ask each other" }).click();
  await settle(tab);
  await open(tab, "/app/agents/conversations");
  truthy(!(await visible(tab)).includes("switched off"), "the page still says it is off");
});

await check("A shortage: 38 hours, ready time apart from later, one recount, and closed when others fill it", "staffing", async ({ page, settle, open, event, shot }) => {
  const tab = await page();
  await settle();
  await open(tab, "/app/agents/conversations");
  await conversations(tab).first().click();
  const detail = tab.getByRole("complementary", { name: "Agent conversation" });
  await detail.getByText(/38 labor hours in the next 14 days have nobody to work them/).first().waitFor();
  await detail.getByText(/3 people are onboarding; 2 said when they work, 16 hours a week between them/).first().waitFor();
  await detail.getByText(/a number of hires can't be worked out/).first().waitFor();
  await shot(tab, "12-staffing");
  await event("one-ready");
  await settle(tab, 5 * 60_000);
  await detail.getByText("Ann can be offered work now.").waitFor();
  await detail.getByText(/Checked again: 20 labor hours .* It was 38\./).first().waitFor();
  await event("gap-filled");
  await settle(tab, 5 * 60_000);
  await detail.getByRole("region", { name: "Outcome and next step" }).getByText("A later capacity check shows no short day.").waitFor();
  await shot(tab, "13-staffing-closed");
  await quiet(tab, "the shortage");
});

await check("A recovery: the report, the record, the promise and three separate milestones", "recovery", async ({ page, settle, open, event, ids, shot }) => {
  const tab = await page();
  await open(tab, "/app/agents/conversations");
  await conversations(tab).first().click();
  const detail = tab.getByRole("complementary", { name: "Agent conversation" });
  await detail.getByText(/The customer reported a problem/).first().waitFor();
  const milestones = detail.getByRole("region", { name: "What the recovery still needs" });
  same(await milestones.getByText("· Not yet").count(), 3, "milestones still open");
  await event("book-correction");
  await settle(tab, 1000);
  await detail.getByText(/A correction visit is on the schedule/).first().waitFor();
  await detail.getByText(/was marked skipped/).first().waitFor();
  await shot(tab, "14-recovery");
  await event("crew-done");
  await settle(tab, 1000);
  same(await milestones.getByText("· Done").count(), 2, "milestones done after the visit and its review");
  same(await milestones.getByText("· Not yet").count(), 1, "the customer's own answer is still open");
  await shot(tab, "15-recovery-reviewed");
  const phone = await page({ viewport: PHONE, touch: true });
  await open(phone, `/app/live`);
  await phone.getByRole("tab", { name: "Activity" }).or(phone.getByRole("button", { name: "Activity" })).first().click();
  await phone.getByRole("region", { name: "Agent conversations", exact: true }).locator("[data-conversation]").first().waitFor();
  await noSidewaysScroll(phone, "the visit on a phone");
  await shot(phone, "16-phone-visit");
  await event("customer-confirms");
  await settle(tab, 1000);
  await detail.getByText("The customer confirmed it is put right, and the case is closed.").first().waitFor();
  await quiet(tab, "the recovery");
  truthy(ids.customerId, "the scene has its client");
});

await check("One objective, six agents: one card with what is missing and where they disagree", "objective", async ({ page, settle, open, ids, shot }) => {
  const tab = await page();
  await open(tab, "/app/chat");
  await say(tab, "Can we add $10,000 in monthly recurring revenue over 90 days without lowering service quality? Don't contact anyone or spend anything.");
  await settle(tab, 30 * 60_000);
  await card(tab).getByText(/They don't agree on/).waitFor();
  await card(tab).getByText(/Nothing was started, sent, published or spent\./).waitFor();
  await card(tab).scrollIntoViewIfNeeded();
  await shot(tab, "17-selestial-card");
  await card(tab).getByRole("link", { name: "Open the agent conversation" }).click();
  const detail = tab.getByRole("complementary", { name: "Agent conversation" });
  await detail.getByText(/Not answered: Marketing\./).first().waitFor();
  await detail.getByText(/They don't agree on weekly clients we can add \(Sales says 20, Dispatch says 8\)/).first().waitFor();
  await shot(tab, "18-objective-conversation");
  await quiet(tab, "the objective's conversation");
  await open(tab, `/app/objectives/${ids.objectiveId}`);
  const section = tab.getByRole("region", { name: "Agent conversations", exact: true });
  await section.scrollIntoViewIfNeeded();
  same(await section.locator("[data-conversation]").count(), 1, "conversations on the objective");
  await shot(tab, "19-objective-page");
});

await browser.close();
await sandbox.stop();
console.log(results.join("\n"));
if (failures.length) {
  console.error(`\n${failures.length} failed:\n\n${failures.join("\n\n")}`);
  process.exit(1);
}
console.log(`\n${results.length} browser checks passed.`);
process.exit(0);
