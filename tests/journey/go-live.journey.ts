/** Review and launch in a real browser: the Owner reviews, approves once, and has links to send, on a computer and a phone. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import { mockEmailOutbox } from "../../convex/lib/email/provider";
import { internal } from "../../convex/_generated/api";
import { decide, items, outside, ready, reviewedBy, SERVER_KEY } from "../goLiveHarness";
import { begin, shot, sound, type Journey } from "./journey";

describe("review and launch", () => {
  let j: Journey;
  const emails = new Map<string, Record<string, unknown>>();
  beforeEach(async () => {
    j = await begin();
    vi.stubEnv("ACTION_LINK_SECRET", "test-only-secret-for-action-links-0123456789");
    vi.stubEnv("LINK_ORIGIN", "https://app.launch.test");
    vi.stubEnv("PUBLIC_FORM_SECRET", SERVER_KEY);
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    vi.stubEnv("SALES_REPLY_DOMAIN", "reply.selestial.test");
    vi.stubEnv("RESEND_API_KEY", "re_test_only");
    emails.clear();
    outside({ emails });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await j.close();
  });

  it("goes from the review to links that can be sent, and says plainly what still waits", async () => {
    const owner = await ready(j.t, { subject: "owner-a" });
    await j.t.run(async (ctx) => { const setup = await ctx.db.query("companySetups").withIndex("by_company", (q) => q.eq("companyId", owner.companyId)).first(); if (setup) await ctx.db.patch(setup._id, { status: "entered" }); });
    const { page, context } = await j.open("owner-a");
    // The company's own files, as storage would serve them.
    await context.route(/convex\.(cloud|site)\/api\/storage\/|\/api\/storage\//, async (route) => {
      const hash = decodeURIComponent(route.request().url().split("/api/storage/")[1]);
      const file = await j.t.run(async (ctx) => { const row = (await ctx.db.system.query("_storage").collect()).find((item) => item.sha256 === hash); const blob = row ? await ctx.storage.get(row._id) : null; return blob ? { type: row!.contentType ?? "", bytes: await blob.arrayBuffer() } : null; });
      return file ? route.fulfill({ contentType: file.type, headers: { "accept-ranges": "none" }, body: Buffer.from(file.bytes) }) : route.abort();
    });
    await page.goto("/app/setup/launch");
    await page.getByRole("heading", { level: 1, name: "Review and launch" }).waitFor({ timeout: 20_000 });
    await sound(page, "the review");
    await shot(page, "80-review-desktop");
    // Nothing is allowed until the Owner says so.
    expect(await page.getByRole("button", { name: "Approve and launch" }).isEnabled()).toBe(false);
    for (const width of [320, 390, 768]) { await page.setViewportSize({ width, height: 844 }); await page.waitForTimeout(150); await sound(page, `the review at ${width}`); if (width === 390) await shot(page, "81-review-phone"); }
    await page.setViewportSize({ width: 1280, height: 900 });

    // By hand: an example price is a choice, not a default.
    await page.getByRole("button", { name: "Accept every price shown" }).click();
    await page.getByRole("button", { name: "Allow all of these" }).click();
    await page.getByRole("status").getByText("Saved").waitFor();
    // The rest of the answers, as if typed.
    await decide(owner);
    await reviewedBy(owner);
    // The screen shows the newer choices before it can approve them.
    await page.getByText("Yes, I have openings now").first().waitFor();
    await page.getByText("You can approve now. These parts wait for an answer:").waitFor({ state: "detached" });
    await page.getByText("Customers book a time.").waitFor();
    await page.getByRole("button", { name: "Approve and launch" }).click();
    // The drafts are drawn for real, in this same process, so answers are slow while it works.
    await page.getByRole("heading", { level: 1, name: /Your setup is in progress|Your business is ready/ }).waitFor({ timeout: 110_000 });
    await shot(page, "82-working");

    const until = Date.now() + 150_000;
    let checked = false;
    while (Date.now() < until) {
      const check = mockEmailOutbox.find((row) => row.subject.startsWith("Selestial address check"));
      if (check && !checked) {
        checked = true;
        emails.set("check", { from: check.from ?? "notices@selestial.test", to: [check.to], cc: [], subject: check.subject, text: "check", headers: {}, authentication: { spf: "pass", dkim: "pass", dmarc: "pass" }, created_at: new Date().toISOString() });
        await j.t.mutation(internal.emailInbound.record, { emailId: "check", from: String(check.from ?? "notices@selestial.test"), to: [check.to], cc: [], subject: check.subject, attachments: [] });
      }
      const rows = [...(await items(j.t, owner.companyId)).values()];
      if (rows.length && !rows.some((row) => row.state === "queued" || (row.state === "working" && !["prospector", "notice_quality", "notice_care"].includes(row.kind)))) break;
      await page.waitForTimeout(1000);
    }
    const rows = [...(await items(j.t, owner.companyId)).values()];
    expect(rows.filter((row) => row.state === "failed").map((row) => `${row.key}: ${row.words}`)).toEqual([]);

    // The links lead, each with copy and open, and the tested support address.
    await page.getByRole("button", { name: "Copy link the home booking page link" }).waitFor({ timeout: 60_000 });
    await page.getByRole("button", { name: "Copy link the commercial walkthrough page link" }).waitFor();
    expect(await page.getByRole("link", { name: /^Open .* in a new tab$/ }).count()).toBe(4);
    await page.getByRole("button", { name: "Copy address the support address" }).waitFor();
    const text = await page.locator("main").innerText();
    expect(text).toContain("Harbor Home Cleaning is hiring home cleaners in Baltimore, MD. Apply here: https://app.launch.test/apply/harbor-home-cleaning/home-cleaner");
    // Research has no source on this deployment, so nothing claims the business is ready.
    expect(text).toContain("Your setup is in progress");
    expect(text).not.toMatch(/undefined|NaN|\[object/);
    await sound(page, "the result");
    await shot(page, "83-result-desktop");
    for (const width of [320, 390]) { await page.setViewportSize({ width, height: 844 }); await page.waitForTimeout(150); await sound(page, `the result at ${width}`); if (width === 390) await shot(page, "84-result-phone"); }

    for (const [path, name, shotName] of [["/app/setup/launch/staffing", "Your next seven days", "85-staffing"], ["/app/setup/launch/repeat-business", "Your repeat-business sequences", "86-sequences"]] as const) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(path);
      await page.getByRole("heading", { level: 1, name }).waitFor({ timeout: 20_000 });
      await page.waitForTimeout(300);
      await sound(page, name);
      await shot(page, `${shotName}-desktop`);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(150);
      await sound(page, `${name} on a phone`);
      await shot(page, `${shotName}-phone`);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/app/agents/marketing/content-creative");
    await page.getByText("8 of 8 images ready, 2 of 2 videos ready.").waitFor({ timeout: 20_000 });
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>("section[aria-labelledby=launch-drafts-title] img")].length === 8 && [...document.querySelectorAll<HTMLVideoElement>("section[aria-labelledby=launch-drafts-title] video")].every((row) => row.readyState >= 1)).catch(async (error) => { throw new Error(`${error.message} ${JSON.stringify(await page.evaluate(() => [...document.querySelectorAll<HTMLVideoElement>("section[aria-labelledby=launch-drafts-title] video")].map((row) => [row.src, row.readyState, row.error?.message])))} ${j.problems.slice(-6).join(" | ")}`); });
    const played = await page.evaluate(async () => { const rows = [...document.querySelectorAll<HTMLVideoElement>("section[aria-labelledby=launch-drafts-title] video")]; for (const row of rows) { await row.play().catch(() => undefined); } await new Promise((done) => setTimeout(done, 1800)); for (const row of rows) row.pause(); return rows.map((row) => [row.videoWidth, row.videoHeight, Math.round(row.duration), row.currentTime > 0.5]); });
    expect(played).toEqual([[1080, 1920, 15, true], [1080, 1920, 15, true]]);
    for (const image of await page.locator("section[aria-labelledby=launch-drafts-title] img").all()) { await image.scrollIntoViewIfNeeded(); expect(await image.evaluate(async (row: HTMLImageElement) => { await row.decode(); return [row.naturalWidth, row.naturalHeight]; })).toEqual([1080, 1350]); }
    await sound(page, "Creative Studio");
    await shot(page, "87-creative-studio");
    await page.setViewportSize({ width: 390, height: 844 });
    await sound(page, "Creative Studio on a phone");
    await shot(page, "87-creative-studio-phone");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/app");
    await page.getByRole("complementary", { name: "Your setup is in progress" }).waitFor({ timeout: 20_000 });
    await sound(page, "Home");
    await shot(page, "88-home", false);
    await page.goto("/app/agents/sales/booking-forms");
    await page.getByRole("complementary", { name: "Booking pages in your launch" }).waitFor({ timeout: 20_000 });
    await shot(page, "89-agent-strip", false);
    expect(j.problems.filter((row) => !/Failed to load|app\.launch\.test/.test(row))).toEqual([]);
    expect((await owner.as.query(api.launch.status, { companyId: owner.companyId }))!.publicLinks.every((row) => row.open)).toBe(true);
  });
});
