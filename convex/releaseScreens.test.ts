/**
 * What HQ's Release notes screens are drawn from in the browser checks (tests/interaction/check-releases.mjs): the real
 * functions' own answers over made-up notes and people, so a screen is never checked against a shape the backend doesn't
 * return. After changing what a function returns: WRITE_RELEASE_SCREENS=1 npx vitest run convex/releaseScreens.test.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import { HOUR, releaseEnv, report, ship, TUESDAY_9AM, wait, world } from "../tests/releaseHarness";
import { SAMPLE_NOTES } from "../tests/releaseSamples";
import { api } from "./_generated/api";

const FIXTURE = join(__dirname, "../tests/fixtures/releaseScreens.json");
const SAMPLES = join(__dirname, "../docs/releases/samples");
const writing = process.env.WRITE_RELEASE_SCREENS === "1";

let undo: () => void;
beforeEach(() => {
  undo = releaseEnv();
});
afterEach(() => undo());

it("the screens' answers and the sample emails are what the backend gives now", async () => {
  const w = await world();
  const full = await w.company("Harbor Pine", "operate");
  await w.member(full, "olive@one.test");
  await w.member(full, "max@one.test", { frequency: "monthly" }, { role: "manager" });
  await w.member(await w.company("Hiring Co", "recruiter"), "rita@one.test");
  await w.open();
  await w.hq.mutation(api.releases.saveSettings, { timezone: "America/New_York", weekly: { prepare: true, weekday: 5, minute: 600 }, monthly: { prepare: false, minute: 600 } });
  const [dispatch, recruiter, square] = SAMPLE_NOTES;
  ship([square, recruiter]);

  const sentId = await w.draft([square.id]);
  await w.approve(sentId);
  await wait(w.t, HOUR);
  await report(w, "olive@one.test", "delivered");
  ship([dispatch]);
  const digest = await w.draft([dispatch.id, recruiter.id], "weekly");
  await w.approve(digest, "schedule", TUESDAY_9AM + 73 * HOUR);
  const waiting = await w.hq.query(api.releases.get, { editionId: digest });
  await w.hq.mutation(api.releases.withdraw, { editionId: digest });

  const answers = {
    "releases:overview": await w.hq.query(api.releases.overview, {}),
    "releases:settings": await w.hq.query(api.releases.settings, {}),
    editing: { get: await w.hq.query(api.releases.get, { editionId: digest }), audience: await w.hq.query(api.releases.audience, { editionId: digest }), preview: await w.hq.query(api.releases.preview, { editionId: digest }) },
    scheduled: { get: waiting, preview: null, audience: null },
    sent: { get: await w.hq.query(api.releases.get, { editionId: sentId }), preview: await w.hq.query(api.releases.preview, { editionId: sentId }), audience: null },
  };
  const text = `${JSON.stringify(answers, null, 1)}\n`;
  // Nobody's address is in anything HQ is shown.
  expect(text).not.toMatch(/@one\.test/);
  const of = (id: string) => answers.editing.preview!.find((row) => row.id === id)!.email!;
  const files = { "email-full-platform.html": of("full").html, "email-dispatch-only.html": of("dispatch").html, "email-full-platform.txt": of("full").text, "email-dispatch-only.txt": of("dispatch").text };
  if (writing) {
    writeFileSync(FIXTURE, text);
    mkdirSync(SAMPLES, { recursive: true });
    for (const [name, content] of Object.entries(files)) writeFileSync(join(SAMPLES, name), content);
  }
  expect(readFileSync(FIXTURE, "utf8")).toBe(text);
  for (const [name, content] of Object.entries(files)) expect(readFileSync(join(SAMPLES, name), "utf8"), name).toBe(content);
  expect(of("dispatch").text).not.toContain(recruiter.title);
  expect(of("full").text).toContain(recruiter.title);
}, 30_000);
