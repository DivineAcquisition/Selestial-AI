/** @vitest-environment edge-runtime */
/**
 * Platform review (P2-062, P2-063, P2-064): incoming texts. A STOP the provider answered is recorded whatever the
 * word, a client is recognised by the number they text from however many clients the company has, and reconnecting
 * Quo never takes a number another company connected meanwhile. Each test failed before its repair. Mock providers only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, setup } from "../tests/dispatchHarness";
import { company, start, type T } from "../tests/harness";
import { fakeQuo, QUO_NUMBER } from "../tests/fakeQuo";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 7)));

type Quo = ReturnType<typeof fakeQuo>;

describe("Quo: a number another company took while this one was disconnected", () => {
  let quo: Quo;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("MAILBOX_TOKEN_KEY", KEY);
    vi.stubEnv("CONVEX_SITE_URL", "https://deployment.convex.site.test");
    quo = fakeQuo();
    vi.stubGlobal("fetch", quo.fetcher);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

  /** What Quo does with one event: it posts it to every webhook that covers the number (here, `first`'s first). */
  async function deliverToEveryWebhook(t: T, message: Parameters<Quo["event"]>[1], first: string) {
    const order = quo.webhooks.map((hook, i) => ({ hook, i })).sort((x, y) => Number(y.hook.url.endsWith(first)) - Number(x.hook.url.endsWith(first)));
    for (const { hook, i } of order) {
      if (!hook.resourceIds.includes(message.phoneNumberId)) continue;
      const event = await quo.event("message.received", message, { webhook: i });
      await t.fetch(event.path, event.init);
    }
  }

  // Before the repair: reconnecting keeps the old selection without the "already connected to another company" check that
  // selectNumbers applies, so Alpha's new webhook covers Beta's number. Alpha files Beta's customer's text, and
  // Beta's own delivery of the same event is then dropped as a duplicate: Beta never sees it.
  it("reconnecting Quo never takes back a number another company connected meanwhile: that company keeps receiving its texts", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    await a.as.mutation(api.quo.connect, { companyId: a.companyId, apiKey: quo.state.key });
    await settle(t);
    await a.as.mutation(api.quo.selectNumbers, { companyId: a.companyId, numberIds: [QUO_NUMBER.id] });
    await settle(t);
    await a.as.mutation(api.quo.disconnect, { companyId: a.companyId });
    await settle(t);

    // Beta (same Quo workspace) connects the number Alpha no longer uses: allowed.
    const b = await company(t, "owner-b", "Beta Cleaning");
    await b.as.mutation(api.quo.connect, { companyId: b.companyId, apiKey: quo.state.key });
    await settle(t);
    await b.as.mutation(api.quo.selectNumbers, { companyId: b.companyId, numberIds: [QUO_NUMBER.id] });
    await settle(t);

    // Alpha reconnects later.
    await a.as.mutation(api.quo.connect, { companyId: a.companyId, apiKey: quo.state.key });
    await settle(t);

    const alphaConnection = await t.run(async (ctx) => (await ctx.db.query("quoConnections").collect()).find((row) => row.companyId === a.companyId)!._id);
    // Quo knows both webhooks for the number; the same event (one webhook id) goes to each, in no set order.
    // One of Beta's customers texts the number.
    await deliverToEveryWebhook(t, quo.incoming(QUO_NUMBER.id, "+15125554444", "Is Beta coming Friday?"), alphaConnection);
    const filed = await t.run(async (ctx) => (await ctx.db.query("smsInbound").collect()).map((row) => row.companyId));
    expect(filed).toEqual([b.companyId]);
  }, 30_000);
});

