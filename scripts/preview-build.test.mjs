import { describe, expect, it } from "vitest";

import { deployKeyKind, previewBackendProblem, previewBuildProblem, productionKeyProblem } from "./preview-build.mjs";

const live = (url) => /stoic-gazelle-731|api\.selestial\.io/.test(url ?? "");
const PREVIEW_KEY = "preview:selestial:selestial-ai|not-a-real-key";
const PROD_KEY = "prod:stoic-gazelle-731|not-a-real-key";
const DEV_KEY = "dev:terrific-avocet-835|not-a-real-key";

describe("deploy key kinds", () => {
  it("tells preview, production and development keys apart", () => {
    expect(deployKeyKind(PREVIEW_KEY)).toBe("preview");
    expect(deployKeyKind(PROD_KEY)).toBe("prod");
    expect(deployKeyKind(DEV_KEY)).toBe("dev");
    expect(deployKeyKind("")).toBeNull();
    expect(deployKeyKind("opaque")).toBe("unknown");
  });
});

describe("a Vercel Preview build", () => {
  it("leaves production and local builds alone", () => {
    expect(previewBuildProblem({ VERCEL_ENV: "production", CONVEX_DEPLOY_KEY: PROD_KEY })).toBeNull();
    expect(previewBuildProblem({ CONVEX_DEPLOY_KEY: PROD_KEY })).toBeNull();
  });

  it("allows a preview with no deploy key, so an unconfigured preview still builds the site only", () => {
    expect(previewBuildProblem({ VERCEL_ENV: "preview" })).toBeNull();
  });

  it("refuses a production or development deploy key on Preview", () => {
    expect(previewBuildProblem({ VERCEL_ENV: "preview", CONVEX_DEPLOY_KEY: PROD_KEY })).toMatch(/preview deploy key/);
    expect(previewBuildProblem({ VERCEL_ENV: "preview", CONVEX_DEPLOY_KEY: DEV_KEY })).toMatch(/preview deploy key/);
    expect(previewBuildProblem({ VERCEL_ENV: "preview", CONVEX_DEPLOY_KEY: "opaque" })).toMatch(/preview deploy key/);
  });

  it("accepts a preview deploy key and Clerk development keys", () => {
    expect(
      previewBuildProblem(
        {
          VERCEL_ENV: "preview",
          CONVEX_DEPLOY_KEY: PREVIEW_KEY,
          NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_example",
          CLERK_SECRET_KEY: "sk_test_example",
        },
      ),
    ).toBeNull();
  });

  it("refuses production Clerk keys on Preview", () => {
    expect(previewBuildProblem({ VERCEL_ENV: "preview", NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_live_example" })).toMatch(/pk_test_/);
    expect(previewBuildProblem({ VERCEL_ENV: "preview", CLERK_PUBLISHABLE_KEY: "pk_live_example" })).toMatch(/pk_test_/);
    expect(previewBuildProblem({ VERCEL_ENV: "preview", CLERK_SECRET_KEY: "sk_live_example" })).toMatch(/sk_test_/);
  });
});

describe("the backend a preview deploy may publish", () => {
  it("accepts a preview deployment's own client address", () => {
    expect(previewBackendProblem("https://happy-otter-123.convex.cloud", live)).toBeNull();
  });

  it("refuses the live backend, the sandbox, a site address and a missing address", () => {
    expect(previewBackendProblem("https://stoic-gazelle-731.convex.cloud", live)).toMatch(/live backend/);
    expect(previewBackendProblem("https://api.selestial.io", live)).toMatch(/live backend/);
    expect(previewBackendProblem("https://terrific-avocet-835.convex.cloud", live)).toMatch(/sandbox/);
    expect(previewBackendProblem("https://happy-otter-123.convex.site", live)).toMatch(/convex.cloud/);
    expect(previewBackendProblem("", live)).toMatch(/without NEXT_PUBLIC_CONVEX_URL/);
  });
});

describe("the production deploy key", () => {
  it("leaves a production key and a missing key alone", () => {
    expect(productionKeyProblem({ VERCEL_ENV: "production", CONVEX_DEPLOY_KEY: PROD_KEY })).toBeNull();
    expect(productionKeyProblem({ VERCEL_ENV: "production" })).toBeNull();
    expect(productionKeyProblem({ VERCEL_ENV: "preview", CONVEX_DEPLOY_KEY: PREVIEW_KEY })).toBeNull();
  });

  it("refuses a preview or development key on Production", () => {
    expect(productionKeyProblem({ VERCEL_ENV: "production", CONVEX_DEPLOY_KEY: PREVIEW_KEY })).toMatch(/production deploy key/);
    expect(productionKeyProblem({ VERCEL_ENV: "production", CONVEX_DEPLOY_KEY: DEV_KEY })).toMatch(/production deploy key/);
    expect(productionKeyProblem({ VERCEL_ENV: "production", CONVEX_DEPLOY_KEY: "prod:terrific-avocet-835|x" })).toMatch(/live backend/);
  });
});
