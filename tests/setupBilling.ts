/**
 * Every test starts with billing connected to a stand-in for Autumn's sandbox and the test rate card, so
 * AI work can run. A test about billing itself reaches the stand-in through `billing` below, or unsets
 * AUTUMN_SECRET_KEY to see the "not connected" state.
 */
import { afterEach, beforeEach } from "vitest";

import { setUnitTariffForTests } from "../convex/lib/aiBudget/tariffs";
import { setAutumnTransportForTests } from "../convex/lib/billing/autumn";
import { fakeAutumn } from "./fakeAutumn";

export let billing = fakeAutumn();

/**
 * Work that is off in the product because its most possible cost isn't known (convex/lib/aiBudget/tariffs.ts). Tests of it
 * run with a made-up price; convex/aiBudget.test.ts takes these away and checks that each is then refused.
 */
export const TEST_PRICES: Record<string, number> = {
  "openai:gpt-image-2.6-sunburst:image": 200_000,
  "openai:gpt-image-2.6-flare:image": 100_000,
  "google:gemini-omni-1.2-flash:second": 100_000,
  "google:gemini-3.8-flash:request": 100_000,
  "xai:grok-4.7:request": 500_000,
  "anthropic:web_search_20260209:request": 500_000,
};

beforeEach(() => {
  billing = fakeAutumn();
  for (const [id, micros] of Object.entries(TEST_PRICES)) setUnitTariffForTests(id, micros);
  process.env.AUTUMN_SECRET_KEY = "am_sk_test_fake_key_for_tests";
  process.env.BILLING_RATE_CARD = "fixture-2026-11";
  // The early-user offer's switch (convex/lib/billing/earlyOffer.ts): on in tests, so the offer is exercised.
  process.env.EARLY_OFFER = "on";
  // Agents take events by default in production (agents/runtime/takeover.ts). Tests start with the older workflows
  // doing that work, as each workflow's own tests expect; a test about the default turns it back on.
  process.env.AGENT_EVENTS_DEFAULT = "off";
  // The free trial (convex/lib/billing/trial.ts) is on by default in production. Off in tests, so a first purchase is
  // paid the day it is made; tests about the trial (convex/operateOffer.test.ts and others) delete this.
  process.env.FREE_TRIAL = "off";
  setAutumnTransportForTests(billing.fetch);
});

afterEach(() => {
  setAutumnTransportForTests(null);
  delete process.env.AUTUMN_SECRET_KEY;
  delete process.env.BILLING_RATE_CARD;
  delete process.env.BILLING_TOP_UP_PACKS;
  delete process.env.EARLY_OFFER;
  delete process.env.FREE_TRIAL;
  delete process.env.AGENT_EVENTS_DEFAULT;
});
