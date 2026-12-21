import { describe, expect, it } from "vitest";

import { PRODUCTION_DEPLOYMENTS } from "../convex/lib/environment";
import { SHARED_WORK_DEPLOYMENTS as SHARED_IN_BACKEND } from "../convex/lib/presenter/identity";
import { LIVE_DEPLOYMENTS, presenterDemoProblem, sandboxBuildProblem, SHARED_WORK_DEPLOYMENTS } from "./presenter-demo-build.mjs";

const live = (url) => /stoic-gazelle-731|api\.selestial\.io/.test(url ?? "");

describe("a presenter demo build", () => {
  it("leaves every other build alone", () => {
    expect(presenterDemoProblem({ NEXT_PUBLIC_CONVEX_URL: "https://stoic-gazelle-731.convex.cloud" }, live)).toBeNull();
  });

  it("runs only against the demo's own backend", () => {
    const demo = { NEXT_PUBLIC_PRESENTER_DEMO: "on" };
    expect(presenterDemoProblem({ ...demo, NEXT_PUBLIC_CONVEX_URL: "https://juniper-demo-123.convex.cloud" }, live)).toBeNull();
    expect(presenterDemoProblem(demo, live)).toMatch(/not set/);
    expect(presenterDemoProblem({ ...demo, NEXT_PUBLIC_CONVEX_URL: "https://stoic-gazelle-731.convex.cloud" }, live)).toMatch(/live backend/);
    expect(presenterDemoProblem({ ...demo, NEXT_PUBLIC_CONVEX_URL: "https://api.selestial.io" }, live)).toMatch(/live backend/);
    expect(presenterDemoProblem({ ...demo, NEXT_PUBLIC_CONVEX_URL: "https://terrific-avocet-835.convex.cloud" }, live)).toMatch(/shared/);
    expect(presenterDemoProblem({ ...demo, NEXT_PUBLIC_CONVEX_URL: "https://juniper-demo-123.convex.cloud", CONVEX_DEPLOY_KEY: "prod:stoic-gazelle-731|secret" }, live)).toMatch(/CONVEX_DEPLOY_KEY/);
  });
});

describe("a sandbox build", () => {
  it("leaves every other build alone", () => {
    expect(sandboxBuildProblem({ NEXT_PUBLIC_CONVEX_URL: "https://stoic-gazelle-731.convex.cloud" }, live)).toBeNull();
  });

  it("runs only against the sandbox's own backend, and is never also the demo", () => {
    const sandbox = { NEXT_PUBLIC_SANDBOX: "on" };
    expect(sandboxBuildProblem({ ...sandbox, NEXT_PUBLIC_CONVEX_URL: "https://quiet-sandbox-456.convex.cloud" }, live)).toBeNull();
    expect(sandboxBuildProblem(sandbox, live)).toMatch(/not set/);
    expect(sandboxBuildProblem({ ...sandbox, NEXT_PUBLIC_CONVEX_URL: "https://stoic-gazelle-731.convex.cloud" }, live)).toMatch(/live backend/);
    // The shared development backend is the sandbox's own; the demo still refuses it.
    expect(sandboxBuildProblem({ ...sandbox, NEXT_PUBLIC_CONVEX_URL: "https://terrific-avocet-835.convex.cloud" }, live)).toBeNull();
    expect(sandboxBuildProblem({ ...sandbox, NEXT_PUBLIC_CONVEX_URL: "https://terrific-avocet-835.convex.cloud", CONVEX_DEPLOY_KEY: "dev:terrific-avocet-835|abc" }, live)).toMatch(/shared/);
    expect(sandboxBuildProblem({ ...sandbox, NEXT_PUBLIC_PRESENTER_DEMO: "on", NEXT_PUBLIC_CONVEX_URL: "https://quiet-sandbox-456.convex.cloud" }, live)).toMatch(/both on/);
    expect(sandboxBuildProblem({ ...sandbox, NEXT_PUBLIC_CONVEX_URL: "https://quiet-sandbox-456.convex.cloud", CONVEX_DEPLOY_KEY: "prod:stoic-gazelle-731|secret" }, live)).toMatch(/CONVEX_DEPLOY_KEY/);
  });
});

describe("the lists the build and the backend share", () => {
  it("agree", () => {
    expect(SHARED_WORK_DEPLOYMENTS).toEqual([...SHARED_IN_BACKEND]);
    expect(LIVE_DEPLOYMENTS).toEqual([...PRODUCTION_DEPLOYMENTS]);
  });
});
