/** Shared by the presenter demo's tests (convex/presenter*.test.ts). Never bundled into a deployment. */
import { afterEach, beforeEach, expect, vi } from "vitest";

import { api } from "../convex/_generated/api";
import type { ScenarioId } from "../convex/lib/presenter/schema";
import { person, type T } from "./harness";

/** A backend that is the presenter demo: its settings name its own deployment. */
export const DEMO_ENV = {
  CONVEX_CLOUD_URL: "https://juniper-demo-123.convex.cloud",
  PRESENTER_DEMO: "on",
  DEMO_DEPLOYMENT: "juniper-demo-123",
  DEMO_PRESENTERS: "presenter@example.com, second@example.com",
  ACTION_LINK_SECRET: "presenter-demo-test-secret-0123456789abcdef",
  PUBLIC_FORM_SECRET: "presenter-demo-test-form-secret-0123456789",
  LINK_ORIGIN: "http://localhost:3000",
} as const;

/** Tuesday, December 8, 2026, 9:00 in Chicago. */
export const DEMO_NOW = Date.UTC(2026, 11, 8, 15, 0);

export const presenter = person("presenter");
export const secondPresenter = person("second");
export const outsider = person("outsider");

/** Puts the demo settings and fake time in place for each test of the file, and takes them away after. */
export function demoBackendForEachTest(now = DEMO_NOW) {
  // A reset builds a whole company through the product: far longer than vitest's 5-second default.
  vi.setConfig({ testTimeout: 180_000 });
  let saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    saved = Object.fromEntries(Object.keys(DEMO_ENV).map((key) => [key, process.env[key]]));
    Object.assign(process.env, DEMO_ENV);
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

/** Work due within this long is what a presenter sees happen; anything later is planned for another time of day. */
const SOON = 60 * 60_000;

/**
 * Runs what is scheduled for now (sends, agent runs, their follow-ons) to the end. Work planned for later in the day, such
 * as the 5:30 PM recap of what agents did, stays planned: running it here would move the clock past the links' ends.
 */
export async function settle(t: T) {
  const until = Date.now() + SOON;
  for (let i = 0; i < 1_000; i += 1) {
    await t.finishInProgressScheduledFunctions();
    const due = await t.run(async (ctx) => {
      const waiting = (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.state.kind === "pending" && job.scheduledTime <= until);
      return waiting.length ? Math.min(...waiting.map((job) => job.scheduledTime)) : null;
    });
    if (due === null) return;
    vi.advanceTimersByTime(Math.max(1, due - Date.now()));
  }
  expect.fail("Scheduled work kept making more work.");
}

export async function resetAs(t: T, who = presenter) {
  const made = await t.withIdentity(who).action(api.presenter.reset, { confirm: "RESET" });
  await settle(t);
  return made;
}

/**
 * Starts a scenario and presses Advance until it is complete, as a presenter would, doing the presenter's own
 * steps with `act` when Advance says it is their turn. Returns every answer Advance gave.
 */
export async function playScenario(t: T, scenario: ScenarioId, act: (step: string) => Promise<void> = async () => {}, maxClicks = 25) {
  const as = t.withIdentity(presenter);
  await as.action(api.presenter.startScenario, { scenario });
  await settle(t);
  const said: string[] = [];
  for (let i = 0; i < maxClicks; i += 1) {
    const result = await as.action(api.presenter.advance, { scenario });
    said.push(result.words);
    await settle(t);
    if (result.done) return said;
    if (!result.moved) {
      const session = await as.query(api.presenter.session, {});
      const state = session.scenarios.find((row) => row.id === scenario)!;
      const step = state.steps[state.state!.step];
      if (step.who === "presenter") await act(step.key);
      await settle(t);
    }
  }
  expect.fail(`The ${scenario} scenario did not finish:\n${said.join("\n")}`);
}
