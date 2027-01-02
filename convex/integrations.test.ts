/**
 * Settings › Connected apps: every card has something to do. Built integrations report their live state and
 * link to where they are set up; planned ones can be requested by the Owner, once, for this company only.
 *
 * @vitest-environment edge-runtime
 */
import { describe, expect, it, vi } from "vitest";

import { INTEGRATIONS } from "../src/lib/app/integrations";
import { addMember, company, NOW, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";
import { NOT_ALLOWED, NOT_FOUND } from "./lib/errors";
import { BUILT, INTEGRATION_IDS, INTEGRATION_PLACES } from "./lib/integrations";

const BRAND = { displayName: "Alpha Cleaning", companyName: "Alpha Cleaning LLC", ein: "12-3456789", phone: "+15125550199", street: "1 Main St", city: "Austin", state: "TX", postalCode: "78701", email: "owner@alpha.example", website: "https://alpha.example", vertical: "PROFESSIONAL" };

describe("Integrations", () => {
  it("keeps the server's list of integrations the same as the page's", () => {
    expect([...INTEGRATION_IDS].sort()).toEqual(INTEGRATIONS.map((row) => row.id).sort());
    // Every built integration on the page is one the server treats as built, and the reverse.
    const built = INTEGRATIONS.filter((row) => row.status.kind !== "planned").map((row) => row.id).sort();
    expect([...BUILT].sort()).toEqual(built);
    for (const row of INTEGRATIONS) if (row.status.kind === "available") expect(row.status.href).toMatch(/^(\/app\/settings\/|\/app\/finance\/setup$|#google$|\/app\/setup\?step=records$|\/app\/texting$)/);
  });

  it("calls each by the page's name in chat, and opens where the page sets it up", () => {
    const TOOL: Record<string, string> = { "google-drive": "drive", "google-calendar": "calendar", "google-business-profile": "business_profile", "google-ads": "ads", "google-local-services-ads": "ads" };
    for (const { id, name, status } of INTEGRATIONS) {
      const place = INTEGRATION_PLACES[id as keyof typeof INTEGRATION_PLACES];
      expect(place.name, id).toBe(name);
      if (status.kind === "available") expect(place.href, id).toBe(status.href === "#google" ? `/app/settings/connected-apps?tool=${TOOL[id]}` : status.href);
    }
  });

  it("lets the Owner request a planned integration once, and nobody else", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const office = await addMember(t, as, companyId, "office-a", "office");

    const first = await as.mutation(api.integrations.request, { companyId, integrationId: "paypal" });
    expect(first.repeated).toBe(false);
    expect(await as.mutation(api.integrations.request, { companyId, integrationId: "paypal" })).toMatchObject({ repeated: true, requestedAt: first.requestedAt });
    expect((await office.query(api.integrations.overview, { companyId })).requested).toEqual([{ integrationId: "paypal", requestedAt: first.requestedAt }]);

    expect(await refusal(office.mutation(api.integrations.request, { companyId, integrationId: "paypal" }))).toBe(NOT_ALLOWED);
    expect(await refusal(as.mutation(api.integrations.request, { companyId, integrationId: "not-a-real-one" }))).toBe(NOT_FOUND);
    expect(await refusal(as.mutation(api.integrations.request, { companyId, integrationId: "gmail" }))).toMatch(/already built/);

    // Another company sees none of it.
    const other = await company(t, "owner-b", "Beta Cleaning");
    expect((await other.as.query(api.integrations.overview, { companyId: other.companyId })).requested).toEqual([]);
    expect(await refusal(other.as.query(api.integrations.overview, { companyId }))).toBe(NOT_FOUND);
  });

  it("says whether QuickBooks can be written to, and names Jobber only to a company that has it", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const read = () => as.query(api.integrations.overview, { companyId });
    expect(await read()).toMatchObject({ quickbooksCopies: false, jobber: null });

    vi.stubEnv("QUICKBOOKS_SYNC", "on");
    expect((await read()).quickbooksCopies).toBe(true);
    vi.unstubAllEnvs();

    const connectedBy = await t.run(async (ctx) => (await ctx.db.query("members").first())!._id);
    const id = await t.run((ctx) => ctx.db.insert("connectorConnections", { companyId, system: "jobber", status: "connected", connectedBy, connectedAt: NOW }));
    expect((await read()).jobber).toBe("connected");
    await t.run((ctx) => ctx.db.patch(id, { status: "expired" }));
    expect((await read()).jobber).toBe("reconnect_required");
    await t.run((ctx) => ctx.db.patch(id, { status: "disconnected" }));
    expect((await read()).jobber).toBeNull();
    // What to do with its records still waits for an answer.
    await t.run((ctx) => ctx.db.patch(id, { recordChoice: "pending" }));
    expect((await read()).jobber).toBe("needs_attention");
  });

  it("reports the texting number and Gmail as they really stand", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const before = await as.query(api.integrations.overview, { companyId });
    // No Google app on this test deployment: Gmail is built but not switched on. Texting is ready to request.
    expect(before.live).toMatchObject({ gmail: { state: "not_set_up", detail: null }, "texting-number": { state: "ready", detail: null } });
    // Google cards are never "connected" because a key exists: nothing was granted here.
    for (const id of ["google-drive", "google-calendar", "google-business-profile", "google-ads", "google-local-services-ads"]) expect((before.live as Record<string, { state: string }>)[id].state).toBe("not_set_up");

    const member = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!);
    await t.run((ctx) => ctx.db.insert("textingRequests", { companyId, phoneNumber: "+15125550100", status: "provisioning", brand: BRAND, consentWording: "Reply STOP to opt out.", requestedBy: member._id, requestedAt: NOW }));
    expect((await as.query(api.integrations.overview, { companyId })).live["texting-number"]).toMatchObject({ state: "in_progress", detail: null, health: "connecting", notice: null });
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("textingRequests").collect())[0];
      await ctx.db.patch(row._id, { status: "active" });
      await ctx.db.insert("mailboxConnections", { companyId, provider: "gmail", address: "hiring@alpha.example", sources: [], processFrom: NOW, status: "connected", failures: 0, createdBy: member._id, createdAt: NOW } as never);
    });
    expect((await as.query(api.integrations.overview, { companyId })).live).toMatchObject({ gmail: { state: "connected", detail: "hiring@alpha.example" }, "texting-number": { state: "connected", detail: "+15125550100" } });
  });

  it("names Gmail's health in the shared vocabulary, and says what still works while it needs reconnecting", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const member = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!);
    const mailbox = await t.run((ctx) => ctx.db.insert("mailboxConnections", { companyId, provider: "gmail", address: "hiring@alpha.example", sources: [], processFrom: NOW, status: "connected", failures: 0, lastSyncAt: NOW, createdBy: member._id, createdAt: NOW } as never));
    const gmail = async () => (await as.query(api.integrations.overview, { companyId })).live.gmail;
    expect(await gmail()).toMatchObject({ health: "healthy", notice: null, lastSuccessAt: NOW });
    // Reads failing while still connected: late, then not working fully, which asks the Owner to look.
    await t.run((ctx) => ctx.db.patch(mailbox, { failures: 1 }));
    expect(await gmail()).toMatchObject({ state: "connected", health: "delayed", notice: null });
    await t.run((ctx) => ctx.db.patch(mailbox, { failures: 3 }));
    expect(await gmail()).toMatchObject({ health: "degraded", notice: { title: "Gmail isn't working fully" } });
    // Google ended access: reconnect, and the application link keeps working meanwhile.
    await t.run((ctx) => ctx.db.patch(mailbox, { status: "expired" }));
    const expired = await gmail();
    expect(expired).toMatchObject({ health: "reconnection_required", notice: { title: "Gmail needs to be reconnected", pauses: "Inbox monitoring" } });
    expect(expired.notice?.body).toBe("Recruiter can still accept applications through your application link. Inbox monitoring will resume once Gmail is connected.");
    // Nothing secret travels with it.
    expect(JSON.stringify(expired)).not.toMatch(/token|secret|key/i);
  });
});
