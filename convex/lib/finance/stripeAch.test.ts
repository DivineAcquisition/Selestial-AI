import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sender, enabled, binding, destination, funded, payout, type Sender } from "./stripeAch";

const s: Sender = {
  mode: "test", company: "cleanCo", account: "fa_test_co", deployment: "https://example.convex.cloud",
  maxRunCents: 50000, reserveCents: 200,
  destinations: { ana: { recipient: "acct_ana", bank: "usba_ana", preference: "pref" } },
};
const t = { ...destination(s, "ana", "pref")!, amount: 35000, key: "rel_batch_ana" };
const fa = {
  object: "v2.money_management.financial_account", id: s.account, country: "US", status: "open",
  metadata: { selestial_company: s.company }, livemode: false,
  balance: { available: { usd: { value: 35200, currency: "usd" } } },
};
const answer = {
  object: "v2.money_management.payout_intent", id: "poi_test_ana", status: "processing",
  from: { financial_account: s.account }, to: { recipient: t.recipient, payout_method: t.bank, currency: "usd" },
  amount: { value: t.amount, currency: "usd" }, metadata: { selestial_operation: t.key },
};
const request = vi.fn<typeof fetch>();
function reply(body: unknown) { request.mockResolvedValueOnce(Response.json(body)); }

beforeEach(() => {
  vi.stubGlobal("fetch", request);
  vi.stubEnv("CONVEX_CLOUD_URL", s.deployment);
  vi.stubEnv("ACH_CONFIG_cleanCo", JSON.stringify(s));
  vi.stubEnv("ACH_KEY_cleanCo", "rk_test_dummy");
  vi.stubEnv("ACH_SEND", "test");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); request.mockReset(); });

describe("Company-funded Stripe ACH", () => {
  it("requires exact company, deployment, scoped credential and live activation", () => {
    expect(sender(s.company)).toEqual(s);
    expect(sender("other")).toBeNull();
    expect(enabled(s)).toBe(true);
    vi.stubEnv("ACH_SEND", "live");
    vi.stubEnv("ACH_LIVE_URL", "");
    expect(enabled({ ...s, mode: "live" })).toBe(false);
    expect(enabled(s)).toBe(false);
    vi.stubEnv("ACH_KEY_cleanCo", "sk_test_dummy");
    expect(sender(s.company)).toBeNull();
    vi.stubEnv("ACH_KEY_cleanCo", "rk_test_dummy");
    vi.stubEnv("CONVEX_CLOUD_URL", "https://another.convex.cloud");
    expect(sender(s.company)).toBeNull();
  });

  it("binds approval to the bank, preference, fee buffer and sender", () => {
    expect(destination(s, "ana", "replaced")).toBeNull();
    expect(destination(s, "other", "pref")).toBeNull();
    for (const diff of [{ bank: "usba_new" }, { reserveCents: 201 }, { account: "fa_other" }, { mode: "live" as const }]) {
      expect(binding({ ...t, ...diff })).not.toBe(binding(t));
    }
    vi.stubEnv("ACH_CONFIG_cleanCo", JSON.stringify({ ...s, destinations: { ...s.destinations, ben: s.destinations.ana } }));
    expect(sender(s.company)).toBeNull();
  });

  it("requires available funds for the contractor plus the buffer to the cent", async () => {
    reply(fa); reply(fa);
    expect(await funded(s.company, t)).toBe(true);
    expect(await funded(s.company, { ...t, amount: 35001 })).toBe(false);
  });

  it.each([{ metadata: {} }, { country: "CA" }, { status: "closed" }, { livemode: true }, { id: "fa_other" }, { balance: {} }])("rejects unusable accounts %j", async (diff) => {
    reply({ ...fa, ...diff });
    await expect(funded(s.company, t)).rejects.toThrow("Unverified");
  });

  it("sends all approved cents via ACH with the reserved operation key and a company-only credential", async () => {
    reply(answer);
    expect(await payout(s.company, t)).toEqual({ state: "pending", ref: answer.id });
    const [url, options] = request.mock.calls[0];
    expect(url).toBe("https://api.stripe.com/v2/money_management/payout_intents");
    expect(options?.method).toBe("POST");
    expect(options?.headers).toMatchObject({ "Idempotency-Key": t.key, Authorization: "Bearer rk_test_dummy" });
    expect(JSON.parse(String(options?.body))).toMatchObject({
      confirmation_method: "automatic", from: answer.from, amount: answer.amount, metadata: answer.metadata,
      to: { ...answer.to, payout_method_options: { bank_account: { preferred_networks: ["ach"] } } },
    });
  });

  it.each([["posted", "posted"], ["requires_action", "review"], ["canceled", "canceled"], ["unexpected", "review"]])("checks %s without resubmitting", async (status, expected) => {
    reply({ ...answer, status });
    expect((await payout(s.company, t, answer.id)).state).toBe(expected);
    expect(request.mock.calls[0][1]?.method).toBe("GET");
  });

  it.each([{ id: "poi_other" }, { amount: { value: 34999, currency: "usd" } }, { metadata: {} }, { to: { ...answer.to, recipient: "acct_other" } }])("rejects mismatched replies %j", async diff => {
    reply({ ...answer, ...diff });
    await expect(payout(s.company, t, answer.id)).rejects.toThrow("Unexpected");
  });

  it("does not replay an ambiguous provider call or return raw errors", async () => {
    request.mockResolvedValueOnce(new Response("secret provider details", { status: 503 }));
    await expect(payout(s.company, t)).rejects.toThrow("Provider did not confirm the request");
    expect(request).toHaveBeenCalledTimes(1);
  });
});
