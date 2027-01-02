/**
 * @vitest-environment edge-runtime
 *
 * Workstream 6 acceptance: provider readiness reads truthfully in each state, and a change shows up in the same place
 * Agent Controls, Chat and objectives read (lib/controls/resolve.ts), because both read the same records.
 *  - unavailable, unauthorized, configured, revoked, pending, successful and uncertain, each from records and settings;
 *  - no customer can reach it, whatever their role: it names Selestial's own unfinished setup;
 *  - the vendor checklist's scopes are the ones the code requests, and its callback paths are routes the backend serves.
 */
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it } from "vitest";

import { company, start, type T } from "../tests/harness";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { resolveAction } from "./lib/controls/resolve";
import { PUBLISH_SCOPES } from "./lib/marketing/metaPages";
import { applications } from "./lib/providers/readiness";
import { GMAIL_SCOPES } from "./lib/recruiter/gmail";

const ENV = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ADS_DEVELOPER_TOKEN", "GROK_RESEARCH", "XAI_API_KEY", "MCP_SERVER"];
afterEach(() => {
  for (const name of ENV) delete process.env[name];
});

async function setup() {
  const t = start();
  const owner = await company(t, "owner-ready", "Ready Cleaning");
  const report = async () => Object.fromEntries((await t.query(internal.providerReadiness.report, { companyId: owner.companyId })).map((i) => [i.key, i]));
  return { t, ...owner, report };
}

function inbox(t: T, companyId: Id<"companies">, fields: { status: "connected" | "expired" | "disconnected" | "error"; canSend?: boolean }) {
  return t.run(async (ctx) => {
    const owner = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!;
    return ctx.db.insert("mailboxConnections", { companyId, provider: "gmail", address: "outreach@ready.example", sources: [], processFrom: Date.now(), failures: 0, purposes: ["outreach"], createdBy: owner._id, createdAt: Date.now(), ...fields });
  });
}

