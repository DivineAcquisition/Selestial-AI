import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountWords, CONTRACTOR_WORDS, SETUP_WORDS } from "./achWords";
import { fundingFor } from "./achFunding";
import { AchError, balance, binding, cancelStopped, CONFIG_PROBLEMS, configured, destination, enabled, enrollment, find, payout, sender, STRIPE_VERSION, type Sender } from "./stripeAch";

const s: Sender = {
  mode: "test", company: "cleanCo", account: "fa_test_co", deployment: "https://example.convex.cloud",
  maxRunCents: 50000, reserveCents: 200,
  destinations: { ana: { recipient: "acct_ana", bank: "usba_ana", preference: "pref" } },
};
const t = { ...destination(s, "ana", "pref")!, amount: 35000, key: "rel_batch_ana" };
const fa = {
  object: "v2.money_management.financial_account", id: s.account, country: "US", status: "open",
  metadata: { selestial_company: s.company }, livemode: false,
  balance: { available: { usd: { value: 35200, currency: "usd" } }, inbound_pending: { usd: { value: 900, currency: "usd" } } },
};
const answer = {
  object: "v2.money_management.payout_intent", id: "poi_test_ana", status: "processing", livemode: false,
  from: { financial_account: s.account }, to: { recipient: t.recipient, payout_method: t.bank, currency: "usd" },
  amount: { value: t.amount, currency: "usd" }, metadata: { selestial_operation: t.key },
};
const recipient = { id: "acct_ana", livemode: false, closed: false, metadata: { selestial_company: "cleanCo", selestial_cleaner: "ana" }, configuration: { recipient: { capabilities: { bank_accounts: { ach: { status: "active" } } } } } };
const method = { id: "usba_ana", object: "v2.money_management.payout_method", type: "bank_account", livemode: false, archived: false, bank_account: { country: "US", last4: "6789", routing_number: "110000000", supported_currencies: ["usd"] }, usage_status: { payments: "eligible" } };
const request = vi.fn<typeof fetch>();
function reply(body: unknown, status = 200) { request.mockResolvedValueOnce(Response.json(body, { status })); }
const failure = async (work: Promise<unknown>) => work.then(() => { throw new Error("It should have failed."); }, (error: AchError) => error);

beforeEach(() => {
  vi.stubGlobal("fetch", request);
  vi.stubEnv("CONVEX_CLOUD_URL", s.deployment);
  vi.stubEnv("ACH_CONFIG_cleanCo", JSON.stringify(s));
  vi.stubEnv("ACH_KEY_cleanCo", "rk_test_dummy");
  vi.stubEnv("ACH_SEND", "test");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); request.mockReset(); });

describe("Company-funded Stripe ACH: who sends", () => {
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

  it("is off unless switched on, and never sends a sandbox run in the live deployment or a real one anywhere else", () => {
    vi.stubEnv("ACH_SEND", undefined);
    expect(enabled(s)).toBe(false);
    vi.stubEnv("ACH_SEND", "test");
    vi.stubEnv("ACH_LIVE_URL", s.deployment);
    expect(enabled(s)).toBe(false);
    vi.stubEnv("ACH_SEND", "live");
    expect(enabled({ ...s, mode: "live" })).toBe(true);
    expect(enabled({ ...s, mode: "live", deployment: "https://preview.convex.cloud" })).toBe(false);
  });

  it.each([
    ["not_configured", undefined], ["unreadable", "{"], ["wrong_company", { company: "bravo" }], ["wrong_deployment", { deployment: "https://other.convex.cloud" }], ["bad_mode", { mode: "prod" }],
    ["bad_account", { account: "acct_1" }], ["bad_limits", { reserveCents: 0 }], ["bad_limits", { maxRunCents: 1.5 }], ["bad_destinations", { destinations: { ana: { recipient: "ana", bank: "usba_ana", preference: "pref" } } }],
  ] as const)("names what is wrong with a setup without repeating it: %s", (problem, change) => {
    vi.stubEnv("ACH_CONFIG_cleanCo", change === undefined ? undefined : typeof change === "string" ? change : JSON.stringify({ ...s, ...change }));
    expect(configured("cleanCo")).toEqual({ ok: false, problem });
    expect(SETUP_WORDS[problem].next).toBeTruthy();
  });

  it("has words for every setup problem, and says so when the key is missing or the wrong kind", () => {
    expect(Object.keys(SETUP_WORDS).sort()).toEqual([...CONFIG_PROBLEMS].sort());
    for (const key of [undefined, "sk_live_x", "rk_live_x", "pk_test_x"]) {
      vi.stubEnv("ACH_KEY_cleanCo", key);
      expect(configured("cleanCo")).toEqual({ ok: false, problem: "no_credential" });
    }
  });

  it("binds approval to the bank, preference, fee buffer and sender", () => {
    expect(destination(s, "ana", "replaced")).toBeNull();
    expect(destination(s, "other", "pref")).toBeNull();
    for (const diff of [{ bank: "usba_new" }, { recipient: "acct_new" }, { preference: "pref2" }, { reserveCents: 201 }, { account: "fa_other" }, { mode: "live" as const }]) {
      expect(binding({ ...t, ...diff })).not.toBe(binding(t));
    }
    vi.stubEnv("ACH_CONFIG_cleanCo", JSON.stringify({ ...s, destinations: { ...s.destinations, ben: s.destinations.ana } }));
    expect(sender(s.company)).toBeNull();
  });
});

