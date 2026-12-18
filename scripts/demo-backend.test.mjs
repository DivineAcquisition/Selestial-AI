import { describe, expect, it } from "vitest";

import { DEMO_CLERK_ISSUER, DEMO_ORIGIN, demoBackendPlan } from "./demo-backend.mjs";

describe("the demo backend's deploy plan", () => {
  it("accepts the demo's own production key and plans the demo's settings for it", () => {
    const plan = demoBackendPlan({ CONVEX_DEPLOY_KEY: "prod:quiet-heron-412|abc", DEMO_PRESENTERS: " Founder@Example.com , second@example.com" });
    expect(plan.problem).toBeUndefined();
    expect(plan.deployment).toBe("quiet-heron-412");
    expect(plan.kind).toBe("prod");
    expect(plan.settings).toEqual({
      PRESENTER_DEMO: "on",
      DEMO_DEPLOYMENT: "quiet-heron-412",
      CLERK_JWT_ISSUER_DOMAIN: DEMO_CLERK_ISSUER,
      LINK_ORIGIN: DEMO_ORIGIN,
      SITE_ORIGIN: DEMO_ORIGIN,
      APP_ORIGIN: DEMO_ORIGIN,
      DEMO_PRESENTERS: "founder@example.com,second@example.com",
    });
  });

  it("leaves the deployment's own presenters as they are when none are given", () => {
    expect("DEMO_PRESENTERS" in demoBackendPlan({ CONVEX_DEPLOY_KEY: "prod:quiet-heron-412|abc" }).settings).toBe(false);
  });

  it("refuses the live and the shared backend's keys", () => {
    expect(demoBackendPlan({ CONVEX_DEPLOY_KEY: "prod:stoic-gazelle-731|abc" }).problem).toMatch(/live backend/);
    expect(demoBackendPlan({ CONVEX_DEPLOY_KEY: "dev:terrific-avocet-835|abc" }).problem).toMatch(/shared work-in-progress/);
    expect(demoBackendPlan({ CONVEX_DEPLOY_KEY: "prod:terrific-avocet-835|abc" }).problem).toMatch(/shared work-in-progress/);
  });

  it("accepts the demo project's development key, the deployment the demo runs on", () => {
    const plan = demoBackendPlan({ CONVEX_DEPLOY_KEY: "dev:calm-lynx-77|abc" });
    expect(plan.problem).toBeUndefined();
    expect(plan.kind).toBe("dev");
    expect(plan.settings.DEMO_DEPLOYMENT).toBe("calm-lynx-77");
  });

  it("refuses a missing, preview or malformed key", () => {
    expect(demoBackendPlan({}).problem).toMatch(/CONVEX_DEMO_DEPLOY_KEY/);
    expect(demoBackendPlan({ CONVEX_DEPLOY_KEY: "preview:team:project|abc" }).problem).toMatch(/not a deploy key for one deployment/);
    expect(demoBackendPlan({ CONVEX_DEPLOY_KEY: "nonsense" }).problem).toMatch(/not a deploy key/);
  });

  it("refuses presenters that are not email addresses", () => {
    expect(demoBackendPlan({ CONVEX_DEPLOY_KEY: "prod:quiet-heron-412|abc", DEMO_PRESENTERS: "not an email" }).problem).toMatch(/email addresses/);
  });
});
