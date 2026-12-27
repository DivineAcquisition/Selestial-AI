/** @vitest-environment edge-runtime */
/**
 * The sandbox's integration controls and the environment health panel (docs/environments/02-sandbox.md): every
 * outside service is off until a Founder lists its host, billing is simulated until then, and the health panel
 * reports what each part is without showing any setting's value.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import { autumnConfig } from "./lib/billing/autumn";
import { installFirewall, simulatesBilling } from "./lib/presenter/identity";
import { SANDBOX_NO_NETWORK, sandboxAllowedHosts, sandboxIntegrationStates } from "./lib/presenter/sandboxIntegrations";
import { person, refusal, start } from "../tests/harness";

const founder = person("founder");
const editor = person("editor");

const SANDBOX_ENV = {
  CONVEX_CLOUD_URL: "https://quiet-sandbox-456.convex.cloud",
  SANDBOX: "on",
  SANDBOX_DEPLOYMENT: "quiet-sandbox-456",
  SANDBOX_FOUNDERS: "founder@example.com",
  LINK_ORIGIN: "https://sandbox.selestial.io",
  ACTION_LINK_SECRET: "sandbox-link-secret-0123456789abcdef",
  PUBLIC_FORM_SECRET: "sandbox-form-secret-0123456789abcdef",
  CLERK_JWT_ISSUER_DOMAIN: "https://sandbox-clerk.example.com",
  AUTUMN_SECRET_KEY: "am_sk_test_sandbox_not_real",
} as const;
const OTHER = ["SANDBOX_ALLOWED_HOSTS", "SANDBOX_LIVE_AI", "MESSAGING_PROVIDER", "TEST_RECIPIENTS"];

let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries([...Object.keys(SANDBOX_ENV), ...OTHER].map((key) => [key, process.env[key]]));
  Object.assign(process.env, SANDBOX_ENV);
  for (const key of OTHER) delete process.env[key];
});
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("integrations on the sandbox", () => {
  it("are all off until a Founder lists a host, and a listed host is the only one let through", async () => {
    const reached: string[] = [];
    const target = { fetch: (async (input: string) => (reached.push(input), new Response("ok"))) as unknown as typeof fetch };
    installFirewall(target);
    await expect(target.fetch("https://api.telnyx.com/v2/messages")).rejects.toThrow(SANDBOX_NO_NETWORK);
    await expect(target.fetch("https://graph.facebook.com/v19.0/x/events")).rejects.toThrow(SANDBOX_NO_NETWORK);
    process.env.SANDBOX_ALLOWED_HOSTS = "api.telnyx.com, *.stripe.com, https://api.resend.com, not a host";
    expect(sandboxAllowedHosts()).toEqual(["api.telnyx.com"]);
    await target.fetch("https://api.telnyx.com/v2/messages");
    await expect(target.fetch("https://api.stripe.com/v1/charges")).rejects.toThrow(SANDBOX_NO_NETWORK);
    await expect(target.fetch("https://api.resend.com/emails")).rejects.toThrow(SANDBOX_NO_NETWORK);
    expect(reached).toEqual(["https://api.telnyx.com/v2/messages"]);
    expect(sandboxIntegrationStates().integrations.find((row) => row.key === "texting")?.state).toBe("on");
    expect(sandboxIntegrationStates().integrations.find((row) => row.key === "google")?.state).toBe("off");
  });

  it("reads its own sign-in service's public keys, and nothing else there", async () => {
    const target = { fetch: (async () => new Response("ok")) as unknown as typeof fetch };
    installFirewall(target);
    await expect(target.fetch("https://sandbox-clerk.example.com/.well-known/jwks.json")).resolves.toBeInstanceOf(Response);
    for (const url of ["https://sandbox-clerk.example.com/v1/client", "https://other-clerk.example.com/.well-known/jwks.json", "https://sandbox-clerk.example.com/.well-known/jwks.json?x=1"]) await expect(target.fetch(url)).rejects.toThrow(SANDBOX_NO_NETWORK);
  });

  it("simulate billing until Autumn's host is listed, and then use only a test key", () => {
    expect(simulatesBilling()).toBe(true);
    expect(autumnConfig()).toEqual({ secretKey: "am_sk_test_presenter_demo", env: "sandbox" });
    process.env.SANDBOX_ALLOWED_HOSTS = "api.useautumn.com";
    expect(simulatesBilling()).toBe(false);
    expect(autumnConfig()).toEqual({ secretKey: "am_sk_test_sandbox_not_real", env: "sandbox" });
    process.env.AUTUMN_SECRET_KEY = "am_sk_live_not_real";
    expect(autumnConfig()).toBeNull();
  });

  it("change nothing on production, where the firewall passes every request as before", async () => {
    Object.assign(process.env, { CONVEX_CLOUD_URL: "https://stoic-gazelle-731.convex.cloud", SANDBOX_DEPLOYMENT: "stoic-gazelle-731" });
    const target = { fetch: (async () => new Response("ok")) as unknown as typeof fetch };
    installFirewall(target);
    await expect(target.fetch("https://api.telnyx.com/v2/messages")).resolves.toBeInstanceOf(Response);
    expect(simulatesBilling()).toBe(false);
  });
});

describe("environment health", () => {
  it("tells a Founder what each part is, without any setting's value", async () => {
    const t = start();
    const report = await t.withIdentity(founder).query(api.environmentHealth.health, {});
    expect(report.kind).toBe("sandbox");
    const byKey = Object.fromEntries(report.checks.map((row) => [row.key, row]));
    expect(byKey.ai.state).toBe("simulated");
    expect(byKey.billing.state).toBe("simulated");
    expect(byKey.links.state).toBe("ok");
    expect(report.integrations?.every((row) => row.state === "off")).toBe(true);
    const text = JSON.stringify(report);
    for (const secret of [SANDBOX_ENV.ACTION_LINK_SECRET, SANDBOX_ENV.PUBLIC_FORM_SECRET, SANDBOX_ENV.AUTUMN_SECRET_KEY]) expect(text).not.toContain(secret);
  });

  it("is only for roles that may see it, and does not exist on production", async () => {
    const t = start();
    expect(await refusal(t.withIdentity(editor).query(api.environmentHealth.health, {}))).not.toBe("");
    expect(await t.withIdentity(founder).query(api.environmentHealth.probe, {})).toMatchObject({ kind: "sandbox", member: true, role: "founder" });
    expect(await t.withIdentity(editor).query(api.environmentHealth.probe, {})).toMatchObject({ kind: "sandbox", member: false });
    Object.assign(process.env, { CONVEX_CLOUD_URL: "https://stoic-gazelle-731.convex.cloud", SANDBOX_DEPLOYMENT: "stoic-gazelle-731" });
    expect(await t.withIdentity(founder).query(api.environmentHealth.probe, {})).toEqual({ kind: "off" });
    expect(await refusal(t.withIdentity(founder).query(api.environmentHealth.health, {}))).toContain("Not found");
  });
});
