/**
 * Every test starts with billing connected to a stand-in for Autumn's sandbox and the test rate card, so
 * AI work can run. A test about billing itself reaches the stand-in through `billing` below, or unsets
 * AUTUMN_SECRET_KEY to see the "not connected" state.
 */
import { afterEach, beforeEach } from "vitest";

import { setAutumnTransportForTests } from "../convex/lib/billing/autumn";
import { fakeAutumn } from "./fakeAutumn";

export let billing = fakeAutumn();

beforeEach(() => {
  billing = fakeAutumn();
  process.env.AUTUMN_SECRET_KEY = "am_sk_test_fake_key_for_tests";
  process.env.BILLING_RATE_CARD = "fixture-2026-11";
  // The early-user offer's switch (convex/lib/billing/earlyOffer.ts): on in tests, so the offer is exercised.
  process.env.EARLY_OFFER = "on";
  // Agents take events by default in production (agents/runtime/takeover.ts). Tests start with the older workflows
  // doing that work, as each workflow's own tests expect; a test about the default turns it back on.
  process.env.AGENT_EVENTS_DEFAULT = "off";
  setAutumnTransportForTests(billing.fetch);
});

afterEach(() => {
  setAutumnTransportForTests(null);
  delete process.env.AUTUMN_SECRET_KEY;
  delete process.env.BILLING_RATE_CARD;
  delete process.env.BILLING_TOP_UP_PACKS;
  delete process.env.EARLY_OFFER;
  delete process.env.AGENT_EVENTS_DEFAULT;
});
