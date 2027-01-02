/**
 * Ad creative sets in a real browser (docs/marketing/11-ad-creative-sets.md): the product's own screens over its own functions,
 * with files really drawn, encoded, uploaded, read back and downloaded. Nothing is sent to a generator or an ad platform:
 * Google and Meta are the stand-ins in tests/fakeAds.ts.
 *
 *   JOURNEY_SHOTS=./creative-shots npx vitest run --config tests/journey/vitest.config.ts tests/journey/creative-sets.journey.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { unzipSync } from "fflate";
import type { Page } from "playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { finishFileChecks } from "../harness";
import { connectMeta, draft, LAUNCH_ENV, maple, view, work, type Maple } from "../launchHarness";
import { api } from "../../convex/_generated/api";
import { begin, shot, SHOTS, sound, type Journey } from "./journey";

const STUDIO = "/app/agents/marketing/content-creative";
const SMALL = { viewport: { width: 360, height: 760 }, hasTouch: true, isMobile: true } as const;
const media = (name: string) => path.resolve("tests/fixtures/media", name);

describe("ad creative sets", () => {
  let j: Journey;
  let s: Maple;
  beforeEach(async () => {
    j = await begin();
    for (const [name, value] of Object.entries(LAUNCH_ENV)) vi.stubEnv(name, value);
    s = await maple(j.t, { photo: false });
    const rest = globalThis.fetch;
    vi.stubGlobal("fetch", ((input: RequestInfo | URL, init?: RequestInit) => (/^https:\/\/(oauth2\.googleapis|googleads\.googleapis|graph\.facebook)\.com\//.test(String(input instanceof Request ? input.url : input)) ? s.ads.fetch(input, init) : rest(input, init))) as typeof fetch);
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await j.close();
  });
  /** File checks run by themselves on a deployment. Here they are let through while a page waits. */
  const checks = () => {
    const timer = setInterval(() => void finishFileChecks(j.t).catch(() => undefined), 400);
    return () => clearInterval(timer);
  };
  const tile = (page: Page, name: string) => page.getByRole("checkbox", { name: new RegExp(`^${name}\\.`) });
  const counts = (page: Page, words: string | RegExp) => page.locator("[data-counts]:visible", { hasText: words }).first().waitFor();
  const ad = (page: Page, n: number) => page.locator(`[data-ad="${n}"]`);
  /** Every file on the page, played or looked at as a browser does. */
  const playable = (page: Page) =>
    page.evaluate(async () => {
      const out = [];
      for (const video of document.querySelectorAll<HTMLVideoElement>("[data-ad] video[controls]")) {
        video.muted = true;
        await video.play();
        await new Promise((resolve) => setTimeout(resolve, 700));
        out.push({ moved: video.currentTime > 0.2, width: video.videoWidth, height: video.videoHeight, seconds: Math.round(video.duration) });
        video.pause();
      }
      return out;
    });

  it("two pictures, a creator video and an animation: picked, kept, made, approved, downloaded and taken to a launch", async () => {
    await connectMeta(s, { form: false });
    const launchId = await draft(s, "Get me recurring home cleaning clients in Baltimore on Facebook, $30 a day for two weeks starting today");
    const before = await view(s, launchId);
    const stop = checks();
    const { page } = await j.open("owner-a", { acceptDownloads: true });
    await page.goto(`/app/agents/marketing/launch/${launchId}?step=plan`);
    await page.getByRole("link", { name: "Choose creative set" }).click();
    await page.getByRole("heading", { level: 2, name: "What kind of ads do you want to make?" }).waitFor();
    // Three starting points, and the rest one press away.
    expect(await page.getByRole("list", { name: "Kinds of ads" }).getByRole("checkbox").count()).toBe(3);
    await page.waitForTimeout(600);
    await sound(page, "the styles");
    await shot(page, "01-styles");
    await tile(page, "Static").click();
    await counts(page, "1 ad ·");
    await page.getByRole("button", { name: "One more: Static" }).click();
    await counts(page, "2 ads ·");
    await tile(page, "UGC-style video").click();
    await counts(page, "3 ads ·");
    await tile(page, "Animation").click();
    await counts(page, "4 ads · 8 files · 1 video needs footage");
    await sound(page, "four picked");
    await shot(page, "02-picked");
    await page.reload();
    await counts(page, "4 ads · 8 files · 1 video needs footage");

    await page.getByRole("button", { name: "Preview concepts" }).first().click();
    await page.getByRole("heading", { level: 2, name: "4 ads to look at." }).waitFor();
    await ad(page, 4).waitFor();
    const hooks = async () => Promise.all([1, 2, 3, 4].map((n) => ad(page, n).getByRole("heading", { level: 3 }).innerText()));
    const first = await hooks();
    expect(new Set(first).size).toBe(4);
    await page.waitForTimeout(600);
    await sound(page, "the concepts");
    await shot(page, "03-concepts");

    // One opening changed. The other three are as they were.
    await ad(page, 1).getByRole("button", { name: "Edit" }).click();
    await page.getByLabel("The big words").fill("Too tired to scrub on a Friday?");
    await page.waitForTimeout(300);
    await shot(page, "04-editor", false);
    await page.getByRole("button", { name: "Save this ad" }).click();
    await ad(page, 1).getByRole("heading", { name: "Too tired to scrub on a Friday?" }).waitFor();
    expect((await hooks()).slice(1)).toEqual(first.slice(1));

    // The creator's clip, with who agreed. The video plays here before anything is made.
    await ad(page, 3).getByRole("button", { name: "Open the script" }).click();
    const editor = page.locator("[data-editor]");
    await editor.getByText("Recording checklist").waitFor();
    for (const nth of [0, 1]) {
      const group = editor.getByRole("group", { name: "The clip of them talking" }).nth(nth);
      if (nth === 0) {
        await group.getByRole("button", { name: "Add a clip" }).click();
        await group.getByLabel("File to add").setInputFiles(media("talking.mp4"));
        await group.getByLabel("Who said you may use it, and how").fill("Rosa, our cleaner, agreed by text today");
        await group.getByRole("button", { name: "Add it" }).click();
      } else await group.getByRole("button", { name: /^talking\./ }).click({ timeout: 20_000 });
      await group.getByRole("button", { name: /^talking\./, pressed: true }).waitFor({ timeout: 20_000 });
    }
    for (const end of await editor.getByLabel("Ends at (s)").all()) await end.fill("2");
    await page.waitForTimeout(500);
    await editor.getByRole("button", { name: "Play" }).click();
    await page.waitForTimeout(700);
    await editor.getByRole("button", { name: "Pause" }).click();
    await shot(page, "05-video-editor", false);
    await page.getByRole("button", { name: "Save this ad" }).click();
    await ad(page, 3).getByText("Playable preview").waitFor();
    await counts(page, "4 ads · 8 files");

    const began = Date.now();
    await page.getByRole("button", { name: "Make selected ads" }).click();
    await page.getByRole("button", { name: "Approve all 4" }).waitFor({ timeout: 150_000 });
    const makingMs = Date.now() - began;
    expect(await page.locator('[data-file][data-state="ready"]').count()).toBe(8);
    const videos = await playable(page);
    expect(videos).toHaveLength(2);
    for (const v of videos) expect(v).toMatchObject({ moved: true, width: 1080, height: 1080 });
    await sound(page, "made");
    await shot(page, "06-made");
    await page.getByRole("button", { name: "Approve all 4" }).click();
    await page.getByRole("heading", { level: 2, name: "All approved." }).waitFor();
    await page.getByRole("button", { name: /Use these 4/ }).click();
    await page.getByRole("heading", { level: 2, name: "Put them to work." }).waitFor();
    await page.getByText(/4 approved ads, \d+ files/).waitFor();
    await sound(page, "what to do with them");
    await shot(page, "07-use");

    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download the set" }).click()]);
    const zip = unzipSync(new Uint8Array(readFileSync((await file.path())!)));
    if (SHOTS) for (const [name, bytes] of Object.entries(zip)) writeFileSync(path.join(SHOTS, name.replace(/\//g, "__")), bytes);
    const names = Object.keys(zip).sort();
    expect(file.suggestedFilename()).toMatch(/^maple-cleaning-.*-v\d+\.zip$/);
    expect(names.filter((n) => /^ads\/.*\.(png|mp4)$/.test(n) && !/cover/.test(n))).toHaveLength(8);
    expect(names).toEqual(expect.arrayContaining(["manifest.json", "ads/03-ugc-style-video_v2.srt", "ads/03-ugc-style-video_v2_9x16.mp4", "production-notes/03-ugc-style-video_v2.txt"]));
    const text = Object.entries(zip).filter(([n]) => /\.(txt|json|srt)$/.test(n)).map(([, b]) => new TextDecoder().decode(b)).join("\n");
    expect(text).not.toMatch(/Example Cleaning|Sam\.|Novara/);

    // Back in the same launch: nothing is picked until the Owner picks, and the plan's money hasn't moved.
    await page.getByRole("button", { name: /Take the set to this launch/ }).click();
    await page.getByRole("heading", { level: 1, name: "Here's the campaign I'd run." }).waitFor();
    await page.getByText(/2 of 4 can run here/).waitFor();
    expect(await page.locator('[data-creative="export_only"]').count()).toBe(2);
    await page.getByRole("radio", { name: /Use ad 1, Static, square size/ }).click();
    await page.getByText("Chosen, square").waitFor();
    await page.waitForTimeout(500);
    await sound(page, "the launch");
    await shot(page, "08-launch");
    const after = await view(s, launchId);
    expect(after.plan).toEqual(before.plan);
    expect(after.channels[0].copy.headlines).toEqual(["Recurring home cleaning in Baltimore"]);
    expect(after.channels[0].dailyCents).toBe(before.channels[0].dailyCents);
    expect(after.brief.creative?.pick).toMatchObject({ number: 2, size: "1x1" });
    await page.reload();
    await page.getByText("Chosen, square").waitFor();
    expect(s.ads.madeOf("campaigns")).toEqual([]);
    expect(j.problems).toEqual([]);
    console.log(`Made 4 pictures and 4 videos in ${Math.round(makingMs / 1000)} s`);
    stop();
  });

  it("on a small phone, with the keyboard and with less motion: the sheet, a real before and after, a lost save, and a retry", async () => {
    const stop = checks();
    const { page } = await j.open("owner-a", { ...SMALL, reducedMotion: "reduce" });
    await page.goto(`${STUDIO}?view=sets`);
    await page.getByRole("heading", { level: 2, name: "What kind of ads do you want to make?" }).waitFor();
    await sound(page, "the styles on a phone");
    await page.waitForTimeout(500);
    await shot(page, "20-phone-styles", false);
    await shot(page, "21-phone-styles-all");
    const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main button, main a")].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 43.5 && !b.closest("[role=tablist]") && !b.closest("[aria-hidden]")).map((b) => `${b.getAttribute("aria-label") ?? b.innerText} ${Math.round(b.getBoundingClientRect().height)}`));
    expect(small).toEqual([]);
    await page.getByRole("button", { name: "See all styles" }).press("Enter");
    expect(await page.getByRole("list", { name: "Kinds of ads" }).getByRole("checkbox").count()).toBe(8);
    await tile(page, "Before & after").focus();
    await page.keyboard.press("Space");
    await page.locator("[data-set-bar]", { hasText: "1 ad ·" }).waitFor();
    await tile(page, "Service carousel").focus();
    await page.keyboard.press("Space");
    await page.locator("[data-set-bar]", { hasText: "2 ads ·" }).waitFor();
    // What a kind of ad is and the ways to make it, with no made-up company or sample ad.
    await page.getByRole("button", { name: "How it works: Animation" }).press("Enter");
    await page.getByRole("dialog").getByRole("button", { name: /^How booking works/ }).waitFor();
    expect(await page.locator("body").innerText()).not.toMatch(/Example|Saturday/);
    expect(await page.locator("canvas").count()).toBe(0);
    await shot(page, "22-phone-how-it-works", false);
    await page.keyboard.press("Escape");
    await page.locator("[data-set-bar]").getByRole("button", { name: /2 ads/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: /Take out: ad 1/ }).waitFor();
    await page.waitForTimeout(400);
    await sound(page, "the sheet");
    await shot(page, "23-phone-sheet", false);
    await page.getByRole("dialog").getByRole("button", { name: "Preview concepts" }).click();
    await page.getByRole("heading", { level: 2, name: "2 ads to look at." }).waitFor();
    await sound(page, "the ads on a phone");
    await shot(page, "24-phone-ads");

    await ad(page, 1).getByRole("button", { name: "Add it" }).click();
    const editor = page.locator("[data-editor]");
    for (const [label, name] of [["Before", "before.jpg"], ["After", "after.jpg"]] as const) {
      const group = editor.getByRole("group", { name: label, exact: true });
      await group.getByRole("button", { name: "Add a photo" }).click();
      await group.getByLabel("File to add").setInputFiles(media(name));
      await group.getByLabel("Who said you may use it, and how").fill("Homeowner agreed by email on May 3");
      await group.getByRole("button", { name: "Add it" }).click();
      await group.getByRole("button", { name: new RegExp(`^${label.toLowerCase()}\\.`), pressed: true }).waitFor({ timeout: 20_000 });
    }
    // The photos alone aren't enough: a person says they are the same room.
    await editor.getByLabel("Which room is it").fill("Kitchen");
    await editor.getByRole("checkbox", { name: /same room from one job/ }).check();
    await page.waitForTimeout(700);
    await shot(page, "25-phone-before-after", false);
    await page.getByRole("button", { name: "Save this ad" }).click();
    await ad(page, 1).getByText("Not made yet").first().waitFor();

    // Three files: the before and after in both sizes, and the carousel in the one it can take. One save is lost on the way. What was made stays, and only what is missing is made again.
    j.bridge.lose = { name: "marketingCreativeSets:finishRender", when: "before" };
    await page.getByRole("button", { name: "Make selected ads" }).click();
    const retry = page.getByRole("button", { name: "Retry" });
    await retry.waitFor({ timeout: 40_000 });
    await page.waitForFunction(() => document.querySelectorAll('[data-file][data-state="ready"]').length === 2, undefined, { timeout: 25_000 });
    await shot(page, "26-phone-partial");
    await retry.click();
    await page.getByRole("button", { name: "Approve all 2" }).waitFor({ timeout: 40_000 });
    expect(await j.t.run(async (ctx) => (await ctx.db.query("marketingCreativeRenders").collect()).map((r) => r.state))).toEqual(["ready", "ready", "ready"]);
    await page.getByRole("button", { name: "Approve all 2" }).click();
    await page.getByRole("heading", { level: 2, name: "All approved." }).waitFor();
    await sound(page, "approved on a phone");
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await shot(page, "27-phone-dark");
    // The carousel's cards come out in order, each its own file.
    const [setRow] = await j.t.run((ctx) => ctx.db.query("marketingCreativeSets").collect());
    const out = (await s.as.query(api.marketingCreativeSets.exportSet, { companyId: s.companyId, setId: setRow._id }))!;
    const cards = out.files.map((f) => f.name).filter((n) => /carousel.*_1x1_card/.test(n));
    expect(cards).toEqual(cards.map((_, i) => `ads/02-service-carousel_v1_1x1_card-${i + 1}.png`));
    expect(cards.length).toBeGreaterThanOrEqual(3);
    await work(j.t, 1);
    expect(j.problems.filter((p) => !/connection dropped/i.test(p))).toEqual([]);
    stop();
  });

  it("keeps both ways of making a set under one door, and shows the paid one only once it is switched on", async () => {
    const ways = (page: Page) => page.getByRole("navigation", { name: "Ad creative sets" });
    const mine = (page: Page) => page.getByRole("heading", { level: 2, name: "What kind of ads do you want to make?" }).waitFor();
    vi.stubEnv("CREATIVE_SETS", "");
    const off = await j.open("owner-a");
    await off.page.goto(STUDIO);
    await off.page.getByRole("tab", { name: "Ad creative sets" }).click();
    await mine(off.page);
    expect(await ways(off.page).count()).toBe(0);
    await shot(off.page, "28-switch-off");
    await off.page.close();
    vi.stubEnv("CREATIVE_SETS", "on");
    const { page } = await j.open("owner-a", SMALL);
    await page.goto(`${STUDIO}?view=sets`);
    await mine(page);
    await ways(page).getByRole("button", { name: "Have them made" }).click();
    await page.getByRole("heading", { name: "What do you want more of?" }).waitFor();
    // Still under the same door, and one press from the other way.
    expect(await page.getByRole("tab", { name: "Ad creative sets" }).getAttribute("aria-selected")).toBe("true");
    await sound(page, "both ways");
    await shot(page, "29-phone-have-them-made");
    await ways(page).getByRole("button", { name: "Make them yourself" }).click();
    await mine(page);
    await shot(page, "30-phone-both-ways");
    expect(j.problems).toEqual([]);
  });
});