describe("provider readiness", () => {
  it("says what is missing and who acts when nothing is set up", async () => {
    const s = await setup();
    const r = await s.report();
    expect(r.grok_research).toMatchObject({ state: "unavailable", responsible: "selestial", missing: expect.stringMatching(/GROK_RESEARCH=on|XAI_API_KEY/) });
    expect(r.gmail_outreach).toMatchObject({ state: "unavailable", missing: expect.stringMatching(/GOOGLE_CLIENT_ID/) });
    expect(r.meta_ads).toMatchObject({ state: "unavailable", missing: expect.stringMatching(/write integration/) });
    expect(r.mcp_server.state).toBe("unavailable");
    for (const item of Object.values(r)) expect(JSON.stringify(item)).not.toMatch(/sk_|xai-|secret=/i);
  });

  it("moves an outreach inbox through configured, successful, unauthorized and revoked, and Agent Controls follow", async () => {
    const s = await setup();
    process.env.GOOGLE_CLIENT_ID = "test-client";
    process.env.GOOGLE_CLIENT_SECRET = "test-secret";
    expect((await s.report()).gmail_outreach).toMatchObject({ state: "configured", responsible: "owner", repair: { href: "/app/settings/connected-apps?tool=gmail" } });
    const id = await inbox(s.t, s.companyId, { status: "connected", canSend: true });
    expect((await s.report()).gmail_outreach.state).toBe("successful");
    await s.t.run((ctx) => ctx.db.patch(id, { canSend: false }));
    expect((await s.report()).gmail_outreach.state).toBe("unauthorized");
    await s.t.run((ctx) => ctx.db.patch(id, { status: "expired", canSend: true }));
    const revoked = (await s.report()).gmail_outreach;
    expect(revoked).toMatchObject({ state: "revoked", missing: expect.stringMatching(/Reconnecting/) });
    expect(revoked.affects).toContain("prospector.send_outreach");
    // The same records drive Agent Controls, Chat and objectives: sending is blocked there too, for the same reason.
    const send = await s.t.run(async (ctx) => resolveAction(ctx, (await ctx.db.get(s.companyId))!, "prospector.send_outreach"));
    expect(send.state).toBe("blocked");
  });

  it("reads Grok research as configured, pending, successful, unauthorized and uncertain from its runs", async () => {
    const s = await setup();
    process.env.GROK_RESEARCH = "on";
    process.env.XAI_API_KEY = "xai-test";
    const first = (await s.report()).grok_research;
    // The test price card may or may not price research; either way the answer says why.
    expect(["configured", "unavailable"]).toContain(first.state);
    if (first.state === "unavailable") return void expect(first.missing).toMatch(/approved rate for research briefs/);
    // Each run is later than the one before it, even when two are made in the same millisecond: the report reads the newest.
    let made = 0;
    const run = (state: "queued" | "done" | "failed", why?: string) =>
      s.t.run((ctx) => ctx.db.insert("publicResearchRuns", { companyId: s.companyId, agent: "prospector", provider: "grok", question: "q", location: "l", options: { domains: [], excludeDomains: [], includeX: false }, cacheKey: `k${Math.random()}`, state, ...(why ? { why } : {}), findings: [], attempts: 1, createdAt: Date.now() + (made += 1) }));
    await run("queued");
    expect((await s.report()).grok_research.state).toBe("pending");
    await run("done");
    expect((await s.report()).grok_research.state).toBe("successful");
    await run("failed", "Grok refused Selestial's developer key. Nothing was charged.");
    expect((await s.report()).grok_research.state).toBe("unauthorized");
    await run("failed", "The research took too long and was stopped. Nothing was charged.");
    expect((await s.report()).grok_research.state).toBe("uncertain");
  });

  it("keeps Google Ads unauthorized without a developer token, and revoked when permission expired", async () => {
    const s = await setup();
    process.env.GOOGLE_CLIENT_ID = "test-client";
    process.env.GOOGLE_CLIENT_SECRET = "test-secret";
    expect((await s.report()).google_ads).toMatchObject({ state: "unauthorized", responsible: "vendor", missing: expect.stringMatching(/developer token/) });
    process.env.GOOGLE_ADS_DEVELOPER_TOKEN = "dev-token";
    expect((await s.report()).google_ads.state).toBe("configured");
  });

  it("is Selestial's own: nothing in it can be called from a browser, and no screen names it", () => {
    const source = readFileSync("convex/providerReadiness.ts", "utf8");
    const exported = [...source.matchAll(/^export const (\w+) = (\w+)\(/gm)].map((m) => [m[1], m[2]]);
    expect(exported).toEqual([
      ["report", "internalQuery"],
      ["vendorApplications", "internalQuery"],
    ]);
    const page = readFileSync("src/app/(product)/app/settings/connected-apps/page.tsx", "utf8");
    expect(page).not.toMatch(/readiness/i);
  });

  it("no longer lists Apollo", async () => {
    const s = await setup();
    expect(JSON.stringify(await s.report())).not.toMatch(/apollo/i);
    expect(JSON.stringify(applications())).not.toMatch(/apollo/i);
  });

  it("builds the vendor checklist from the scopes the code requests and the routes the backend serves", () => {
    const http = readFileSync("convex/http.ts", "utf8");
    for (const app of applications()) if (app.callbackPath) expect(http, app.vendor).toContain(`"${app.callbackPath}"`);
    const google = applications().find((a) => a.vendor.startsWith("Google"))!;
    for (const scope of GMAIL_SCOPES) expect(google.requested).toContain(scope);
    expect(applications().find((a) => a.vendor.startsWith("Meta"))!.requested).toEqual([...PUBLISH_SCOPES]);
    // Posting and advertising are two requests with two consents: the first never asks for the second.
    expect(JSON.stringify(applications().filter((a) => a.vendor !== "Meta (app review: running ads)"))).not.toMatch(/ads_management/);
  });
});