describe("Company-funded Stripe ACH: the money needed", () => {
  it("needs the pay plus $2 a transfer, to the cent, and never counts the buffer as pay", () => {
    const two = { payCents: [35000, 23000], reserveCents: 200 };
    expect(fundingFor({ ...two, clearedAvailableCents: 58400 })).toEqual({ contractorPayCents: 58000, feeBufferCents: 400, requiredAvailableCents: 58400, clearedAvailableCents: 58400, heldCents: 0, shortfallCents: 0 });
    expect(fundingFor({ ...two, clearedAvailableCents: 58399 }).shortfallCents).toBe(1);
    expect(fundingFor({ ...two, clearedAvailableCents: 99999 }).shortfallCents).toBe(0);
    // Not known is not zero, and money already spoken for isn't spendable again.
    expect(fundingFor({ ...two, clearedAvailableCents: null }).shortfallCents).toBeNull();
    expect(fundingFor({ ...two, clearedAvailableCents: 58400, heldCents: 35200 }).shortfallCents).toBe(35200);
  });
  it.each([[[350.5]], [[0]], [[-100]], [[Number.NaN]], [[Number.MAX_SAFE_INTEGER, 1]]])("refuses amounts that aren't whole cents: %j", (payCents) => {
    expect(() => fundingFor({ payCents, reserveCents: 200, clearedAvailableCents: 1 })).toThrow();
  });

  it("shows cleared funds apart from what is still arriving, and leaves out what Stripe doesn't report", async () => {
    reply(fa);
    expect(await balance(s.company, t)).toEqual({ availableCents: 35200, inboundPendingCents: 900, outboundPendingCents: null });
  });

  it.each([
    [{ metadata: {} }, "account_not_linked"], [{ metadata: { selestial_company: "bravo" } }, "account_not_linked"], [{ country: "CA" }, "account_country"], [{ status: "closed" }, "account_not_open"], [{ status: "pending" }, "account_not_open"],
    [{ livemode: true }, "account_mode"], [{ id: "fa_other" }, "account_mismatch"], [{ balance: {} }, "no_usd_balance"], [{ balance: { available: { eur: { value: 9, currency: "eur" } } } }, "no_usd_balance"], [{ balance: { available: { usd: { value: 1.5, currency: "usd" } } } }, "no_usd_balance"],
  ])("rejects unusable accounts %j", async (diff, code) => {
    reply({ ...fa, ...diff });
    const error = await failure(balance(s.company, t));
    expect(error).toMatchObject({ kind: "unverified", code });
    expect(accountWords(code).next).toBeTruthy();
  });
});

