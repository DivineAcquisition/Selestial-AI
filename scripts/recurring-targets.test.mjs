/** Recurring's load, restore and browser tests refuse anything that could be real, without connecting to it. */
import { expect, it } from "vitest";

import { providerBlocked } from "./recurring.mjs";
import { bare, permitted, refusedTarget } from "../tests/recurring/targets.mjs";

it("takes a backend on this machine", () => {
  expect(refusedTarget("http://127.0.0.1:3210", { PATH: "/bin" })).toBeNull();
  expect(permitted("http://127.0.0.1:3210/", {})).toBe("http://127.0.0.1:3210");
});

it.each([
  "https://stoic-gazelle-731.convex.cloud",
  "https://terrific-avocet-835.convex.cloud",
  "https://terrific-avocet-835.convex.site",
  "https://sandbox.selestial.io",
  "https://selestial-sandbox.example.com",
  "http://localhost:3210",
  "http://127.0.0.1.example.com:3210",
  "http://127.0.0.1",
  "http://127.0.0.1:80",
  "http://user:pass@127.0.0.1:3210",
  "http://127.0.0.1:3210/?to=https://stoic-gazelle-731.convex.cloud",
  "http://0.0.0.0:3210",
  "http://10.0.0.4:3210",
  "https://api.stripe.com",
  "",
  undefined,
])("refuses %s", (address) => {
  expect(refusedTarget(address, {})).toBeTruthy();
  expect(() => permitted(address, {})).toThrow(/Refused/);
});

it("refuses to start with a real key beside it, and says which by name only", () => {
  const why = refusedTarget("http://127.0.0.1:3210", { CONVEX_PROD_DEPLOY_KEY: "prod:secret-value", STRIPE_SECRET_KEY: "sk_live_x" });
  expect(why).toContain("CONVEX_PROD_DEPLOY_KEY");
  expect(why).not.toMatch(/secret-value|sk_live/);
  expect(Object.keys(bare({ CONVEX_PROD_DEPLOY_KEY: "x", STRIPE_SECRET_KEY: "y", PATH: "/bin" }))).toEqual(["PATH"]);
});

it("never starts the provider's suite with a live key, and says what is missing without one", () => {
  expect(providerBlocked({ RECURRING_STRIPE_TEST_KEY: "sk_live_abc" })).toMatch(/live key/);
  expect(providerBlocked({ RECURRING_STRIPE_TEST_KEY: "rk_live_abc" })).toMatch(/live key/);
  expect(providerBlocked({})).toMatch(/Blocked/);
  expect(providerBlocked({ RECURRING_STRIPE_TEST_KEY: "sk_test_abc" })).toMatch(/RECURRING_STRIPE_TEST_ACCOUNT/);
});
