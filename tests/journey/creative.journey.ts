/**
 * Creating a set in a real browser (docs/marketing/09-creative-sets.md, "Demonstration"): the product's own screens over
 * its own server functions, credits, jobs and ad renderer. OpenAI, Google, ElevenLabs and Autumn are stand-ins; the ad
 * renderer is the real one, so the finished ads are real pictures and videos. SIMULATED: nothing leaves the machine,
 * nothing is billed, no ad is made anywhere, and Bright Oak Cleaning doesn't exist.
 *
 *   JOURNEY_SHOTS=./creative-shots npx vitest run --config tests/journey/vitest.config.ts tests/journey/creative.journey.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import path from "node:path";
import type { BrowserContext, Page } from "playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { renderServer } from "../../scripts/render-worker/server.mjs";
import { allowCapabilities, brightOak, CREATIVE_ENV, creativeNetwork, setOf, type Network, type Oak } from "../creativeHarness";
import { clip, illustration, jobPhoto, localFetch, measure, voice } from "../creativeMedia";
import { addMember, person } from "../harness";
import { billing } from "../setupBilling";
import { begin, shot, SHOTS, sound, type Journey } from "./journey";

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } as const;
const STUDIO = "/app/agents/marketing/content-creative";

describe("creating a set, with simulated providers and the real renderer", () => {
  let j: Journey;
  let net: Network;
  let oak: Oak;
  let worker: Server;
  /** Renders whose plan this matches come back failed, as when the renderer breaks on one ad. */
  let breaks: ((body: string) => boolean) | null = null;

  beforeEach(async () => {
    j = await begin();
    for (const [name, value] of Object.entries(CREATIVE_ENV)) vi.stubEnv(name, value);
    worker = renderServer({ token: CREATIVE_ENV.RENDER_WORKER_TOKEN, jobs: 3, log: () => {} });
    await new Promise<void>((resolve) => worker.listen(0, "127.0.0.1", resolve));
    vi.stubEnv("RENDER_WORKER_URL", `http://127.0.0.1:${(worker.address() as { port: number }).port}`);
    const broken = new Set<string>();
    const guard = globalThis.fetch;
    net = creativeNetwork({
      worker: "pass",
      media: { picture: illustration, clip, voice },
      rest: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (!url.startsWith(process.env.RENDER_WORKER_URL!)) return guard(input, init);
        const key = url.split("/")[4];
        if (init?.method === "PUT" && typeof init.body === "string" && breaks?.(init.body)) broken.add(key);
        if (init?.method === "GET" && broken.has(key) && url.endsWith(key)) return new Response(JSON.stringify({ state: "failed", outputs: [] }), { status: 200, headers: { "content-type": "application/json" } });
        return localFetch(input, init);
      }) as typeof fetch,
    });
    net.state.google.pollsToFinish = 1;
    vi.stubGlobal("fetch", net.fetch);
    oak = await brightOak(j.t, { picture: jobPhoto, credits: 5_000 });
    await allowCapabilities(j.t, ["speech", "ad_render"]);
  });
  afterEach(async () => {
    breaks = null;
    await j.close();
    (worker as unknown as { closeAllConnections: () => void }).closeAllConnections();
    await new Promise((resolve) => worker.close(resolve));
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const bytesOf = async (storageId: Id<"_storage">) => new Uint8Array(await j.t.run(async (ctx) => (await ctx.storage.get(storageId))!.arrayBuffer()));
  /** The browser gets each stored file from the test's own storage, by the address Convex would give it. */
  async function files(context: BrowserContext) {
    await context.route(/\/api\/storage\//, async (route) => {
      const sha = decodeURIComponent(new URL(route.request().url()).pathname.split("/").slice(3).join("/"));
      const file = await j.t.run(async (ctx) => {
        const row = (await ctx.db.system.query("_storage").collect()).find((candidate) => candidate.sha256 === sha);
        const blob = row ? await ctx.storage.get(row._id) : null;
        return blob && row ? { type: row.contentType ?? "image/png", bytes: await blob.arrayBuffer() } : null;
      });
      if (!file) return route.fulfill({ status: 404 });
      return route.fulfill({ body: Buffer.from(file.bytes), contentType: file.type, headers: { "access-control-allow-origin": "*", "accept-ranges": "none" } });
    });
  }
  async function open(who: string, options: Parameters<Journey["open"]>[1] = {}) {
    const opened = await j.open(who, options);
    await files(opened.context);
    return opened;
  }
  const setId = async () => (await j.t.run((ctx) => ctx.db.query("creativeSets").order("desc").first()))!._id;
  const settled = async (id: Id<"creativeSets">) => {
    for (let round = 0; round < 480; round += 1) {
      const set = await setOf(oak, id);
      if (set.state === "ready" || set.state === "planning") return set;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`The set never finished: ${JSON.stringify((await setOf(oak, id)).items.map((item) => [item.content.title, item.state, item.problem, item.pieces]))}`);
  };
  async function heading(page: Page, name: string, timeout = 12_000) {
    try {
      await page.getByRole("heading", { name }).first().waitFor({ timeout });
    } catch {
      // What the page said instead, so a failure explains itself.
      throw new Error(`"${name}" never came up at ${page.url()}. The page says:\n${(await page.locator("body").innerText().catch(() => "nothing")).slice(0, 900)}\n${JSON.stringify([...j.problems, ...j.bridge.refusals.slice(-3)]).slice(0, 1200)}`);
    }
  }
  async function fromGoal(page: Page, offer = "$40 off your first visit") {
    await page.goto(`${STUDIO}?view=set`);
    await heading(page, "What do you want more of?");
    await sound(page, "goals");
    await shot(page, page.viewportSize()!.width < 500 ? "phone-01-goals" : "01-goals");
    await page.getByRole("button", { name: /Recurring home cleaning/ }).click();
    await heading(page, "Check a few facts.");
    expect(await page.getByLabel(/Places you serve/).inputValue()).toBe("Austin, Round Rock");
    await page.getByLabel("Your offer").fill(offer);
    await sound(page, "facts");
    await shot(page, page.viewportSize()!.width < 500 ? "phone-02-facts" : "02-facts");
    await page.getByRole("button", { name: "Suggest my ads" }).click();
    await heading(page, "12 ads, planned for you.");
  }

  it("plans twelve, prices and approves them, loses one reel after it was paid for, and gets it back on its own", async () => {
    const { page } = await open("owner-a");
    await fromGoal(page);
    await sound(page, "the plan");
    await shot(page, "03-plan");

    // The pairs wait for a person to say they are the same job, in order.
    for (let index = 0; index < 2; index += 1) {
      await page.getByRole("button", { name: `Change Before and after ${index + 1}` }).click();
      await page.getByRole("button", { name: "Same job, and this order is right" }).click();
      await page.getByRole("button", { name: "Same job, and this order is right" }).waitFor({ state: "detached" });
      if (index === 0) await shot(page, "04-before-after");
      await page.getByRole("button", { name: "Recurring cleaning ads" }).click();
    }
    // A change shows in the preview at once, survives leaving the page, and is saved on purpose.
    await page.getByRole("button", { name: "Change Come home to clean", exact: true }).click();
    await page.getByLabel("Headline").fill("Come home to a clean house");
    await page.getByRole("img", { name: /Come home to a clean house/ }).first().waitFor();
    await sound(page, "one ad");
    await shot(page, "05-editor");
    await page.reload();
    await page.getByRole("button", { name: "Change Come home to clean", exact: true }).click();
    expect(await page.getByLabel("Headline").inputValue()).toBe("Come home to a clean house");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByText("Saved. The price updates when you check it.").waitFor();
    await page.getByRole("button", { name: "Recurring cleaning ads" }).click();

    await page.getByRole("button", { name: "See the price" }).click();
    const price = page.locator("[data-quote]");
    await price.getByText(/^Create 12 ads · Up to 362 credits$/).waitFor();
    await price.getByText(/You’ll have at least 4,638 credits left\. Nothing will be published\./).waitFor();
    await price.getByText("What each one costs").click();
    await sound(page, "the price");
    await shot(page, "06-price");
    // No request has gone out and no credit is held before the approval.
    expect(net.state.calls).toEqual([]);

    const id = await setId();
    const reel = (await setOf(oak, id)).items.find((item) => item.format === "narrated")!;
    breaks = (body) => body.includes(`>${reel.content.shots[0].text.split(" ").slice(0, 3).join(" ")}`) && body.includes('"kind":"clip"');
    await price.getByRole("button", { name: "Approve and create" }).click();
    await page.getByRole("button", { name: "Stop the rest" }).waitFor({ timeout: 20_000 });
    await shot(page, "07-making");
    await page.reload();
    const first = await settled(id);
    expect(first.items.filter((item) => item.state === "delivered")).toHaveLength(11);
    await heading(page, "11 of 12 ready.", 20_000);
    await page.getByText(/Nothing was charged/).first().waitFor();
    await page.getByText("272 credits charged").click();
    await page.getByText("Didn't finish. 90 credits given back.").waitFor();
    await sound(page, "eleven of twelve");
    await shot(page, "08-eleven-ready");

    const paid = net.state.billed.length;
    breaks = null;
    await page.getByRole("button", { name: "See the price" }).click();
    await price.getByText("Create 1 ad · Up to 2 credits").waitFor();
    await price.getByRole("button", { name: "Approve and create" }).click();
    await heading(page, "12 ads ready.", 60_000);
    const done = await settled(id);
    expect(net.state.billed).toHaveLength(paid);
    for (const item of done.items) if (item.itemId !== reel.itemId) expect(item.outputs).toEqual(first.items.find((row) => row.itemId === item.itemId)!.outputs);

    // The files themselves: the right size, length, sound and captions.
    const assets = await j.t.run((ctx) => ctx.db.query("mediaAssets").collect());
    const made = assets.filter((asset) => asset.ad?.setId === id);
    const measured = [];
    for (const asset of made) {
      const real = measure(await bytesOf(asset.storageId), `${asset._id}.${asset.kind === "video" ? "mp4" : "png"}`);
      const picture = real.streams.find((stream) => stream.codec_type === "video")!;
      expect([picture.width, picture.height], asset.label).toEqual([asset.ad!.width, asset.ad!.height]);
      if (asset.kind === "video") {
        expect(Math.abs(Number(real.format.duration) * 1000 - asset.ad!.durationMs)).toBeLessThan(150);
        expect(real.streams.some((stream) => stream.codec_type === "audio" && stream.codec_name === "aac")).toBe(true);
        expect(Number(real.format.duration)).toBeLessThanOrEqual(30);
      }
      measured.push({ file: asset.label, shape: asset.ad!.ratio, width: picture.width, height: picture.height, seconds: asset.kind === "video" ? Number(Number(real.format.duration).toFixed(2)) : null, captions: Boolean(asset.captions) });
    }
    if (SHOTS) {
      mkdirSync(path.join(SHOTS, "ads"), { recursive: true });
      for (const asset of made) writeFileSync(path.join(SHOTS, "ads", `${asset.label.replace(/[^\w]+/g, "-")}-v${asset.ad!.version}.${asset.kind === "video" ? "mp4" : "png"}`), await bytesOf(asset.storageId));
      await j.t.run((ctx) => ctx.db.insert("staff", { userId: "admin-demo", email: "admin-demo@example.com", name: "Admin", role: "admin", status: "active", addedAt: Date.now(), addedBy: "console" }));
      const admin = j.t.withIdentity(person("admin-demo"));
      const quotes = await j.t.run((ctx) => ctx.db.query("creativeQuotes").collect());
      const traces = [];
      for (const quote of quotes.filter((row) => row.state === "authorized")) traces.push(await admin.query(api.creativeEconomics.trace, { quoteId: quote._id }));
      writeFileSync(path.join(SHOTS, "reconciliation.json"), JSON.stringify({ note: "SIMULATED: stand-in providers, test rates, a fictional company.", files: measured, providerRequests: { pictures: net.paid("openai").length, clips: net.paid("googleapis").length, voices: net.paid("elevenlabs").length, renders: (await j.t.run((ctx) => ctx.db.query("mediaJobs").collect())).filter((job) => job.kind === "ad_render").length }, traces }, null, 2));
    }

    // Watch a reel with its captions, approve it, and add it to a paused draft.
    const title = done.items.find((item) => item.itemId === reel.itemId)!.content.title;
    await page.getByRole("listitem").filter({ hasText: title }).getByRole("button", { name: "Look at it" }).click();
    const player = page.locator("video[controls]");
    await player.waitFor();
    const playback = await player.evaluate(async (video: HTMLVideoElement) => {
      if (video.readyState < 1) await new Promise((resolve) => video.addEventListener("loadedmetadata", resolve, { once: true }));
      const track = video.textTracks[0];
      track.mode = "showing";
      for (let tries = 0; tries < 40 && !track.cues?.length; tries += 1) await new Promise((resolve) => setTimeout(resolve, 100));
      video.currentTime = 1;
      return { width: video.videoWidth, height: video.videoHeight, cues: track.cues?.length ?? 0, error: video.error?.message ?? null };
    });
    // This Chromium has no H.264 decoder in some builds: when it can't play the file, the measured file above still stands.
    if (!playback.error) expect(playback).toMatchObject({ cues: expect.any(Number) });
    expect(playback.cues).toBeGreaterThan(2);
    await sound(page, "a finished reel");
    await shot(page, "09-review");
    await page.getByRole("button", { name: "Approve for ads" }).click();
    await page.getByText("Approved for ads", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Recurring cleaning ads" }).click();
    await page.getByRole("button", { name: "Add to the draft" }).click();
    await page.getByText("Added to the draft. Nothing was published.").waitFor();
    await sound(page, "into a campaign");
    await shot(page, "10-campaign-draft");
    const campaign = (await j.t.run((ctx) => ctx.db.query("marketingCampaigns").first()))!;
    expect(campaign).toMatchObject({ state: "draft", platform: { status: "not_launched" } });
    expect(await j.t.run((ctx) => ctx.db.query("marketingActions").collect())).toEqual([]);
    expect(j.problems).toEqual([]);
  });

  it("prices one picture on its own and once more, and shows staff what everything cost apart from what-if figures", async () => {
    const { page } = await open("owner-a");
    await page.goto(`${STUDIO}?view=generate`);
    await page.getByLabel("Prompt").fill("A bright kitchen in morning light, no people");
    await page.getByText("Uses exactly 10 Selestial Credits.").waitFor();
    await page.getByRole("button", { name: "Generate" }).click();
    await page.getByText(/^Started\./).waitFor();
    await page.getByRole("button", { name: "Being made", exact: true }).click();
    await page.getByRole("button", { name: "Make another" }).click({ timeout: 20_000 });
    await page.getByText("Uses exactly 10 credits. Nothing has started.").waitFor();
    expect(net.paid("openai")).toHaveLength(1);
    await sound(page, "the price of another");
    await shot(page, "14-make-another", false);
    await page.getByRole("button", { name: "Make it" }).click();
    await expect.poll(() => net.paid("openai").length, { timeout: 20_000 }).toBe(2);
    const quotes = await j.t.run((ctx) => ctx.db.query("creativeQuotes").collect());
    expect(quotes.map((quote) => [quote.scope.kind, quote.state, quote.credits])).toEqual([["single", "authorized", 10], ["single", "authorized", 10]]);

    // A lower-cost set, made for real, so the staff page has something to add up.
    await fromGoal(page);
    await page.getByRole("button", { name: "See the price" }).click();
    await page.locator("[data-quote]").getByRole("button", { name: "Approve and create" }).click();
    await page.getByRole("button", { name: "Stop the rest" }).waitFor({ timeout: 20_000 });
    const id = await setId();
    await settled(id);
    await j.t.run((ctx) => ctx.db.insert("staff", { userId: "admin-demo", email: "admin-demo@example.com", name: "Admin", role: "admin", status: "active", addedAt: Date.now(), addedBy: "console" }));
    const staff = await open("admin-demo");
    await staff.page.goto("/staff/creative-economics");
    await heading(staff.page, "Creative economics");
    await staff.page.getByText("What each kind of ad would have to charge").waitFor();
    // Real figures and made-up ones never share a panel.
    expect(await staff.page.getByRole("region", { name: "If there were this many companies" }).getByText("Simulated", { exact: true }).count()).toBe(1);
    await staff.page.getByLabel("Included credits used, %").fill("90");
    await staff.page.getByRole("button", { name: "Work it out" }).click();
    const quote = (await setOf(oak, id)).items.find((item) => item.state === "delivered") && (await j.t.run((ctx) => ctx.db.query("creativeQuotes").order("desc").first()))!;
    await staff.page.getByLabel("Quote id").fill((quote as { _id: string })._id);
    await staff.page.getByRole("button", { name: "Show it" }).click();
    await staff.page.getByText(/credits approved, \d+ charged/).waitFor();
    await sound(staff.page, "staff economics");
    await shot(staff.page, "15-staff-economics");
    await staff.page.setViewportSize({ width: 390, height: 844 });
    await sound(staff.page, "staff economics on a phone");
    await shot(staff.page, "phone-07-staff-economics");
    expect(j.problems).toEqual([]);
  });

  it("on a phone: too few credits, a lower-cost set, and an approval that never covers a field", async () => {
    billing.seed(oak.companyId, { grant: 60 });
    await j.t.action(internal.billing.syncCompany, { companyId: oak.companyId });
    const { page } = await open("owner-a", PHONE);
    await fromGoal(page);
    await sound(page, "the plan on a phone");
    await page.getByRole("button", { name: "See the price" }).click();
    const price = page.locator("[data-quote]");
    await price.getByText(/credits short/).waitFor();
    await price.getByRole("button", { name: "Buy credits" }).or(price.getByRole("link", { name: "Buy credits" })).waitFor();
    await sound(page, "too few credits");
    await shot(page, "phone-03-short", false);
    await price.getByRole("button", { name: "Plan a lower-cost set" }).click();
    await heading(page, "8 ads, planned for you.");
    await page.getByRole("button", { name: "See the price" }).click();
    await price.getByText(/^Create \d+ ads · Up to \d+ credits$/).waitFor();
    await sound(page, "the lower-cost price");
    await shot(page, "phone-04-lower-cost");

    // The bar stays clear of whatever has focus, at the top of its reach and the bottom.
    await page.getByRole("button", { name: "Change the facts" }).click();
    for (const label of ["Places you serve", "Button words", "Where the button goes"]) {
      const field = page.getByLabel(new RegExp(label));
      await field.focus();
      await page.waitForTimeout(150);
      const [box, bar] = [await field.boundingBox(), await price.boundingBox()];
      expect(box!.y + box!.height <= bar!.y || box!.y >= bar!.y + bar!.height, `${label} is not under the price`).toBe(true);
    }
    await page.getByRole("button", { name: "Change the facts" }).click();
    await price.getByRole("button", { name: "Approve and create" }).click();
    await page.getByText(/of 8 ready|6 ads ready|8 ads ready/).first().waitFor({ timeout: 60_000 });
    const done = await settled(await setId());
    expect(done.items.filter((item) => item.state === "delivered").length).toBeGreaterThanOrEqual(6);
    expect(net.state.billed).toEqual([]);
    await sound(page, "ready on a phone");
    await shot(page, "phone-05-ready");
    await page.getByRole("button", { name: "Look at it" }).first().click();
    await page.getByRole("button", { name: "Approve for ads" }).waitFor();
    await sound(page, "review on a phone");
    await shot(page, "phone-06-review");
    expect(j.problems).toEqual([]);
  });

  it("explains a monthly limit credits don't change, a missing renderer, and lets Office look but not approve", async () => {
    vi.stubEnv("MEDIA_VIDEOS_PER_MONTH", "1");
    const { page } = await open("owner-a");
    await fromGoal(page, "");
    await page.getByRole("button", { name: "See the price" }).click();
    const price = page.locator("[data-quote]");
    await price.getByText(/needs 3 new clips.*only 1 of this month’s 1 are left.*Buying credits doesn’t change this limit/).waitFor();
    expect(await price.getByRole("button", { name: "Approve and create" }).isDisabled()).toBe(true);
    await shot(page, "11-monthly-limit");
    vi.stubEnv("RENDER_WORKER", "");
    await price.getByRole("button", { name: "Plan a lower-cost set" }).click();
    await heading(page, "8 ads, planned for you.");
    await page.getByRole("button", { name: "See the price" }).click();
    await page.getByText("Selestial can't put ads together right now.").first().waitFor();
    await price.getByText(/None of these can be made yet/).waitFor();
    await shot(page, "12-renderer-missing");
    await addMember(j.t, oak.as, oak.companyId, "office-a", "office");
    const office = await open("office-a");
    await office.page.goto(`${STUDIO}?view=set&set=${await setId()}`);
    await office.page.getByRole("heading", { name: "8 ads, planned for you." }).waitFor({ timeout: 15_000 });
    expect(await office.page.getByRole("button", { name: /Approve|See the price|Take out/ }).count()).toBe(0);
    expect(j.problems).toEqual([]);
  });

  it("works from the keyboard, in the dark, with motion turned down", async () => {
    const { page } = await open("owner-a", { colorScheme: "dark", reducedMotion: "reduce" });
    await page.goto(`${STUDIO}?view=set`);
    await heading(page, "What do you want more of?");
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    const press = async (name: string | RegExp) => {
      await page.getByRole("button", { name }).first().focus();
      expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle !== "none" || getComputedStyle(document.activeElement!).boxShadow !== "none")).toBe(true);
      await page.keyboard.press("Enter");
    };
    await press(/First deep clean/);
    await heading(page, "Check a few facts.");
    await press("Suggest my ads");
    await heading(page, "12 ads, planned for you.");
    await press(/^Change Start with a deep clean$/);
    // Opening an ad moves focus to it, and every field has a name.
    await page.getByLabel("Headline").waitFor();
    expect(await page.evaluate(() => document.querySelectorAll("main input:not([type=file]):not([aria-hidden=true]), main textarea").length)).toBeGreaterThan(3);
    const unnamed = await page.evaluate(() => [...document.querySelectorAll<HTMLInputElement>("main input:not([type=file]), main textarea, main button")].filter((el) => el.offsetParent !== null && !el.hidden && el.getAttribute("aria-hidden") !== "true" && !(el.labels?.length || el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.textContent?.trim())).map((el) => el.outerHTML.slice(0, 160)));
    expect(unnamed).toEqual([]);
    expect(await page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running" && Number(animation.effect?.getComputedTiming().duration) > 50).length)).toBe(0);
    await sound(page, "dark");
    await shot(page, "13-dark-editor");
    expect(j.problems).toEqual([]);
  });
});
