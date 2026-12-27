/**
 * @vitest-environment edge-runtime
 *
 * Funnel tracking from real product events into the GoHighLevel "Selestial Trial" pipeline
 * (convex/ghlTracking.ts). A stand-in answers as GoHighLevel; nothing leaves the test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, person, start, TERMS, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { recordPlanEnded, recordTrialActivated } from "./acquisition";
import { setGhlTrackingTransportForTests } from "./lib/ghlTracking/config";

const TOKEN = "pit-tracking-test-token-0123456789";
const LOCATION = "lD4QK8YDVqL9cLDI2xKI";

type Call = { method: string; path: string; body: unknown };
let calls: Call[] = [];
let contactFields: { id: string; value: string }[] = [];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function ghlTransport(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const method = (init?.method ?? "GET").toUpperCase();
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  calls.push({ method, path: url.pathname, body });
  if (url.pathname === "/opportunities/pipelines") {
    return Promise.resolve(json({
      pipelines: [{
        id: "pipe_trial",
        name: "Selestial Trial",
        stages: [
          { id: "st_lead", name: "New Lead" },
          { id: "st_trial", name: "Trial Started" },
          { id: "st_demo", name: "Demo Booked" },
          { id: "st_customer", name: "Customer" },
          { id: "st_lost", name: "Lost" },
        ],
      }],
    }));
  }
  if (url.pathname === `/locations/${LOCATION}/customFields`) {
    return Promise.resolve(json({
      customFields: [
        { id: "cf_source", name: "UTM Source" },
        { id: "cf_medium", name: "UTM Medium" },
        { id: "cf_campaign", name: "UTM Campaign" },
        { id: "cf_id", name: "UTM ID" },
        { id: "cf_term", name: "UTM Term" },
        { id: "cf_content", name: "UTM Content" },
        { id: "cf_place", name: "Placement" },
        { id: "cf_fbclid", name: "FBCLID" },
        { id: "cf_land", name: "Landing Page" },
        { id: "cf_fsource", name: "First UTM Source" },
        { id: "cf_fmedium", name: "First UTM Medium" },
        { id: "cf_fcampaign", name: "First UTM Campaign" },
        { id: "cf_fid", name: "First UTM ID" },
        { id: "cf_fterm", name: "First UTM Term" },
        { id: "cf_fcontent", name: "First UTM Content" },
        { id: "cf_ffbclid", name: "First FBCLID" },
        { id: "cf_fland", name: "First Landing Page" },
        { id: "cf_trial", name: "Trial Started Date" },
        { id: "cf_customer", name: "Customer Date" },
        { id: "cf_lost", name: "Lost Date" },
      ],
    }));
  }
  if (url.pathname === "/contacts/search/duplicate") {
    return Promise.resolve(json({ contact: contactFields.length ? { id: "con_1", customFields: contactFields } : null }));
  }
  if (url.pathname === "/contacts/upsert") return Promise.resolve(json({ contact: { id: "con_1" } }));
  if (url.pathname === "/contacts/con_1/tags") return Promise.resolve(json({ tags: body?.tags ?? [], tagsAdded: body?.tags ?? [] }));
  if (url.pathname === "/opportunities/search") return Promise.resolve(json({ opportunities: [] }));
  if (url.pathname === "/opportunities/" && method === "POST") return Promise.resolve(json({ opportunity: { id: "opp_1" } }));
  if (url.pathname === "/opportunities/opp_1" && method === "PUT") return Promise.resolve(json({ opportunity: { id: "opp_1" } }));
  return Promise.resolve(json({ message: `unexpected ${method} ${url.pathname}` }, 500));
}

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function jobs(t: T) {
  return t.run((ctx) => ctx.db.query("ghlTrackingJobs").collect());
}

describe("GoHighLevel trial funnel tracking", { timeout: 20_000 }, () => {
  beforeEach(() => {
    vi.useFakeTimers();
    calls = [];
    contactFields = [];
    setGhlTrackingTransportForTests(ghlTransport as typeof fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    setGhlTrackingTransportForTests(null);
    delete process.env.GHL_TRACKING_TOKEN;
    delete process.env.GHL_TRACKING_LOCATION_ID;
  });

  it("holds a signup when the tracking credentials are unset, and sends nothing", async () => {
    const t = start();
    await t.withIdentity(person("owner-hold")).mutation(api.companies.create, {
      name: "Hold Cleaning",
      timezone: "America/Chicago",
      acceptTerms: TERMS,
      journey: { first: { source: "facebook", medium: "paid_social", campaign: "trial", campaignId: "111", term: "222", content: "333", placement: "feed", fbclid: "CLICK1234", landing: "/founding", at: Date.now() }, consent: { ads: true, at: Date.now() } },
    });
    await settle(t);
    const rows = await jobs(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ event: "signup", status: "held", email: "owner-hold@example.com" });
    expect(calls).toEqual([]);
  });

  it("upserts the contact, keeps first-touch values already on it, and opens New Lead", async () => {
    process.env.GHL_TRACKING_TOKEN = TOKEN;
    process.env.GHL_TRACKING_LOCATION_ID = LOCATION;
    contactFields = [{ id: "cf_fsource", value: "google" }, { id: "cf_ffbclid", value: "OLDCLICK" }];
    const t = start();
    await t.withIdentity(person("owner-send")).mutation(api.companies.create, {
      name: "Send Cleaning",
      timezone: "America/Chicago",
      acceptTerms: TERMS,
      journey: {
        first: { source: "facebook", medium: "paid_social", campaign: "trial", campaignId: "111", term: "222", content: "333", placement: "feed", fbclid: "CLICK1234", landing: "/founding", at: Date.now() },
        last: { source: "facebook", medium: "paid_social", campaign: "trial", campaignId: "111", term: "222", content: "333", placement: "feed", fbclid: "CLICK1234", landing: "/founding", at: Date.now() },
        consent: { ads: true, at: Date.now() },
      },
    });
    await settle(t);
    const upsert = calls.find((call) => call.path === "/contacts/upsert");
    expect(upsert?.body).toMatchObject({ locationId: LOCATION, email: "owner-send@example.com", source: "Selestial SaaS", companyName: "Send Cleaning" });
    const fields = (upsert?.body as { customFields: { id: string; fieldValue: string }[] }).customFields;
    expect(fields).toEqual(expect.arrayContaining([
      { id: "cf_source", field_value: "facebook", fieldValue: "facebook" },
      { id: "cf_fbclid", field_value: "CLICK1234", fieldValue: "CLICK1234" },
      { id: "cf_place", field_value: "feed", fieldValue: "feed" },
      { id: "cf_land", field_value: "/founding", fieldValue: "/founding" },
    ]));
    expect(fields.find((row) => row.id === "cf_fsource")).toBeUndefined();
    expect(fields.find((row) => row.id === "cf_ffbclid")).toBeUndefined();
    expect(calls.find((call) => call.path === "/contacts/con_1/tags")?.body).toEqual({ tags: ["selestial-saas"] });
    expect(calls.find((call) => call.path === "/opportunities/" && call.method === "POST")?.body).toMatchObject({ pipelineId: "pipe_trial", pipelineStageId: "st_lead", status: "open", contactId: "con_1" });
    expect((await jobs(t))[0]?.status).toBe("completed");
  });

  it("moves a trial to Trial Started, tags trial-started, and sets Trial Started Date", async () => {
    process.env.GHL_TRACKING_TOKEN = TOKEN;
    process.env.GHL_TRACKING_LOCATION_ID = LOCATION;
    const t = start();
    const { companyId } = await company(t, "owner-trial", "Trial Cleaning");
    await settle(t);
    calls = [];
    const started = Date.now();
    await t.run((ctx) => recordTrialActivated(ctx, { companyId, autumnPlanId: "operate", at: started, endsAt: started + 7 * 86_400_000 }));
    await settle(t);
    const trial = (await jobs(t)).find((row) => row.event === "trial_started");
    expect(trial?.status).toBe("completed");
    const day = new Date(started).toISOString().slice(0, 10);
    const upsert = calls.find((call) => call.path === "/contacts/upsert");
    expect((upsert?.body as { customFields: { id: string; fieldValue: string }[] }).customFields).toEqual(expect.arrayContaining([{ id: "cf_trial", field_value: day, fieldValue: day }]));
    expect(calls.find((call) => call.path === "/contacts/con_1/tags")?.body).toEqual({ tags: ["selestial-saas", "trial-started"] });
    const opportunityWrite = calls.find((call) => call.path.startsWith("/opportunities") && (call.method === "POST" || call.method === "PUT") && call.path !== "/opportunities/search");
    expect(opportunityWrite?.body).toMatchObject({ pipelineStageId: "st_trial" });
  });

  it("marks Lost when Autumn shows the plan has ended", async () => {
    process.env.GHL_TRACKING_TOKEN = TOKEN;
    process.env.GHL_TRACKING_LOCATION_ID = LOCATION;
    const t = start();
    const { companyId } = await company(t, "owner-lost", "Lost Cleaning");
    await settle(t);
    calls = [];
    await t.run((ctx) => recordPlanEnded(ctx, companyId, "sandbox", "operate", Date.UTC(2026, 11, 21)));
    await settle(t);
    expect((await jobs(t)).some((row) => row.event === "lost" && row.status === "completed")).toBe(true);
    expect(calls.find((call) => call.path === "/contacts/con_1/tags")?.body).toEqual({ tags: ["selestial-saas", "lost"] });
    const opportunityWrite = [...calls].reverse().find((call) => (call.method === "POST" && call.path === "/opportunities/") || call.method === "PUT");
    expect(opportunityWrite?.body).toMatchObject({ pipelineStageId: "st_lost", status: "lost" });
  });

  it("does not use the retired prospect CRM credentials", async () => {
    process.env.GHL_PRIVATE_INTEGRATION_TOKEN = "pit-old-crm-token-0123456789";
    process.env.GHL_LOCATION_ID = "oldLocationId12";
    const t = start();
    await company(t, "owner-old", "Old Crm Cleaning");
    await settle(t);
    expect(calls).toEqual([]);
    expect((await jobs(t))[0]?.status).toBe("held");
    delete process.env.GHL_PRIVATE_INTEGRATION_TOKEN;
    delete process.env.GHL_LOCATION_ID;
  });
});

// Keep the generated internal module referenced so a missing export fails the typecheck with this file.
void internal.ghlTracking.sweep;
