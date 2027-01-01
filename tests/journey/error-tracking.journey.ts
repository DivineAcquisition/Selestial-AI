/**
 * Error tracking with a real page full of a company's records: a screen breaks, and everything the browser would send
 * to Sentry is read here. It has to say what broke and where, and hold nobody's name, address, phone or link.
 */
import { inflateSync } from "node:zlib";
import { afterEach, beforeEach, expect, it } from "vitest";

import { juniper, still } from "./everything";
import { begin, type Journey } from "./journey";

/** What was sent, as text. The recording itself is packed: after its "segment_id" line. */
function readable(body: Buffer) {
  const at = body.indexOf('{"segment_id"');
  if (at < 0) return body.toString("utf8");
  const from = body.indexOf("\n", at) + 1;
  return body.subarray(0, from).toString("utf8") + inflateSync(body.subarray(from)).toString("utf8");
}

let j: Journey;
beforeEach(async () => {
  j = await begin();
}, 120_000);
afterEach(() => j.close());

it("says what broke, and nothing about anyone", async () => {
  await juniper(j);
  const { page, context } = await j.open("presenter");
  const sent: string[] = [];
  await context.route(/\/api\/1\/envelope\//, async (route) => {
    sent.push(readable(route.request().postDataBuffer()!));
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await context.addInitScript((origin) => Object.assign(window, { __sentryDsn: `${origin.replace("//", "//key@")}/1`, __release: "abc123" }), j.bridge.url);

  await page.goto("/app/clients?claim=a-secret-in-the-address");
  await still(page);
  const names = await page.evaluate(() => [...new Set((document.querySelector("main")?.innerText ?? "").match(/\b[A-Z][a-z]+ [A-Z][a-z]{3,}\b/g) ?? [])]);
  const people = await j.t.run(async (ctx) => (await ctx.db.query("customers").collect()).flatMap((row) => [row.name, row.email, row.phone]).filter((value): value is string => (value?.length ?? 0) > 5));
  expect(names.filter((name) => people.some((person) => person.includes(name))).length, "the page really shows clients").toBeGreaterThan(3);
  expect(sent, "nothing is sent while nothing is wrong").toEqual([]);

  // A screen that fails, as one a person meets.
  j.bridge.broken.set("clients:needYou", "fails");
  await page.reload();
  await page.getByRole("region", { name: "Page recovery" }).waitFor({ timeout: 20_000 });
  await expect.poll(() => sent.some((row) => row.includes('"type":"event"')) && sent.some((row) => row.includes("replay_recording")), { timeout: 20_000 }).toBe(true);

  const all = sent.join("\n");
  expect(all, "a recording of this page, and not an empty one").toMatch(/"textContent":"[*\s]*\*{4,}/);
  const event = sent.find((row) => row.includes('"type":"event"'))!;
  expect(event).toMatch(/clients:needYou|Server Error|did not answer/);
  expect(event).toContain('"area":"app.render"');
  expect(event).toContain('"route":"/app/clients"');
  expect(event).toContain('"release":"abc123"');
  expect(people.filter((value) => all.includes(value)), "a client's details").toEqual([]);
  expect(all).not.toContain("a-secret-in-the-address");
  const owner = await j.t.run(async (ctx) => (await ctx.db.query("members").collect()).flatMap((row) => [row.name, row.email]).filter(Boolean));
  expect(owner.filter((value) => all.includes(value)), "someone on the team").toEqual([]);
}, 240_000);
