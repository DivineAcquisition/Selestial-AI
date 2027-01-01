/**
 * Every page in the three states a working company rarely shows: nothing made yet, a read that fails and a read that is never
 * answered. Each must say what is going on and offer a way on: an empty page that explains itself, or Retry.
 *
 * EVERY_PAGE_OUT=<file> keeps what was found. EVERY_PAGE_ONLY=<pattern> opens some pages; EVERY_STATE=<new|fails|silent> one state.
 */
import { writeFileSync } from "node:fs";
import type { Page } from "playwright";
import { afterEach, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { newOwner } from "../onboardingHarness";
import { addresses, look, still, waiting } from "./everything";
import { begin, shot, type Journey } from "./journey";

const only = process.env.EVERY_PAGE_ONLY ? new RegExp(process.env.EVERY_PAGE_ONLY) : null;
const state = process.env.EVERY_STATE;
// Read once: a page added or moved while this runs would otherwise be opened without its reads being known.
const pages = addresses().filter((pattern) => !pattern.includes("[") && (!only || only.test(pattern)));
const named = (pattern: string) => pattern.slice(1).replace(/[^\w-]+/g, "_");

let j: Journey;
afterEach(() => j.close());

/** A company on its first day: paid for, past setup, with nothing in it. */
async function firstDay() {
  j = await begin();
  const owner = await newOwner(j.t, { plan: "operate" });
  await owner.as.mutation(api.setup.enter, { companyId: owner.companyId });
  return owner;
}
const report: Record<string, string[]> = {};
const note = (where: string, found: string[]) => found.length && (report[where] = [...new Set(found)]);
const finish = (kind: string) => {
  if (process.env.EVERY_PAGE_OUT) writeFileSync(`${process.env.EVERY_PAGE_OUT}.${kind}.json`, JSON.stringify(report, null, 1));
  expect(Object.entries(report).filter(([where]) => where.startsWith(kind)).map(([where, found]) => `${where}: ${found.join("; ")}`)).toEqual([]);
};
const textOf = (page: Page) => page.evaluate(() => (document.querySelector<HTMLElement>("main#content") ?? document.querySelector("main") ?? document.body).innerText.trim());

it.skipIf(state && state !== "new")("a company with nothing in it: every page explains itself", async () => {
  await firstDay();
  for (const [on, viewport] of [["desk", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
    const { page } = await j.open("owner-a", { viewport });
    for (const pattern of pages) {
      const [problems, refusals] = [j.problems.length, j.bridge.refusals.length];
      const found: string[] = [];
      try {
        await page.goto(pattern);
        await still(page);
        found.push(...(await page.evaluate(look)).found);
        for (const row of await waiting(page)) found.push(`never answered: ${row.slice(0, 160)}`);
        const words = await textOf(page);
        if (words.length < 120) found.push(`almost nothing on it: "${words.slice(0, 120)}"`);
        if (await page.evaluate(() => document.querySelectorAll('main [data-slot="skeleton"], main .animate-pulse:empty').length)) found.push("still shows a loading shape");
        await shot(page, `new-${named(pattern)}-${on}`);
      } catch (error) {
        found.push(`could not be looked at: ${(error as Error).message.split("\n")[0]}`);
      }
      for (const row of j.bridge.refusals.slice(refusals)) found.push(`refused ${row.name}: ${row.message.slice(0, 160)}`);
      for (const row of j.problems.slice(problems)) found.push(row.slice(0, 240));
      note(`new ${pattern} on a ${on}`, found);
    }
    await page.context().close();
  }
  finish("new");
}, 1_800_000);

for (const how of ["fails", "silent"] as const)
  it.skipIf(state && state !== how)(how === "fails" ? "a read that fails: every page says so, with Retry" : "a read that is never answered: every page says so, with Retry", async () => {
    await firstDay();
    const reads = new Map<string, Set<string>>();
    const { page } = await j.open("owner-a");
    const everywhere = new Map<string, number>();
    for (const pattern of pages) {
      j.bridge.asked.clear();
      await page.goto(pattern);
      await still(page).catch(() => undefined);
      reads.set(pattern, new Set(j.bridge.asked));
      for (const name of j.bridge.asked) everywhere.set(name, (everywhere.get(name) ?? 0) + 1);
    }
    // The frame's reads are the ones nearly every page makes.
    const frame = new Set([...everywhere].filter(([, count]) => count > reads.size * 0.6).map(([name]) => name));
    await page.context().close();
    for (const pattern of pages) {
      const own = [...reads.get(pattern)!].filter((name) => !frame.has(name));
      if (!own.length) continue;
      const { page: tab } = await j.open("owner-a");
      const found: string[] = [];
      try {
        for (const name of own) j.bridge.broken.set(name, how);
        if (how === "silent") await tab.clock.install();
        await tab.goto(pattern);
        // Setup fills the screen, with no frame around it.
        await tab.waitForFunction(() => document.querySelector("main#content")?.childElementCount || (location.pathname.startsWith("/app/setup") && document.querySelector("[data-slot=skeleton], main, [data-crash]")), undefined, { timeout: 15_000 });
        const retry = () => tab.getByRole("button", { name: /retry|try (loading )?again|reload/i }).first().isVisible().catch(() => false);
        // The page's own code arrives in its own time, so the clock is moved on until the page says something, or has had long enough.
        for (let turn = 0; turn < 40 && !(await retry()); turn++) {
          if (how === "silent") await tab.clock.runFor(1_000);
          await tab.waitForTimeout(how === "silent" ? 30 : 60);
        }
        const words = await textOf(tab);
        // A page that didn't need the read, a form to fill in or a list of doors, has nothing to retry.
        const loading = await tab.evaluate(() => document.querySelectorAll('[data-slot="skeleton"], .animate-pulse:empty, [data-loading]').length);
        if (!(await retry()) && (loading || words.length < 120)) found.push(`no Retry, with ${own.join(", ")} ${how === "fails" ? "failing" : "unanswered"}. It says: "${words.replace(/\s+/g, " ").slice(0, 300)}"`);
        await shot(tab, `${how}-${named(pattern)}`, false);
      } catch (error) {
        // What was there instead, and what it was still waiting for: a page that opens only most of the time is a fault too.
        const there = await tab.evaluate(() => ({ words: document.body.innerText.trim().slice(0, 200), busy: document.querySelector("[aria-busy=true]")?.getAttribute("aria-label") ?? null, crash: (window as unknown as { __crash?: string[] }).__crash?.[0]?.slice(0, 200) ?? null, scripts: performance.getEntriesByType("resource").filter((row) => row.duration > 3_000 || (row as PerformanceResourceTiming).responseEnd === 0).map((row) => `${row.name.split("/").pop()} ${Math.round(row.duration)}ms`).slice(0, 8) })).catch((caught: Error) => caught.message);
        await shot(tab, `${how}-${named(pattern)}-stuck`, false).catch(() => undefined);
        found.push(`could not be looked at: ${(error as Error).message.split("\n")[0]} There instead: ${JSON.stringify(there)}`);
      } finally {
        j.bridge.broken.clear();
        await tab.context().close();
      }
      note(`${how} ${pattern}`, found);
    }
    finish(how);
  }, 1_800_000);
