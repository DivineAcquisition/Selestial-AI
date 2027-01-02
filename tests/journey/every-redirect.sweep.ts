/**
 * Every address of the app that only sends people on, followed as the Owner of a working company: it must land on a page that
 * draws. Addresses that need a record are followed with one that isn't there, which must still land somewhere that says so.
 *
 * EVERY_PAGE_OUT=<file> keeps where each one led.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";

import { juniper, still } from "./everything";
import { begin } from "./journey";

it("every old address lands on a page", async () => {
  const j = await begin();
  const led: { from: string; to: string; heading: string }[] = [];
  try {
    await juniper(j);
    const { page } = await j.open("presenter", { viewport: { width: 1280, height: 900 } });
    const rows = readFileSync("docs/ux/route-coverage.csv", "utf8").split("\n").filter((line) => line.includes(",Redirect,"));
    for (const from of [...new Set(rows.map((line) => line.split(",")[0]!))]) {
      const address = from.replace(/\/\[\[[^\]]+\]\]/g, "").replace(/\[[^\]]+\]/g, "none");
      await page.goto(address);
      await page.waitForURL((url) => url.pathname !== address, { timeout: 8_000 }).catch(() => undefined);
      await still(page).catch(() => undefined);
      const at = new URL(page.url());
      const missing = await page.locator("[data-missing]").count();
      led.push({ from, to: at.pathname + at.search, heading: missing ? "no such page" : (await page.locator("h1").first().innerText({ timeout: 2_000 }).catch(() => "")) });
    }
  } finally {
    if (process.env.EVERY_PAGE_OUT) writeFileSync(process.env.EVERY_PAGE_OUT, JSON.stringify(led, null, 1));
    await j.close();
  }
  expect(led.filter((row) => !row.heading || row.heading === "no such page" || row.to === row.from)).toEqual([]);
}, 600_000);