describe("Company-funded Stripe ACH: who is paid", () => {
  it("takes Stripe's word for the contractor and the bank, and keeps only the last four digits", async () => {
    reply(recipient); reply(method);
    expect(await enrollment("cleanCo", "test", "ana", t)).toEqual({ ok: true, last4: "6789" });
    expect(request.mock.calls.map(([url]) => String(url))).toEqual(["https://api.stripe.com/v2/core/accounts/acct_ana?include[0]=configuration.recipient", "https://api.stripe.com/v2/money_management/payout_methods/usba_ana"]);
    expect(request.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
  });
  const capability = (status: string | undefined) => ({ configuration: { recipient: { capabilities: { bank_accounts: status ? { ach: { status } } : {} } } } });
  it.each([
    [{ metadata: { selestial_company: "cleanCo", selestial_cleaner: "ben" } }, "recipient_not_linked"], [{ metadata: { selestial_company: "bravo", selestial_cleaner: "ana" } }, "recipient_not_linked"], [{ closed: true }, "recipient_closed"], [{ livemode: true }, "recipient_mismatch"],
    [capability("pending"), "ach_pending"], [capability("restricted"), "ach_restricted"], [capability("rejected"), "ach_rejected"], [capability(undefined), "ach_not_requested"],
  ])("refuses a recipient %j", async (diff, code) => {
    reply({ ...recipient, ...diff });
    expect(await enrollment("cleanCo", "test", "ana", t)).toEqual({ ok: false, code });
    expect(CONTRACTOR_WORDS[code].next).toBeTruthy();
  });
  it.each([
    [{ archived: true }, "bank_unusable"], [{ restricted: true }, "bank_unusable"], [{ usage_status: { payments: "requires_action" } }, "bank_requires_action"], [{ usage_status: { payments: "invalid" } }, "bank_unusable"], [{ type: "card" }, "bank_mismatch"], [{ id: "usba_other" }, "bank_mismatch"], [{ bank_account: { ...method.bank_account, country: "CA" } }, "bank_not_us"],
  ])("refuses a bank %j", async (diff, code) => {
    reply(recipient); reply({ ...method, ...diff });
    expect(await enrollment("cleanCo", "test", "ana", t)).toEqual({ ok: false, code });
    expect(CONTRACTOR_WORDS[code].next).toBeTruthy();
  });
});

describe("Company-funded Stripe ACH: one transfer", () => {
  it("sends all approved cents via ACH with the reserved operation key and a company-only credential", async () => {
    reply({ ...answer, estimated_fees: [{ type: "standard_payout_fee", amount: { value: 50, currency: "usd" } }] });
    expect(await payout(s.company, t)).toEqual({ state: "pending", ref: answer.id, estimatedFeeCents: 50 });
    const [url, options] = request.mock.calls[0];
    expect(url).toBe("https://api.stripe.com/v2/money_management/payout_intents");
    expect(options?.method).toBe("POST");
    expect(options?.headers).toMatchObject({ "Idempotency-Key": t.key, Authorization: "Bearer rk_test_dummy", "Stripe-Version": STRIPE_VERSION });
    expect(JSON.parse(String(options?.body))).toEqual({
      confirmation_method: "automatic", from: { ...answer.from, currency: "usd" }, amount: answer.amount, metadata: answer.metadata,
      to: { ...answer.to, payout_method_options: { bank_account: { preferred_networks: ["ach"] } } },
    });
  });

  it.each([
    [{ status: "posted" }, { state: "posted", left: true }], [{ status: "canceled" }, { state: "canceled" }], [{ status: "pending" }, { state: "pending" }], [{ status: "something_new" }, { state: "review", reason: "unknown_failure" }],
    [{ status: "requires_action", next_action: { type: "handle_failure", handle_failure: { failure_reason: "payout_method_closed" } }, status_transitions: { posted_at: "2027-03-09T15:00:00Z" } }, { state: "review", reason: "payout_method_closed", left: true }],
    [{ status: "requires_action", next_action: { type: "confirm" } }, { state: "review", reason: "needs_confirmation" }],
    [{ status: "requires_action", next_action: { type: "handle_failure", handle_failure: { failure_reason: "Text <b>nobody</b> should see" } } }, { state: "review", reason: "unknown_failure" }],
  ])("reads %j without resubmitting", async (status, expected) => {
    reply({ ...answer, ...status });
    expect(await payout(s.company, t, answer.id)).toEqual({ ref: answer.id, ...expected });
    expect(request.mock.calls[0][1]?.method).toBe("GET");
  });

  it.each([{ id: "poi_other" }, { amount: { value: 34999, currency: "usd" } }, { amount: { value: 35000, currency: "cad" } }, { metadata: {} }, { livemode: true }, { livemode: undefined }, { from: { financial_account: "fa_other" } }, { to: { ...answer.to, recipient: "acct_other" } }, { to: { ...answer.to, payout_method: "usba_other" } }])("rejects mismatched replies %j", async diff => {
    reply({ ...answer, ...diff });
    expect(await failure(payout(s.company, t, answer.id))).toMatchObject({ kind: "unverified", code: "intent_mismatch" });
  });

  it("tells a refusal from a lost answer, never replays either, and never repeats Stripe's own words", async () => {
    for (const [status, body, kind] of [[400, { error: { code: "insufficient_funds", message: "secret detail" } }, "refused"], [400, { oops: true }, "unknown"], [409, { error: { code: "idempotency_error" } }, "unknown"], [429, { error: { code: "rate_limit" } }, "unknown"], [500, { error: { code: "api_error" } }, "unknown"], [503, "secret provider details", "unknown"]] as const) {
      reply(body, status);
      const error = await failure(payout(s.company, t));
      expect(error, String(status)).toMatchObject({ kind, message: "Provider did not confirm the request" });
      expect(JSON.stringify(error) + error.message).not.toMatch(/secret/);
    }
    request.mockRejectedValueOnce(new TypeError("connect to 10.0.0.1 failed"));
    expect(await failure(payout(s.company, t))).toMatchObject({ kind: "unknown", message: "Provider did not confirm the request" });
    expect(request).toHaveBeenCalledTimes(7);
  });

  it("cancels only a payout Stripe already stopped on", async () => {
    reply({ ...answer, status: "posted" });
    expect(await cancelStopped(s.company, t, answer.id)).toMatchObject({ state: "posted" });
    expect(request).toHaveBeenCalledTimes(1);
    reply({ ...answer, status: "requires_action", next_action: { type: "handle_failure", handle_failure: { failure_reason: "payout_method_closed" } } });
    reply({ ...answer, status: "canceled" });
    expect(await cancelStopped(s.company, t, answer.id)).toMatchObject({ state: "canceled" });
    expect(String(request.mock.calls[2][0])).toBe("https://api.stripe.com/v2/money_management/payout_intents/poi_test_ana/cancel");
    expect(request.mock.calls[2][1]?.headers).toMatchObject({ "Idempotency-Key": `${t.key}_cancel` });
  });
});

describe("Company-funded Stripe ACH: looking for a lost answer", () => {
  const other = { ...answer, id: "poi_other", metadata: { selestial_operation: "rel_other" } };
  const NOW = Date.UTC(2027, 2, 9);
  const made = (daysAgo: number) => ({ ...other, created: new Date(NOW - daysAgo * 86_400_000).toISOString() });
  it("reads every page of the company's own payouts, and verifies what it finds", async () => {
    reply({ data: [other], next_page_url: "https://evil.example/v2/x?page=abc" }); reply({ data: [answer], next_page_url: null }); reply({ ...answer, status: "posted" });
    expect(await find(s.company, t, NOW)).toEqual({ complete: true, found: { ref: answer.id, state: "posted", left: true } });
    // Only the page token is taken from Stripe's answer, never the address.
    expect(String(request.mock.calls[1][0])).toBe("https://api.stripe.com/v2/money_management/payout_intents?limit=100&page=abc");
    expect(request.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
  });
  it("says nothing is there only after reading everything", async () => {
    reply({ data: [other], next_page_url: null });
    expect(await find(s.company, t, NOW)).toEqual({ complete: true, found: null });
    reply({ data: [{ id: "poi_x" }], next_page_url: null });
    expect(await find(s.company, t, NOW)).toEqual({ complete: false, found: null });
    for (let i = 0; i < 10; i += 1) reply({ data: [other], next_page_url: `/v2/money_management/payout_intents?page=${i}` });
    expect(await find(s.company, t, NOW)).toEqual({ complete: false, found: null });
  });
  it("stops once a list seen to run newest first is well before the request, and reads any other order whole", async () => {
    const more = "/v2/money_management/payout_intents?page=2";
    reply({ data: [made(0), made(0.5), made(3)], next_page_url: more });
    expect(await find(s.company, t, NOW)).toEqual({ complete: true, found: null });
    expect(request).toHaveBeenCalledTimes(1);
    // A day's margin: half a day before the request isn't far enough. Out of order, or undated, nothing is assumed.
    for (const data of [[made(0), made(0.5)], [made(3), made(0), made(3)], [made(0), other, made(3)]]) {
      reply({ data, next_page_url: more }); reply({ data: [made(9)], next_page_url: null });
      expect(await find(s.company, t, NOW)).toEqual({ complete: true, found: null });
    }
    expect(request).toHaveBeenCalledTimes(7);
  });
  it("links neither of two payouts under one key, nor one that doesn't match", async () => {
    reply({ data: [answer, { ...answer, id: "poi_twin" }], next_page_url: null });
    expect(await failure(find(s.company, t, NOW))).toMatchObject({ code: "duplicate_operation" });
    reply({ data: [answer], next_page_url: null }); reply({ ...answer, amount: { value: 1, currency: "usd" } });
    expect(await failure(find(s.company, t, NOW))).toMatchObject({ code: "intent_mismatch" });
  });
});
