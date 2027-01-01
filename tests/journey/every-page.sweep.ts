/**
 * Every page of the app, opened as the Owner of a company with real work in it, on a desk and on a phone (./everything.ts).
 *
 * EVERY_PAGE_OUT=<file> keeps what was found, page by page. EVERY_PAGE_ONLY=<pattern> opens some of them.
 */
import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";

import { addressesFor, juniper, lived, look, still, waiting } from "./everything";
import { begin, shot } from "./journey";

it("every page opens for a working company, on a desk and on a phone", async () => {
  const j = await begin();
  const report: { pattern: string; on: string; found: string[] }[] = [];
  const links = new Map<string, string>();
  try {
    const companyId = await juniper(j);
    const missing = await lived(j, companyId);
    if (missing.length) console.log("Not made:\n" + missing.join("\n"));
    const only = process.env.EVERY_PAGE_ONLY ? new RegExp(process.env.EVERY_PAGE_ONLY) : null;
    const all = (await addressesFor(j, companyId)).filter((row) => !only || only.test(row.pattern));
    for (const [on, viewport] of [["desk", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
      const { page } = await j.open("presenter", { viewport });
      for (const { pattern, at } of all) {
        if (!at) {
          if (on === "desk") report.push({ pattern, on, found: ["Juniper has no record for this page"] });
          continue;
        }
        const [problems, refusals] = [j.problems.length, j.bridge.refusals.length];
        const found: string[] = [];
        try {
          const from = Date.now();
          await page.goto(at);
          const opened = Date.now();
          await still(page);
          const took = { open: opened - from, settle: Date.now() - opened, waiting: await waiting(page) };
          if (process.env.EVERY_PAGE_TIMES) console.log(pattern, JSON.stringify(took).slice(0, 400));
          const seen = await page.evaluate(look);
          found.push(...seen.found);
          for (const link of seen.links) if (!links.has(link)) links.set(link, pattern);
          for (const row of await waiting(page)) found.push(`never answered: ${row.slice(0, 200)}`);
          if (seen.words < 200) found.push(`almost nothing on it (${seen.words} letters)`);
          await shot(page, `${pattern.slice(1).replace(/[^\w-]+/g, "_")}-${on}`);
        } catch (error) {
          found.push(`could not be looked at: ${(error as Error).message.split("\n")[0]}`);
        }
        for (const row of j.bridge.refusals.slice(refusals)) found.push(`refused ${row.name}: ${row.message.slice(0, 200)}`);
        for (const row of j.problems.slice(problems)) found.push(row.slice(0, 300));
        report.push({ pattern, on, found: [...new Set(found)] });
      }
      await page.context().close();
    }
  } finally {
    if (process.env.EVERY_PAGE_OUT) writeFileSync(process.env.EVERY_PAGE_OUT, JSON.stringify({ report, links: [...links] }, null, 1));
    await j.close();
  }
  expect(report.filter((row) => row.found.length).map((row) => `${row.pattern} on a ${row.on}: ${row.found.join("; ")}`)).toEqual([]);
}, 1_800_000);