describe("Inbound texts at a company with more than 2,000 clients", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  // Before the repair: recipientsAt, clientsAtPhone and matchCustomer read only the first 2,000 customers (oldest first), so the
  // newest client's text is read as a stranger's: Sales opens a new inquiry and creates a second customer record
  // with their number, and the text never reaches their own client conversation.
  it("files a text from the newest client under that client, not as a new Sales inquiry with a duplicate customer", async () => {
    const s = await setup(["Lena"]);
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 2000; i += 1) await ctx.db.insert("customers", { companyId: s.companyId, name: `Client ${i}`, kind: "home", phone: `+1737555${String(i).padStart(4, "0")}`, status: "active", createdAt: Date.now() });
    });
    const NEWEST = "+15125550142";
    const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Nora Newest", kind: "home", phone: NEWEST });
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: NEWEST, body: "Can you skip my cleaning next Tuesday?", receivedAt: Date.now() });

    const sameNumber = await s.t.run(async (ctx) => (await ctx.db.query("customers").collect()).filter((row) => row.phone === NEWEST).map((row) => row._id));
    expect(sameNumber).toEqual([customerId]);
    const filedUnder = await s.t.run(async (ctx) => (await ctx.db.query("inboundMessages").collect()).filter((row) => row.from === NEWEST).map((row) => row.customerId));
    expect(filedUnder).toContain(customerId);
  }, 30_000);

  it("keys clients written before the phone key existed, so the oldest of many, its number stored as typed, is found", async () => {
    const s = await setup(["Lena"]);
    const OLDEST = "+15125550199";
    // Written the way records were before the key: no phoneKey, the number as the Owner typed it.
    const oldest = await s.t.run(async (ctx) => {
      const id = await ctx.db.insert("customers", { companyId: s.companyId, name: "Olive Oldest", kind: "home", phone: "(512) 555-0199", status: "active", createdAt: Date.now() });
      for (let i = 0; i < 2000; i += 1) await ctx.db.insert("customers", { companyId: s.companyId, name: `Client ${i}`, kind: "home", phone: `+1737555${String(i).padStart(4, "0")}`, status: "active", createdAt: Date.now() });
      return id;
    });
    vi.useFakeTimers();
    try {
      await s.t.mutation(internal.customers.keyPhones, {});
      await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    } finally {
      vi.useRealTimers();
    }
    const keys = await s.t.run(async (ctx) => {
      const rows = await ctx.db.query("customers").collect();
      return { oldest: rows.find((row) => row._id === oldest)?.phoneKey, unkeyed: rows.filter((row) => row.phoneKey === undefined).length };
    });
    expect(keys).toEqual({ oldest: OLDEST, unkeyed: 0 });

    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: OLDEST, body: "Can you come an hour later on Friday?", receivedAt: Date.now() });
    const filedUnder = await s.t.run(async (ctx) => (await ctx.db.query("inboundMessages").collect()).filter((row) => row.from === OLDEST).map((row) => row.customerId));
    expect(filedUnder).toEqual([oldest]);
    const sameNumber = await s.t.run(async (ctx) => (await ctx.db.query("customers").collect()).filter((row) => row.phoneKey === OLDEST).length);
    expect(sameNumber).toBe(1);
  }, 60_000);

  it("keeps the phone key in step when a client's number is changed or removed", async () => {
    const s = await setup(["Lena"]);
    const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Pat Moves", kind: "home", phone: "512-555-0101" });
    const keyOf = () => s.t.run(async (ctx) => (await ctx.db.get(customerId))?.phoneKey);
    expect(await keyOf()).toBe("+15125550101");
    await s.as.mutation(api.customers.update, { companyId: s.companyId, customerId, phone: "(512) 555-0102" });
    expect(await keyOf()).toBe("+15125550102");
    await s.as.mutation(api.customers.update, { companyId: s.companyId, customerId, phone: "" });
    expect(await keyOf()).toBe("");
  });
});

describe("Telnyx STOP answered by the provider itself", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  // Before the repair: the opt-out is decided only by Selestial's own keyword list. Telnyx says it treated the text as a STOP
  // (it opted the number out and sent its own confirmation), but "ALTO" is not on the list, so no suppression is
  // recorded and the text is handled as an ordinary message (here: a new Sales inquiry).
  it("records an opt-out when Telnyx reports it answered the text as a STOP, whatever the keyword", async () => {
    const s = await setup(["Lena"]);
    const FROM = "+15125550166";
    await s.t.mutation(internal.inbound.telnyx, { eventId: "evt-alto", to: s.smsNumber, from: FROM, body: "ALTO", receivedAt: Date.now(), autoresponseType: "stop" });
    const active = await s.t.run(async (ctx) => (await ctx.db.query("suppressions").collect()).filter((row) => row.companyId === s.companyId && row.address === FROM && row.liftedAt === undefined));
    expect(active).toHaveLength(1);
  });
});

export type _Unused = Id<"companies">;
