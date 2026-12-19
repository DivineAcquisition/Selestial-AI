import { describe, expect, it } from "vitest";

import { blocksExternal, isLiveOrigin, isPresenter, modelChoice, presenterEnvironment, presenterGate, sandboxEnvironment } from "./identity";

const demo = { CONVEX_CLOUD_URL: "https://juniper-demo-123.convex.cloud", PRESENTER_DEMO: "on", DEMO_DEPLOYMENT: "juniper-demo-123", DEMO_PRESENTERS: "Malik@Example.com" };

describe("which backend is the presenter demo", () => {
  it("is off with no demo settings, and on production whatever its settings say", () => {
    expect(presenterEnvironment({ CONVEX_CLOUD_URL: "https://juniper-demo-123.convex.cloud" })).toEqual({ state: "off" });
    expect(presenterEnvironment({ ...demo, CONVEX_CLOUD_URL: "https://stoic-gazelle-731.convex.cloud", DEMO_DEPLOYMENT: "stoic-gazelle-731" })).toMatchObject({ state: "off", ignored: expect.stringContaining("production") });
    expect(blocksExternal({ CONVEX_CLOUD_URL: "https://stoic-gazelle-731.convex.cloud", ...{ PRESENTER_DEMO: "on", DEMO_DEPLOYMENT: "stoic-gazelle-731" } })).toBe(false);
  });

  it("is the demo only when both settings name this deployment", () => {
    expect(presenterEnvironment(demo)).toEqual({ state: "demo", deployment: "juniper-demo-123" });
    expect(presenterEnvironment({ ...demo, CONVEX_CLOUD_URL: "http://127.0.0.1:3210", DEMO_DEPLOYMENT: "local" })).toEqual({ state: "demo", deployment: "local" });
  });

  it("is unsafe, and closed, when the settings are missing, inconsistent or point at the shared backend", () => {
    const unsafe = (env: Record<string, string | undefined>) => presenterEnvironment(env).state;
    expect(unsafe({ ...demo, PRESENTER_DEMO: "yes" })).toBe("unsafe");
    expect(unsafe({ ...demo, PRESENTER_DEMO: undefined })).toBe("unsafe");
    expect(unsafe({ ...demo, DEMO_DEPLOYMENT: undefined })).toBe("unsafe");
    expect(unsafe({ ...demo, DEMO_DEPLOYMENT: "another-deployment-1" })).toBe("unsafe");
    expect(unsafe({ ...demo, CONVEX_CLOUD_URL: undefined })).toBe("unsafe");
    expect(unsafe({ ...demo, CONVEX_CLOUD_URL: "https://terrific-avocet-835.convex.cloud", DEMO_DEPLOYMENT: "terrific-avocet-835" })).toBe("unsafe");
    expect(unsafe({ ...demo, CONVEX_CLOUD_URL: "http://127.0.0.1:3210" })).toBe("unsafe");
    for (const env of [{ ...demo, PRESENTER_DEMO: "yes" }, { ...demo, DEMO_DEPLOYMENT: "x" }]) {
      expect(blocksExternal(env)).toBe(true);
      expect(presenterGate({ email: "malik@example.com", emailVerified: true }, env)).toBe("closed");
    }
  });
});

describe("which backend is the sandbox", () => {
  it("is the shared development backend when its settings name it, and the demo still never is", () => {
    const shared = { CONVEX_CLOUD_URL: "https://terrific-avocet-835.convex.cloud", SANDBOX: "on", SANDBOX_DEPLOYMENT: "terrific-avocet-835" };
    expect(sandboxEnvironment(shared)).toEqual({ state: "sandbox", deployment: "terrific-avocet-835" });
    expect(blocksExternal(shared)).toBe(false);
    expect(sandboxEnvironment({ ...shared, SANDBOX_DEPLOYMENT: "another-deployment-1" }).state).toBe("unsafe");
    expect(presenterEnvironment({ CONVEX_CLOUD_URL: shared.CONVEX_CLOUD_URL, PRESENTER_DEMO: "on", DEMO_DEPLOYMENT: "terrific-avocet-835" }).state).toBe("unsafe");
  });
});

describe("who may present", () => {
  it("takes a confirmed address on the list, in any case, and no one else", () => {
    expect(isPresenter({ email: "malik@example.com", emailVerified: true }, demo)).toBe(true);
    expect(isPresenter({ email: "malik@example.com", emailVerified: false }, demo)).toBe(false);
    expect(isPresenter({ email: "someone@example.com", emailVerified: true }, demo)).toBe(false);
    expect(isPresenter(null, demo)).toBe(false);
    expect(presenterGate({ email: "someone@example.com", emailVerified: true }, demo)).toBe("not_presenter");
    expect(presenterGate({ email: "malik@example.com", emailVerified: true }, demo)).toBeNull();
    // Off the demo, the gate changes nothing for anyone.
    expect(presenterGate(null, { CONVEX_CLOUD_URL: demo.CONVEX_CLOUD_URL })).toBeNull();
  });
});

describe("what the demo changes", () => {
  it("never builds a link on the live product", () => {
    expect(isLiveOrigin("https://selestial.io")).toBe(true);
    expect(isLiveOrigin("https://link.selestial.io/c/x")).toBe(true);
    expect(isLiveOrigin("https://demo.selestial.io")).toBe(false);
    expect(isLiveOrigin("http://localhost:3000")).toBe(false);
  });

  it("makes every agent use its prepared responses", () => {
    const before = { ...process.env };
    try {
      Object.assign(process.env, demo, { SALES_MODEL: "claude" });
      expect(modelChoice("SALES_MODEL")).toBe("mock");
      delete process.env.PRESENTER_DEMO;
      delete process.env.DEMO_DEPLOYMENT;
      expect(modelChoice("SALES_MODEL")).toBe("claude");
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
      Object.assign(process.env, before);
    }
  });
});
