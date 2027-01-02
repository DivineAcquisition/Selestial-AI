/**
 * One Chat for the whole team, in a browser, over the app's real server functions and records (docs/chat/03-one-chat.md).
 * The models are scripted, and nothing outside this machine can be reached: what is checked is that a person can start and
 * resume every conversation in one place, always sees who a message is for, and never sends, repeats or loses one by
 * moving around.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { MutationCtx } from "../../convex/_generated/server";
import { feedThread } from "../../convex/agents/chat/feed";
import { resetMockAgentLLM } from "../../convex/agents/runtime/providers/mock";
import { setTestTools } from "../../convex/agents/runtime/registry";
import { defineTool } from "../../convex/agents/runtime/tool";
import { mockChat } from "../../convex/lib/chat/model";
import { setPermission } from "../../convex/lib/compliance/permissions";
import type { Agent } from "../../convex/lib/statuses";
import { addMember, company, dispatchPlace, readyMessaging } from "../harness";
import { newOwner, sync, type Owner } from "../onboardingHarness";
import { billing } from "../setupBilling";
import { begin, shot, sound, type Journey } from "./journey";

const DAY = 86_400_000;

describe("one Chat for the whole team", () => {
  let j: Journey;
  let owner: Owner;
  let release: (() => void) | null = null;

  beforeEach(async () => {
    j = await begin();
    vi.stubEnv("CHAT_MODEL", "mock");
    vi.stubEnv("AGENT_LLM_PROVIDER", "mock");
    mockChat.script = [];
    mockChat.onRespond = null;
    resetMockAgentLLM();
    owner = await established("owner-a", "Harbor Home Cleaning");
  });
  afterEach(async () => {
    release?.();
    release = null;
    mockChat.onRespond = null;
    setTestTools("recruiter", null);
    await j.close();
  });

  /** A company at work: a plan with every agent, no setup left to do. */
  async function established(subject: string, name: string, plan: "expand" | "recruiter" = "expand") {
    const made = await newOwner(j.t, { subject, name, plan: "operate" });
    billing.seed(made.companyId, { plan: plan as never, grant: 1000, cardOnFile: true });
    await sync(j.t, made.companyId);
    await j.t.run(async (ctx) => {
      for (const row of await ctx.db.query("companySetups").collect()) if (row.companyId === made.companyId) await ctx.db.delete(row._id);
      await ctx.db.patch(made.companyId, { plan });
    });
    return made;
  }
  const member = (companyId: Id<"companies">, subject: string) => j.t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).collect()).find((row) => row.email === `${subject}@example.com`)!._id);
  const count = (table: "agentThreads" | "agentRuns" | "conversations" | "chatRuns" | "agentThreadMessages" | "chatMessages") => j.t.run(async (ctx) => (await ctx.db.query(table).collect()).length);
  const sends = () => j.bridge.calls.filter((call) => /:send$|:retry$|:openFeed$/.test(call.name)).length;
  const settle = () => j.t.finishInProgressScheduledFunctions();
  async function thread(agent: Agent, title: string, lastAt: number, extra: object = {}) {
    const memberId = await member(owner.companyId, "owner-a");
    return j.t.run((ctx) => ctx.db.insert("agentThreads", { companyId: owner.companyId, memberId, agent, kind: "chat", title, lastAt, preview: "Done.", createdAt: lastAt, ...extra }));
  }

  const box = (page: Page) => page.locator("[data-chat-composer] textarea");
  const to = (page: Page) => page.locator("[data-recipient]");
  const row = (page: Page, title: string) => page.locator("[data-conversation]").filter({ hasText: title });
  const sendButton = (page: Page) => page.getByRole("button", { name: /^Send to / });
  async function pick(page: Page, name: string) {
    await to(page).click();
    await page.locator("[data-recipient-picker]").getByRole("button", { name: new RegExp(`^${name}`) }).click();
  }

  it("hands work to Dispatch, goes there, answers, and comes back to the same two conversations", async () => {
    mockChat.script = [{ toolCalls: [{ name: "hand_to_agent", input: { agent: "dispatch", task: "Find cover for Friday morning." } }] }, { text: "Dispatch is looking for cover." }];
    resetMockAgentLLM([{ text: "Maria can take Friday morning." }, { text: "She starts at nine." }]);
    const { page } = await j.open("owner-a");
    await page.goto("/app/chat");
    await page.getByRole("heading", { name: "What can we work on?" }).waitFor({ timeout: 20_000 });
    expect(await to(page).getAttribute("data-recipient")).toBe("selestial");
    await box(page).fill("Get Friday covered");
    await box(page).press("Enter");
    await page.waitForURL(/\/app\/chat\/[a-z0-9;]+$/i);
    const general = new URL(page.url()).pathname;
    const card = page.locator("[data-handoff]");
    await card.waitFor({ timeout: 15_000 });
    await page.getByText("Maria can take Friday morning.").first().waitFor();
    await shot(page, "chat-handoff-1440-light", false);
    const before = { threads: await count("agentThreads"), runs: await count("agentRuns"), sent: sends() };
    expect(before).toEqual({ threads: 1, runs: 1, sent: 1 });

    await card.click();
    await page.waitForURL(/\/app\/chat\/agent\//);
    const agentUrl = new URL(page.url()).pathname;
    await page.locator('[data-identity="dispatch"]').waitFor();
    expect(await to(page).getAttribute("data-recipient")).toBe("dispatch");
    // Going there asked for nothing and made nothing.
    expect({ threads: await count("agentThreads"), runs: await count("agentRuns"), sent: sends() }).toEqual(before);
    await box(page).fill("What time does she start?");
    await box(page).press("Enter");
    await page.getByText("She starts at nine.").waitFor({ timeout: 15_000 });
    await page.locator("[data-handoff-return]").click();
    await page.waitForURL((url) => url.pathname === general);
    await page.getByText("Dispatch is looking for cover.").waitFor();
    // The same conversation, from the list this time.
    await page.locator('[data-conversation^="agent:"] a').click();
    await page.waitForURL((url) => url.pathname === agentUrl);
    await page.getByText("She starts at nine.").waitFor();
    expect({ threads: await count("agentThreads"), runs: await count("agentRuns"), conversations: await count("conversations"), sent: sends() }).toEqual({ threads: 1, runs: 2, conversations: 1, sent: 2 });
    // Back retraces it.
    await page.goBack();
    await page.waitForURL((url) => url.pathname === general);
    await sound(page, "Chat after a handoff");
    expect(j.problems).toEqual([]);
  });

  it("starts a second topic with Dispatch from a job, leaves the job out, and keeps the two apart", async () => {
    const { propertyId, customerId } = await dispatchPlace(owner.as, owner.companyId);
    const jobId = await j.t.run((ctx) => ctx.db.insert("jobs", { companyId: owner.companyId, customerId, propertyId, serviceType: "Standard clean", scope: "Whole home", startsAt: Date.now() + DAY, endsAt: Date.now() + DAY + 2 * 3_600_000, status: "scheduled", requiredSkills: [], createdAt: Date.now() } as never));
    const first = await thread("dispatch", "Friday crew coverage", Date.now() - 60_000);
    await j.t.run(async (ctx) => {
      const by = (await ctx.db.query("members").collect()).find((entry) => entry.companyId === owner.companyId)!._id;
      await ctx.db.insert("agentThreadMessages", { companyId: owner.companyId, threadId: first, role: "user", memberId: by, text: "Who covers Friday?", createdAt: Date.now() - 60_000 });
    });
    resetMockAgentLLM([{ text: "Two cleaners are free on Monday." }]);
    const { page } = await j.open("owner-a");
    await page.goto(`/app/agents/dispatch/dispatch-board?open=job:${jobId}`);
    const ask = page.getByRole("link", { name: "Ask Dispatch" }).first();
    await ask.waitFor({ timeout: 20_000 });
    await ask.click();
    await page.waitForURL(/\/app\/chat\?/);
    expect(await to(page).getAttribute("data-recipient")).toBe("dispatch");
    const chip = page.locator(`[data-about="jobs:${jobId}"]`);
    await chip.waitFor();
    expect(await chip.innerText()).toMatch(/visit on/i);
    await page.locator("[data-chat-return]").waitFor();
    // A topic to go on with is offered, never opened for the person.
    await page.getByRole("region", { name: "Recent conversations with Dispatch" }).getByRole("link", { name: /Friday crew coverage/ }).waitFor();
    expect(sends()).toBe(0);
    await chip.getByRole("button").click();
    await chip.waitFor({ state: "detached" });
    expect(new URL(page.url()).searchParams.getAll("about")).toEqual([]);
    await box(page).fill("Who is free on Monday?");
    await sendButton(page).click();
    await page.getByText("Two cleaners are free on Monday.").waitFor({ timeout: 15_000 });
    const second = new URL(page.url()).pathname;
    const sent = await j.t.run(async (ctx) => (await ctx.db.query("agentThreadMessages").collect()).find((entry) => entry.text === "Who is free on Monday?")!);
    expect(sent.contextRefs).toBeUndefined();
    expect(sent.threadId).not.toBe(first);

    // Search, pin, rename, reload.
    const search = page.getByRole("searchbox", { name: "Search by topic or agent" });
    await search.fill("friday");
    await expect.poll(() => page.locator("[data-conversation]").count()).toBe(1);
    await search.fill("dispatch");
    await expect.poll(() => page.locator("[data-conversation]").count()).toBe(2);
    await search.fill("");
    await page.getByRole("button", { name: "Pin", exact: true }).click();
    await page.getByRole("heading", { name: "Pinned" }).waitFor();
    await page.locator("header").getByRole("button", { name: /^Options for Who is free/ }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await page.getByLabel("Topic", { exact: true }).fill("Monday staffing");
    await page.getByRole("button", { name: "Save" }).click();
    await page.getByRole("heading", { level: 1, name: "Monday staffing" }).waitFor();
    await page.reload();
    await page.getByRole("heading", { level: 1, name: "Monday staffing" }).waitFor({ timeout: 20_000 });
    expect(new URL(page.url()).pathname).toBe(second);
    for (const title of ["Monday staffing", "Friday crew coverage"]) expect(await row(page, title).innerText()).toContain("Dispatch");
    await row(page, "Friday crew coverage").getByRole("link").click();
    await page.getByText("Who covers Friday?").waitFor();
    expect(await page.getByText("Who is free on Monday?").count()).toBe(0);
    await row(page, "Monday staffing").getByRole("link").click();
    await page.getByText("Two cleaners are free on Monday.").waitFor();
    expect(await page.getByText("Who covers Friday?").count()).toBe(0);
    expect(j.problems).toEqual([]);
  });

  /** Marketing asked about results, answered from two campaigns on record. */
  async function marketing() {
    await j.t.run(async (ctx) => {
      const by = (await ctx.db.query("members").collect()).find((entry) => entry.companyId === owner.companyId)!._id;
      for (const [name, code, cents] of [["Spring deep cleans", "spring", 24_000], ["Move-out offer", "moveout", 0]] as const) {
        const campaignId = await ctx.db.insert("marketingCampaigns", { companyId: owner.companyId, name, channel: "google_search", trackingCode: code, state: "launched", launch: { at: Date.now() - 20 * DAY, by, version: 0, externalAdSetIds: [], externalAdIds: [] }, platform: { status: "active", source: "google" }, createdAt: Date.now(), updatedAt: Date.now() } as never);
        if (cents) await ctx.db.insert("marketingResults", { companyId: owner.companyId, campaignId, source: "manual", day: new Date(Date.now() - 3 * DAY).toISOString().slice(0, 10), spendCents: cents, impressions: 900, clicks: 60, platformLeads: 4, updatedAt: Date.now() } as never);
      }
    });
    resetMockAgentLLM([{ toolCalls: [{ name: "read_campaign_results", input: {} }] }, { text: "Neither campaign has a booked job matched to it yet. Spring deep cleans has $240.00 of reported spend; nobody has reported spend for Move-out offer." }, { text: "It started twenty days ago." }]);
    const { threadId } = await owner.as.mutation(api.agentChat.send, { companyId: owner.companyId, agent: "marketing", text: "How are our campaigns doing?" });
    await expect.poll(async () => (await j.t.run((ctx) => ctx.db.query("agentRuns").collect())).at(-1)?.status, { timeout: 15_000 }).toBe("done");
    await owner.as.mutation(api.agentChat.rename, { companyId: owner.companyId, threadId, title: "Campaign results so far" });
    return threadId;
  }
  /** Uploads go to this machine instead of a storage service, into the same records. `fail` drops the next one. */
  async function uploads(page: Page) {
    const state = { fail: false };
    await page.route(/\/api\/storage\/upload/, async (route) => {
      if (state.fail) {
        state.fail = false;
        return route.abort("connectionreset");
      }
      const body = route.request().postDataBuffer() ?? Buffer.from("");
      const type = route.request().headers()["content-type"] ?? "text/plain";
      const storageId = await j.t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array(body)], { type })));
      await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ storageId }) });
    });
    return state;
  }
  const note = (name: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(`${name}\n`) });

  it("shows Marketing's results with their dates, source and totals, and keeps drafts and files with whoever they are for", async () => {
    const threadId = await marketing();
    const { page } = await j.open("owner-a");
    await uploads(page);
    await page.goto(`/app/chat/agent/${threadId}`);
    const table = page.getByRole("region", { name: "Booked jobs by campaign, breakdown" });
    await table.waitFor({ timeout: 20_000 });
    const figures = await page.locator("figure").innerText();
    for (const words of ["Spring deep cleans", "Not reported", "$240.00 (1 of 2)", "Total", "tracking code", "No spend has been reported for Move-out offer"]) expect(figures).toContain(words);
    await box(page).fill("When did they start?");
    await box(page).press("Enter");
    await page.getByText("It started twenty days ago.").waitFor({ timeout: 15_000 });

    await box(page).fill("And which one should we stop?");
    await page.locator("[data-chat-composer] input[type=file]").setInputFiles(note("budget.txt"));
    await page.locator('[data-upload="ready"]').waitFor();
    await pick(page, "Recruiter");
    await page.waitForURL(/\/app\/chat\?to=recruiter/);
    await expect.poll(async () => [await box(page).inputValue(), await page.locator("[data-upload]").count()]).toEqual(["", 0]);
    await box(page).fill("Who applied this week?");
    await page.locator("[data-chat-return]").click();
    await page.waitForURL((url) => url.pathname === `/app/chat/agent/${threadId}`);
    await expect.poll(() => box(page).inputValue()).toBe("And which one should we stop?");
    expect(await page.locator("[data-upload]").innerText()).toContain("budget.txt");
    await pick(page, "Recruiter");
    await expect.poll(() => box(page).inputValue()).toBe("Who applied this week?");
    // Not sent yet, so choosing someone else takes the words along.
    await pick(page, "Sales");
    await page.waitForURL(/to=sales/);
    await expect.poll(() => to(page).getAttribute("data-recipient")).toBe("sales");
    expect(await box(page).inputValue()).toBe("Who applied this week?");
    expect(await to(page).innerText()).toContain("Sales");
    expect(await count("agentThreads")).toBe(1);
    // Nothing typed is ever in an address or in the browser's storage.
    expect(await page.evaluate(() => JSON.stringify([location.href, { ...localStorage }, { ...sessionStorage }]))).not.toContain("applied");
    expect(j.problems).toEqual([]);
  });

  it("shares an agent's updates with the managers who may read them, each with their own mark, and answers privately", async () => {
    await addMember(j.t, owner.as, owner.companyId, "manager-a", "manager");
    await addMember(j.t, owner.as, owner.companyId, "office-a", "office");
    await j.t.run(async (ctx) => {
      const feed = await feedThread(ctx as unknown as MutationCtx, owner.companyId, "recruiter");
      await ctx.db.insert("agentThreadMessages", { companyId: owner.companyId, threadId: feed, role: "agent", text: "Asked Maya for two interview times.", createdAt: Date.now() });
      await ctx.db.patch(feed, { preview: "Asked Maya for two interview times.", lastAt: Date.now() });
    });
    resetMockAgentLLM([{ text: "She prefers mornings." }]);
    const { page } = await j.open("owner-a");
    const { page: other } = await j.open("manager-a");
    const shared = (at: Page) => at.locator("[data-shared-updates]");
    await page.goto("/app/chat");
    await other.goto("/app/chat");
    await shared(page).getByText("1 new").waitFor({ timeout: 20_000 });
    await shared(other).getByText("1 new").waitFor({ timeout: 20_000 });
    await shared(page).getByRole("button", { name: /Shared updates/ }).click();
    await shared(page).getByRole("link", { name: /Recruiter updates/ }).click();
    await page.waitForURL("**/app/chat/updates/recruiter");
    await page.getByText("Asked Maya for two interview times.").waitFor();
    await page.getByText(/Shared with the Owner and Managers who work in Recruiting \(2 people\)/).waitFor();
    await shot(page, "chat-updates-1280-light", false);
    await expect.poll(() => shared(page).getByText(/new/i).count()).toBe(0);
    expect(await shared(other).getByText("1 new").count()).toBe(1);
    await box(page).fill("When can she come in?");
    await box(page).press("Enter");
    await page.waitForURL(/\/app\/chat\/agent\//);
    await page.getByText("She prefers mornings.").waitFor({ timeout: 15_000 });
    const secret = new URL(page.url()).pathname;
    await other.goto("/app/chat/updates/recruiter");
    await other.getByText("Asked Maya for two interview times.").waitFor({ timeout: 20_000 });
    expect(await other.getByText("When can she come in?").count()).toBe(0);
    expect(await other.locator("[data-conversation]").count()).toBe(0);
    // Someone else's private conversation, by its address.
    await other.goto(secret);
    await other.getByText("This conversation isn't here").waitFor({ timeout: 20_000 });

    // Office staff read no updates. A manager without Recruiting loses that agent everywhere, at once.
    const { page: office } = await j.open("office-a");
    await office.goto("/app/chat/updates/recruiter");
    await office.getByText(/hasn't posted anything yet, or its updates are for managers/).waitFor({ timeout: 20_000 });
    expect(await shared(office).count()).toBe(0);
    const managerId = await member(owner.companyId, "manager-a");
    await other.goto("/app/chat");
    await shared(other).waitFor({ timeout: 20_000 });
    await j.t.run((ctx) => ctx.db.patch(managerId, { areas: ["operations"] }));
    await shared(other).waitFor({ state: "detached" });
    await to(other).click();
    const picker = other.locator("[data-recipient-picker]");
    await picker.getByRole("button", { name: /^Dispatch/ }).waitFor();
    expect(await picker.getByText("Recruiter").count()).toBe(0);
    expect(j.problems).toEqual([]);
  });

  it("offers only who can answer: a paused agent, a plan for Recruiter alone, a deleted conversation", async () => {
    const kept = await thread("dispatch", "Friday crew coverage", Date.now());
    await j.t.run((ctx) => ctx.db.patch(owner.companyId, { pausedAgents: ["dispatch"] }));
    const { page } = await j.open("owner-a");
    await page.goto(`/app/chat/agent/${kept}`);
    await page.getByText("Dispatch is paused.").first().waitFor({ timeout: 20_000 });
    await box(page).fill("Hello?");
    expect(await sendButton(page).isDisabled()).toBe(true);
    await to(page).click();
    await page.locator("[data-recipient-picker]").getByText("Not available now").waitFor();
    expect(await page.locator("[data-recipient-picker]").getByRole("button", { name: /^Dispatch/ }).count()).toBe(0);
    await page.keyboard.press("Escape");
    // Deleting asks first, keeps the record of the work, and leaves an honest page at the old address.
    await page.locator("header").getByRole("button", { name: /^Options for Friday/ }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await page.waitForURL("**/app/chat");
    await expect.poll(() => count("agentThreads")).toBe(0);
    await page.goto(`/app/chat/agent/${kept}`);
    await page.getByText("This conversation isn't here").waitFor({ timeout: 20_000 });
    expect(await page.locator("[data-chat-composer]").count()).toBe(0);

    const small = await established("owner-r", "Birch Hiring", "recruiter");
    // Already hiring, so its guided setup is behind it.
    const smallOwner = await member(small.companyId, "owner-r");
    await j.t.run((ctx) => ctx.db.insert("hiringNeeds", { companyId: small.companyId, title: "Home cleaner", titleAliases: [], responsibilities: "", serviceTypes: [], location: "", coverageAreas: [], requiredAvailability: "", requiredSkills: [], questions: [], criteria: [], createdBy: smallOwner, status: "open", openings: 1, engagement: "employee", createdAt: Date.now() } as never));
    const { page: recruiter } = await j.open("owner-r");
    await recruiter.goto("/app/chat");
    await recruiter.getByRole("heading", { name: "What can we work on?" }).waitFor({ timeout: 20_000 });
    await expect.poll(() => to(recruiter).or(recruiter.locator("[data-chat-composer]")).first().innerText()).toContain("Recruiter");
    const names = await recruiter.getByRole("list", { name: "Message an agent" }).first().locator("button").allInnerTexts();
    expect(names).toEqual(["Recruiter"]);
    expect(j.problems).toEqual([]);
  });

  it("clears one company's conversations when the person moves to another, even while an answer is being written", async () => {
    const second = await company(j.t, "owner-a", "Alder Cleaning");
    billing.seed(second.companyId, { plan: "operate", grant: 1000, cardOnFile: true });
    await sync(j.t, second.companyId);
    await j.t.run(async (ctx) => {
      for (const entry of await ctx.db.query("companySetups").collect()) await ctx.db.delete(entry._id);
    });
    const waiting = new Promise<void>((resolve) => (release = resolve));
    mockChat.onRespond = () => waiting;
    mockChat.script = [{ text: "Harbor made $4,200 last week." }];
    const { page } = await j.open("owner-a");
    await page.goto("/app/chat");
    await page.getByRole("heading", { name: "What can we work on?" }).waitFor({ timeout: 20_000 });
    await box(page).fill("What did Harbor make last week?");
    await box(page).press("Enter");
    await page.getByText("Working on a reply…").waitFor({ timeout: 15_000 });
    await box(page).fill("And the week before at Harbor?");
    const address = page.url();
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await page.getByRole("complementary", { name: "Navigation" }).getByRole("button", { name: /Harbor Home Cleaning/ }).first().click();
    await page.getByText("Alder Cleaning").last().click();
    await page.waitForURL("**/app");
    release!();
    await settle();
    await page.goto("/app/chat");
    await page.getByRole("heading", { name: "What can we work on?" }).waitFor({ timeout: 20_000 });
    await page.getByText("Your conversations show here.").waitFor();
    expect(await box(page).inputValue()).toBe("");
    expect(await page.locator("body").innerText()).not.toContain("last week");
    // The other company's address opens nothing here.
    await page.goto(address);
    await page.getByText("This conversation isn't here").waitFor({ timeout: 20_000 });
    // What was asked is still answered, where it was asked.
    const answered = await owner.as.query(api.chat.thread, { companyId: owner.companyId, conversationId: new URL(address).pathname.split("/").at(-1)! });
    expect(JSON.stringify(answered.messages)).toContain("Harbor made $4,200 last week.");
    expect(j.problems.filter((problem) => !problem.includes("Not found"))).toEqual([]);
  });

  it("opens every address Chat had before, without making anything, and Back still works", async () => {
    const chat = await thread("sales", "Oak Street quote", Date.now());
    const { feed, conversationId } = await j.t.run(async (ctx) => {
      const by = (await ctx.db.query("members").collect()).find((entry) => entry.companyId === owner.companyId)!._id;
      const feedId = await feedThread(ctx as unknown as MutationCtx, owner.companyId, "quality");
      await ctx.db.patch(feedId, { preview: "Reviewed three visits.", lastAt: Date.now() });
      const id = await ctx.db.insert("conversations", { companyId: owner.companyId, createdBy: by, title: "Price a weekly clean", titleSource: "generated", visibility: "private", state: "completed", searchText: "Price a weekly clean", shelf: "active", messageCount: 0, createdAt: 1, updatedAt: Date.now() });
      return { feed: feedId, conversationId: id };
    });
    const before = { threads: await count("agentThreads"), conversations: await count("conversations"), runs: await count("agentRuns") };
    const { page } = await j.open("owner-a");
    for (const [from, path, query] of [
      [`/app/chat/${conversationId}`, `/app/chat/${conversationId}`, {}],
      [`/app/agents/chat?agent=sales&thread=${chat}`, `/app/chat/agent/${chat}`, {}],
      [`/app/agents/chat?agent=quality&thread=${feed}`, "/app/chat/updates/quality", {}],
      ["/app/agents/chat?agent=recruiter", "/app/chat", { to: "recruiter" }],
      ["/app/agents/chat?agent=nobody", "/app/chat", {}],
      ["/app/chats", "/app/chat", { view: "history" }],
      ["/app/chats?return=%2Fapp%2Fclients", "/app/chat", { view: "history", from: "/app/clients" }],
      [`/app/agents/quality?thread=${feed}`, "/app/chat/updates/quality", { from: "/app/agents/quality" }],
      [`/app/agents/sales?thread=${chat}`, `/app/chat/agent/${chat}`, { from: "/app/agents/sales" }],
    ] as const) {
      await page.goto(from);
      await page.waitForURL((url) => url.pathname === path, { timeout: 20_000 });
      expect(Object.fromEntries(new URL(page.url()).searchParams), from).toEqual(query);
      await page.locator("[data-chat-hub]").waitFor({ timeout: 20_000 });
    }
    // Words in an old address go to the box and leave the address.
    await page.goto("/app/clients");
    await page.getByRole("heading", { level: 1 }).waitFor({ timeout: 20_000 });
    await page.evaluate(() => history.pushState(null, "", "/app/agents/chat?agent=recruiter&draft=Hire%20two%20cleaners"));
    await page.waitForURL(/\/app\/chat\?to=recruiter$/);
    await expect.poll(() => box(page).inputValue()).toBe("Hire two cleaners");
    await page.goBack();
    await page.waitForURL("**/app/clients");
    expect({ threads: await count("agentThreads"), conversations: await count("conversations"), runs: await count("agentRuns") }).toEqual(before);
    expect(sends()).toBe(0);

    // Every way in from the rest of the app is a way to the same place, and none of them is in Chat itself.
    const launchers = page.locator("[data-chat-launcher], a[aria-label='Ask Selestial AI']");
    await expect.poll(() => launchers.count()).toBe(2);
    await page.getByRole("link", { name: "Ask Selestial AI" }).click();
    await page.waitForURL(/\/app\/chat\?from=/);
    expect(await launchers.count()).toBe(0);
    await page.getByText("You came from Clients").waitFor();
    await page.locator("[data-chat-return]").click();
    await page.waitForURL("**/app/clients");
    expect(sends()).toBe(0);
    expect(j.problems).toEqual([]);
  });

  it("lists every conversation once when many share a moment, and keeps going as they change", async () => {
    const at = Date.now() - 5 * 60_000;
    for (let i = 0; i < 40; i += 1) await thread(i % 2 ? "dispatch" : "sales", `Topic ${String(i).padStart(2, "0")}`, at);
    const by = await member(owner.companyId, "owner-a");
    await j.t.run(async (ctx) => {
      for (let i = 0; i < 40; i += 1) await ctx.db.insert("conversations", { companyId: owner.companyId, createdBy: by, title: `Question ${String(i).padStart(2, "0")}`, titleSource: "generated", visibility: "private", state: "completed", searchText: `Question ${i}`, shelf: "active", messageCount: 0, createdAt: at, updatedAt: at });
    });
    const { page } = await j.open("owner-a");
    await page.goto("/app/chat");
    const rows = page.locator("[data-conversation]");
    await expect.poll(() => rows.count(), { timeout: 20_000 }).toBe(30);
    await page.getByRole("button", { name: "Show older" }).click();
    await expect.poll(() => rows.count()).toBe(60);
    // One from the page not read yet moves to the top while two pages are open.
    await j.t.run(async (ctx) => {
      const last = (await ctx.db.query("agentThreads").collect()).find((entry) => entry.title === "Topic 00")!;
      await ctx.db.patch(last._id, { lastAt: Date.now() });
    });
    await expect.poll(() => rows.first().innerText()).toContain("Topic 00");
    await page.getByRole("button", { name: "Show older" }).click();
    await expect.poll(() => rows.count()).toBe(80);
    const keys = await rows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-conversation")));
    expect(new Set(keys).size).toBe(80);
    expect(await page.getByRole("button", { name: "Show older" }).count()).toBe(0);
    expect(j.problems).toEqual([]);
  });

  it("sends once: a double press, a lost answer, a change of page, an interrupted upload, a dropped connection", async () => {
    resetMockAgentLLM([{ text: "One visit is open." }, { text: "Rosa is free." }, { text: "Got it." }]);
    const { page, context } = await j.open("owner-a");
    const storage = await uploads(page);
    await page.goto("/app/chat?to=dispatch");
    await box(page).waitFor({ timeout: 20_000 });
    // Two quick presses.
    await box(page).fill("What is open tomorrow?");
    await sendButton(page).dblclick();
    await page.getByText("One visit is open.").waitFor({ timeout: 15_000 });
    expect([await count("agentThreads"), await count("agentRuns"), await count("agentThreadMessages")]).toEqual([1, 1, 1]);
    // It reached the server, and the answer was lost. Trying again finds it.
    j.bridge.lose = { name: "agentChat:send", when: "after" };
    await box(page).fill("Who could take it?");
    await box(page).press("Enter");
    await page.getByRole("alert").filter({ hasText: /.+/ }).first().waitFor();
    expect(await box(page).inputValue()).toBe("Who could take it?");
    await sendButton(page).click();
    await page.getByText("Rosa is free.").waitFor({ timeout: 15_000 });
    expect([await count("agentRuns"), await count("agentThreadMessages")]).toEqual([2, 2]);
    // Sent, then away and back before the server answers: still sending, never sent again.
    let open = () => undefined as void;
    j.bridge.hold.set("agentChat:send", new Promise<void>((resolve) => (open = resolve)));
    await box(page).fill("Offer it to her");
    await box(page).press("Enter");
    await page.getByRole("link", { name: "New chat" }).first().click();
    await page.getByRole("heading", { name: "What can we work on?" }).waitFor();
    await row(page, "What is open tomorrow").getByRole("link").click();
    expect(await box(page).inputValue()).toBe("Offer it to her");
    await box(page).press("Enter");
    j.bridge.hold.delete("agentChat:send");
    open();
    await page.getByText("Got it.").waitFor({ timeout: 15_000 });
    expect([await count("agentRuns"), await count("agentThreadMessages")]).toEqual([3, 3]);
    await expect.poll(() => box(page).inputValue()).toBe("");
    // An upload that breaks says so, holds the message back, and can be done again.
    storage.fail = true;
    await page.locator("[data-chat-composer] input[type=file]").setInputFiles(note("roster.txt"));
    await page.locator('[data-upload="failed"]').getByText(/interrupted/).waitFor();
    await box(page).fill("Use this roster");
    expect(await sendButton(page).isDisabled()).toBe(true);
    await page.getByRole("button", { name: "Remove roster.txt" }).click();
    await page.locator("[data-chat-composer] input[type=file]").setInputFiles(note("roster.txt"));
    await page.locator('[data-upload="ready"]').waitFor();
    expect(await sendButton(page).isDisabled()).toBe(false);
    // Offline keeps the words and says why nothing goes.
    await context.setOffline(true);
    await page.getByText("You're offline. Your message is kept here until you're back.").waitFor();
    expect(await sendButton(page).isDisabled()).toBe(true);
    await context.setOffline(false);
    await expect.poll(() => sendButton(page).isDisabled()).toBe(false);
    // An input method still choosing characters doesn't send.
    await box(page).evaluate((node) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true })));
    await box(page).press("Shift+Enter");
    expect(await box(page).inputValue()).toBe("Use this roster\n");
    expect(await count("agentRuns")).toBe(3);
    expect(j.problems.filter((problem) => !/storage\/upload/.test(problem))).toEqual([]);
  });

  const SEND = defineTool({
    name: "t_send",
    agent: "recruiter",
    description: "Send a message",
    risk: "external_send",
    action: "recruiter.reply_inquiry",
    input: { type: "object", properties: { to: { type: "string" }, body: { type: "string" } } },
    async review(_ctx, input) {
      return { summary: `Email Maya: ${input.body}`, recipient: String(input.to), recipientOnRecord: true };
    },
    async execute() {
      return { ok: true, summary: "Sent" };
    },
  });
  /** Recruiter, asked to write to an applicant, puts the message to the person first. */
  async function decision() {
    setTestTools("recruiter", [SEND]);
    await readyMessaging(j.t, owner.companyId);
    await j.t.run(async (ctx) => {
      const id = await ctx.db.insert("applicants", { companyId: owner.companyId, name: "Maya", email: "maya@example.com", createdAt: Date.now() });
      await setPermission(ctx as unknown as MutationCtx, { companyId: owner.companyId, recipient: { kind: "applicant", id }, channel: "email", category: "recruiting", status: "granted", source: "job_application", evidence: "Applied.", recordedBy: { kind: "system" }, at: Date.now(), actor: { kind: "system" } });
    });
    resetMockAgentLLM([{ toolCalls: [{ name: "t_send", input: { to: "maya@example.com", body: "Could you come in Thursday at 10 or 2?" } }] }, { text: "I couldn't send it." }]);
    const { threadId } = await owner.as.mutation(api.agentChat.send, { companyId: owner.companyId, agent: "recruiter", text: "Ask Maya for an interview" });
    await expect.poll(async () => (await owner.as.query(api.agentChat.thread, { companyId: owner.companyId, threadId }))!.messages[0].run?.status, { timeout: 15_000 }).toBe("waiting_approval");
    return threadId;
  }

  it("decides in the conversation, and says approved apart from done", async () => {
    const threadId = await decision();
    const { page } = await j.open("owner-a");
    await page.goto(`/app/chat/agent/${threadId}`);
    const card = page.locator("[data-approval]");
    await card.getByText("Wants your approval").waitFor({ timeout: 20_000 });
    expect(await card.innerText()).toContain("Could you come in Thursday at 10 or 2?");
    // The Owner turned that action off meanwhile: a yes now authorizes nothing, and the card says why.
    await j.t.run(async (ctx) => {
      await ctx.db.patch(owner.companyId, { pausedAgents: ["recruiter"] });
    });
    const hold = card.getByRole("button", { name: /Hold to approve/ });
    await hold.hover();
    await page.mouse.down();
    await page.waitForTimeout(1400);
    await page.mouse.up();
    await card.getByText("Approved, but it wasn't carried out").waitFor({ timeout: 15_000 });
    expect(await card.innerText()).toMatch(/paused/i);
    // Customers' texts and email are Inbox's: one arriving is never a conversation here, nor found by a search.
    const customerId = await owner.as.mutation(api.customers.create, { companyId: owner.companyId, name: "Dana Whitfield", kind: "home" });
    await j.t.run((ctx) => ctx.db.insert("messages", { companyId: owner.companyId, purpose: "payment_reminder", channel: "email", customerId, to: "dana@example.com", body: "Dana, you owe $240.00", dedupeKey: "inv-1", status: "sent", attempts: 1, queuedAt: Date.now() }));
    expect((await owner.as.query(api.chatHistory.search, { companyId: owner.companyId, query: "Dana", shelf: "active" })).rows).toEqual([]);
    await expect.poll(() => page.locator("[data-conversation]").count()).toBe(1);
    expect(j.problems).toEqual([]);
  });

  it("shows nothing of how it works inside, and carries on by itself once a step is approved", async () => {
    const inner = "k57abcdefghijklmnopqrstuvwx1234";
    mockChat.script = [
      { toolCalls: [{ name: "list_services", input: {} }, { name: "set_messaging_rules", input: { marketingPerWeek: 1 } }] },
      { toolCalls: [{ name: "create_task", input: { agent: "retention", title: "Call the Parks", nextAction: "Call", due: "2027-03-04", completionCondition: "Called" } }] },
      { text: `[Step here: Saved the messaging rules: done.]\nBoth are done. I ran \`set_messaging_rules\` (id: ${inner}) and set marketingPerWeek.\n\n\`\`\`json\n{"customerId":"${inner}","weekly_limit":1,"nextTask":"Call the Parks"}\n\`\`\`\n\nAnything else?` },
      { text: "Yes: Maria is free on Friday." },
    ];
    const { page } = await j.open("owner-a");
    await page.goto("/app/chat");
    await box(page).fill("Limit marketing texts to one a week, then remind me to call the Parks.");
    await sendButton(page).click();
    await page.getByRole("button", { name: "Approve" }).click({ timeout: 20_000 });
    // Nothing more is asked of them: the rest is done, and the answer comes.
    await page.getByText("Anything else?").waitFor({ timeout: 20_000 });
    const seen = await page.locator("main").innerText();
    expect(seen).toContain("Weekly limit: 1");
    expect(seen).toContain("Next task: Call the Parks");
    expect(seen).not.toMatch(/[a-z]_[a-z]|[{}]|```|marketingPerWeek|k57abc|Step here|technical details/);
    expect(await page.locator("main pre, main code").count()).toBe(0);
    await shot(page, "chat-nothing-inside");
    // The next thing can be asked while it is still answering, and is answered in its turn.
    let free = () => {};
    mockChat.onRespond = () => new Promise<void>((resolve) => (free = resolve));
    mockChat.script = [{ text: "Four visits on Friday." }, { text: "Maria is free on Friday." }];
    await box(page).fill("What is on for Friday?");
    await sendButton(page).click();
    await page.getByRole("button", { name: /^Stop/ }).waitFor();
    await box(page).fill("And who is free?");
    await sendButton(page).click();
    await page.getByText("And who is free?").last().waitFor();
    mockChat.onRespond = null;
    free();
    await page.getByText("Maria is free on Friday.").waitFor({ timeout: 20_000 });
    expect(await page.getByText("Four visits on Friday.").count()).toBe(1);
    expect(j.problems).toEqual([]);
  });

  it.each(["light", "dark"] as const)("is drawn as designed at every width, %s", async (theme) => {
    const threadId = await marketing();
    await owner.as.mutation(api.agentChat.setPinned, { companyId: owner.companyId, threadId, pinned: true });
    const waiting = await decision();
    await thread("dispatch", "Friday crew coverage", Date.now() - 3 * 3_600_000);
    await thread("dispatch", "Holiday schedule gaps", Date.now() - DAY);
    await thread("recruiter", "Weekend cleaner interviews", Date.now() - 3 * DAY);
    await thread("sales", "Oak Street office quote", Date.now() - 30 * DAY);
    mockChat.script = [{ toolCalls: [{ name: "hand_to_agent", input: { agent: "quality", task: "Check yesterday's photos." } }] }, { text: "Quality is checking yesterday's visits. Two still have no kitchen photo, so I asked it to say which ones." }];
    resetMockAgentLLM([{ text: "Dana's and Lee's visits have no kitchen photo." }]);
    const { conversationId } = await owner.as.mutation(api.chat.send, { companyId: owner.companyId, text: "Did yesterday's visits get their photos?", clientKey: "shots-general-1" });
    await expect.poll(async () => (await owner.as.query(api.chat.thread, { companyId: owner.companyId, conversationId: conversationId as string })).run?.status, { timeout: 15_000 }).toBe("completed");
    await settle();
    await j.t.run(async (ctx) => {
      const feed = await feedThread(ctx as unknown as MutationCtx, owner.companyId, "retention");
      await ctx.db.insert("agentThreadMessages", { companyId: owner.companyId, threadId: feed, role: "agent", text: "Two customers haven't booked in six weeks.", createdAt: Date.now() });
      await ctx.db.patch(feed, { preview: "Two customers haven't booked in six weeks.", lastAt: Date.now() });
    });
    {
      for (const width of (process.env.JOURNEY_WIDTHS ?? "320,390,768,1024,1440").split(",").map(Number)) {
        const { page, context } = await j.open("owner-a", { viewport: { width, height: width < 700 ? 780 : 900 }, ...(width < 1024 ? { hasTouch: true, isMobile: width < 700 } : {}) });
        await context.addInitScript((dark) => {
          localStorage.setItem("theme", dark);
          localStorage.setItem("selestial.theme", dark);
        }, theme);
        const at = (name: string) => shot(page, `chat-${name}-${width}-${theme}`, false);
        const dress = () => page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), theme === "dark");
        await page.goto("/app/chat");
        await page.getByRole("heading", { name: "What can we work on?" }).waitFor({ timeout: 20_000 });
        await page.getByRole("list", { name: "Message an agent" }).getByRole("button", { name: "Dispatch" }).waitFor();
        await dress();
        await sound(page, `new chat at ${width}`);
        await at("new");
        // Everywhere but Chat the top bar also has the way to ask: with every button it has, each is still on the screen.
        await page.goto("/app/clients");
        await page.getByRole("heading", { level: 1 }).waitFor();
        await page.getByRole("link", { name: "Ask Selestial AI" }).waitFor();
        await sound(page, `another page at ${width}`);
        await at("elsewhere");
        await page.goto("/app/chat");
        await page.getByRole("list", { name: "Message an agent" }).getByRole("button", { name: "Dispatch" }).waitFor();
        await dress();
        await to(page).click();
        await page.locator("[data-recipient-picker]").waitFor();
        await sound(page, `picker at ${width}`);
        await at("picker");
        await page.keyboard.press("Escape");
        await page.goto(`/app/chat/agent/${threadId}`);
        await page.locator("figure").waitFor({ timeout: 20_000 });
        await dress();
        await sound(page, `open conversation at ${width}`);
        await at("open");
        if (width < 1024) {
          await page.locator("[data-history-toggle]").click();
          await page.getByRole("dialog").getByText("Friday crew coverage").waitFor();
          await sound(page, `history at ${width}`);
          await at("history");
        }
        await page.goto(`/app/chat/${conversationId}`);
        await page.locator("[data-handoff]").waitFor({ timeout: 20_000 });
        await dress();
        await sound(page, `handoff at ${width}`);
        await at("handoff");
        await page.goto(`/app/chat/agent/${waiting}`);
        await page.locator("[data-approval=pending]").waitFor({ timeout: 20_000 });
        await dress();
        await sound(page, `decision at ${width}`);
        await at("decision");
        await context.close();
      }
    }
    expect(j.problems).toEqual([]);
  }, 600_000);
});
