/** Turnstile's settings, the Siteverify check and the decision at the form boundary (docs/website/03-cloudflare-rollout.md). */
import { describe, expect, it, vi } from "vitest";

import { assertTurnstileBuild, formMode, TURNSTILE_FORMS, TEST_SECRET_KEYS, TEST_SITE_KEYS, turnstileConfig, widgetFor } from "./config";
import { VERIFICATION_OUTCOMES, VERIFICATION_REASONS, VERIFIED_FORMS } from "../../../convex/lib/formVerification/words";
import { approvedHost, gateLog, turnstileGate, VERIFY_MESSAGE } from "./gate";
import { MAX_TOKEN_LENGTH, SITEVERIFY_URL, verifyTurnstile } from "./verify";

const SITE = "0x4AAAAAAAB1cD2eF3gH4iJ5"; // shaped like a real site key; not one
const SECRET = "0x4AAAAAAAB1cD2eF3gH4iJ5kL6mN7oP8qR"; // shaped like a real secret; not one
const LIVE = { VERCEL_ENV: "production", NEXT_PUBLIC_SITE_ORIGIN: "https://www.selestial.io", NEXT_PUBLIC_TURNSTILE_SITE_KEY: SITE, TURNSTILE_SECRET_KEY: SECRET, TURNSTILE_FORMS: "waitlist,early_access" };
const NOW = Date.parse("2026-12-14T18:00:00Z");

/** Siteverify as Cloudflare answers it. Records every request it gets. */
function siteverify(...answers: (Record<string, unknown> | number | "throw")[]) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    const next = answers.length > 1 ? answers.shift()! : answers[0];
    if (next === "throw") throw new TypeError("network");
    if (typeof next === "number") return new Response("oops", { status: next });
    return Response.json(next);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}
const pass = (over: Record<string, unknown> = {}) => ({ success: true, action: "waitlist", hostname: "www.selestial.io", challenge_ts: new Date(NOW - 20_000).toISOString(), "error-codes": [], ...over });

describe("Turnstile settings", () => {
  it("is off, asks for nothing and needs no key by default", () => {
    const config = turnstileConfig({ VERCEL_ENV: "production" });
    expect(config).toMatchObject({ mode: "off", forms: [], problems: [] });
    expect(formMode(config, "waitlist")).toBe("off");
    expect(widgetFor(config, "waitlist")).toBeNull();
    expect(() => assertTurnstileBuild({})).not.toThrow();
  });

  it("checks tokens against the public site's host unless TURNSTILE_HOSTNAMES names others", () => {
    expect(turnstileConfig({ ...LIVE, TURNSTILE_MODE: "enforce" })).toMatchObject({ mode: "enforce", forms: ["waitlist", "early_access"], hostnames: ["www.selestial.io"], problems: [], testKeys: false });
    expect(turnstileConfig({ ...LIVE, TURNSTILE_MODE: "observe", TURNSTILE_HOSTNAMES: "www.selestial.io, access.selestial.io" }).hostnames).toEqual(["www.selestial.io", "access.selestial.io"]);
    expect(turnstileConfig({ ...LIVE, TURNSTILE_MODE: "observe", TURNSTILE_HOSTNAMES: "*.vercel.app" }).problems.join(" ")).toMatch(/no wildcards/);
  });

  it("never treats a partial or wrong setting as off", () => {
    for (const [env, words] of [
      [{ TURNSTILE_MODE: "enforce", TURNSTILE_FORMS: "waitlist" }, /SITE_KEY is not set.*SECRET_KEY is not set/],
      [{ ...LIVE, TURNSTILE_MODE: "enforce", TURNSTILE_FORMS: "" }, /names no form/],
      [{ ...LIVE, TURNSTILE_MODE: "enforce", TURNSTILE_FORMS: "waitlist,booking" }, /can't take part: booking/],
      [{ ...LIVE, TURNSTILE_MODE: "on" }, /TURNSTILE_MODE is not one of/],
      [{ ...LIVE, TURNSTILE_MODE: "enforce", NEXT_PUBLIC_SITE_ORIGIN: "" }, /No host name/],
    ] as const) {
      const config = turnstileConfig(env);
      expect(config.problems.join(" "), JSON.stringify(env)).toMatch(words);
      expect(formMode(config, "waitlist")).toBe("misconfigured");
      expect(widgetFor(config, "waitlist")).toBeNull();
      expect(() => assertTurnstileBuild(env)).toThrow(/Turnstile settings can't be used/);
    }
  });

  it("refuses a secret in the public setting, even while off, without printing it", () => {
    for (const env of [{ NEXT_PUBLIC_TURNSTILE_SITE_KEY: SECRET }, { NEXT_PUBLIC_TURNSTILE_SITE_KEY: SITE, TURNSTILE_SECRET_KEY: SITE, TURNSTILE_MODE: "observe", TURNSTILE_FORMS: "waitlist", NEXT_PUBLIC_SITE_ORIGIN: "https://www.selestial.io" }]) {
      let message = "";
      try {
        assertTurnstileBuild(env);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/NEXT_PUBLIC_TURNSTILE_SITE_KEY|SECRET_KEY/);
      expect(message).not.toContain(SECRET);
      expect(message).not.toContain(SITE);
    }
  });

  it("allows Cloudflare's test keys everywhere except production", () => {
    const test = { NEXT_PUBLIC_TURNSTILE_SITE_KEY: TEST_SITE_KEYS[0], TURNSTILE_SECRET_KEY: TEST_SECRET_KEYS[0], TURNSTILE_MODE: "enforce", TURNSTILE_FORMS: "waitlist" };
    expect(turnstileConfig({ ...test, VERCEL_ENV: "preview" })).toMatchObject({ testKeys: true, problems: [] });
    expect(turnstileConfig(test)).toMatchObject({ testKeys: true, problems: [] });
    expect(turnstileConfig({ ...test, VERCEL_ENV: "production" }).problems.join(" ")).toMatch(/test keys are set on production/);
    expect(turnstileConfig({ ...test, TURNSTILE_SECRET_KEY: SECRET }).problems.join(" ")).toMatch(/One Turnstile key is a test key/);
  });

  it("gives the browser the public key and the form's action, never the secret, and only for listed forms", () => {
    const config = turnstileConfig({ ...LIVE, TURNSTILE_MODE: "observe", TURNSTILE_FORMS: "waitlist" });
    expect(widgetFor(config, "waitlist")).toEqual({ siteKey: SITE, action: "waitlist", mode: "observe" });
    expect(widgetFor(config, "early_access")).toBeNull();
    expect(JSON.stringify(widgetFor(config, "waitlist"))).not.toContain(SECRET);
  });
});

describe("each form's own mode and host", () => {
  const HOSTS = { LINK_ORIGIN: "https://link.selestial.io", FOUNDING_ORIGIN: "https://access.selestial.io" };
  const mixed = { ...LIVE, ...HOSTS, TURNSTILE_MODE: "observe", TURNSTILE_FORMS: "waitlist,texts" };

  it("keeps the one global mode for every listed form when no form has its own", () => {
    const config = turnstileConfig({ ...mixed, TURNSTILE_MODE: "enforce" });
    expect(config.problems).toEqual([]);
    expect(TURNSTILE_FORMS.map((form) => formMode(config, form))).toEqual(["enforce", "off", "enforce", "off"]);
  });

  it("enforces one form while another only observes, and never touches a form nobody listed", async () => {
    const config = turnstileConfig({ ...mixed, TURNSTILE_FORM_MODES: "waitlist=enforce" });
    expect(config.problems).toEqual([]);
    expect(TURNSTILE_FORMS.map((form) => formMode(config, form))).toEqual(["enforce", "off", "observe", "off"]);
    expect(await turnstileGate({ config, form: "waitlist", token: undefined })).toMatchObject({ proceed: false, mode: "enforce" });
    expect(await turnstileGate({ config, form: "texts", token: undefined })).toMatchObject({ proceed: true, mode: "observe", outcome: "missing" });
    expect(await turnstileGate({ config, form: "founding_claim", token: undefined })).toMatchObject({ proceed: true, mode: "off" });
  });

  it("turns everything off with TURNSTILE_MODE=off alone, whatever the per-form settings say", () => {
    const env = { ...mixed, TURNSTILE_MODE: "off", TURNSTILE_FORM_MODES: "waitlist=enforce" };
    expect(TURNSTILE_FORMS.map((form) => formMode(turnstileConfig(env), form))).toEqual(["off", "off", "off", "off"]);
    expect(() => assertTurnstileBuild(env)).not.toThrow();
  });

  it("accepts a form's token only from the host that serves it", async () => {
    const config = turnstileConfig({ ...mixed, TURNSTILE_FORMS: "waitlist,texts,founding_claim", TURNSTILE_MODE: "enforce" });
    expect(config.formHostnames).toMatchObject({ waitlist: ["www.selestial.io"], texts: ["link.selestial.io"], founding_claim: ["access.selestial.io"] });
    const texts = (hostname: string) => turnstileGate({ config, form: "texts", token: "tok", fetchImpl: siteverify(pass({ action: "texts", hostname })).fetchImpl, now: () => NOW });
    expect(await texts("link.selestial.io")).toMatchObject({ proceed: true, outcome: "passed" });
    expect(await texts("www.selestial.io")).toMatchObject({ proceed: false, reason: "wrong_host" });
    expect(await texts("customer.example")).toMatchObject({ proceed: false, reason: "wrong_host" });
    expect(approvedHost(config, "texts", "link.selestial.io:443")).toBe("link.selestial.io");
    expect(approvedHost(config, "texts", "customer.example")).toBe("other");
  });

  it("refuses unknown, repeated, malformed and unsafe settings, without repeating a pasted key", () => {
    for (const [env, words] of [
      [{ TURNSTILE_FORM_MODES: "booking=observe" }, /can't take part: booking/],
      [{ TURNSTILE_FORM_MODES: "application=observe" }, /can't take part: application/],
      [{ TURNSTILE_FORM_MODES: "waitlist=enforce,waitlist=observe" }, /more than once/],
      [{ TURNSTILE_FORM_MODES: "waitlist" }, /isn't form=value/],
      [{ TURNSTILE_FORM_MODES: "waitlist=strict" }, /a mode that is not one of/],
      [{ TURNSTILE_FORM_MODES: "founding_claim=enforce" }, /TURNSTILE_FORMS doesn't list/],
      [{ TURNSTILE_FORM_MODES: "waitlist=enforce", TURNSTILE_MODE: "" }, /TURNSTILE_MODE is not/],
      [{ TURNSTILE_FORM_HOSTNAMES: "texts=*.selestial.io" }, /no wildcards/],
      [{ TURNSTILE_FORM_HOSTNAMES: "texts=www.selestial.io" }, /the public host, which doesn't serve it/],
      [{ LINK_ORIGIN: "" }, /check texts tokens against: set LINK_ORIGIN/],
      [{ TURNSTILE_HOSTNAMES: "www.selestial.io,selestial-git-x.vercel.app" }, /preview or local host/],
      [{ TURNSTILE_FORM_HOSTNAMES: "texts=localhost.test" }, /preview or local host/],
    ] as const) {
      expect(turnstileConfig({ ...mixed, ...env }).problems.join(" "), JSON.stringify(env)).toMatch(words);
    }
    for (const env of [{ TURNSTILE_FORMS: SECRET }, { TURNSTILE_FORM_MODES: `${SECRET}=observe` }]) expect(turnstileConfig({ ...mixed, ...env }).problems.join(" ")).not.toContain(SECRET);
  });

  it("uses the same words as the backend's counts", () => {
    expect([...VERIFIED_FORMS]).toEqual([...TURNSTILE_FORMS]);
    expect(new Set(VERIFICATION_OUTCOMES).size).toBe(VERIFICATION_OUTCOMES.length);
    expect(VERIFICATION_REASONS).toContain("secret_rejected");
  });
});

describe("Siteverify", () => {
  const base = { form: "waitlist" as const, secret: SECRET, hostnames: ["www.selestial.io"], testKeys: false, now: () => NOW, newKey: () => "key-1" };

  it("passes a token Cloudflare accepted for this form on this host, sending the secret only to Siteverify", async () => {
    const { fetchImpl, calls } = siteverify(pass());
    expect(await verifyTurnstile({ ...base, token: "tok.en-1", remoteIp: "203.0.113.9", fetchImpl })).toEqual({ outcome: "passed", reason: "ok", attempts: 1 });
    expect(calls).toEqual([{ url: SITEVERIFY_URL, body: { secret: SECRET, response: "tok.en-1", idempotency_key: "key-1", remoteip: "203.0.113.9" } }]);
  });

  it("refuses a missing, oversized or malformed token without asking Cloudflare", async () => {
    const { fetchImpl } = siteverify(pass());
    expect((await verifyTurnstile({ ...base, token: undefined, fetchImpl })).outcome).toBe("missing");
    expect((await verifyTurnstile({ ...base, token: "   ", fetchImpl })).outcome).toBe("missing");
    expect((await verifyTurnstile({ ...base, token: "x".repeat(MAX_TOKEN_LENGTH + 1), fetchImpl })).reason).toBe("token_too_long");
    expect((await verifyTurnstile({ ...base, token: "<script>", fetchImpl })).reason).toBe("invalid_token");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses forged, wrong-host, wrong-action, expired, stale and replayed tokens", async () => {
    const cases: [Record<string, unknown>, string, string][] = [
      [{ success: false, "error-codes": ["invalid-input-response"] }, "rejected", "invalid_token"],
      [pass({ hostname: "evil.example" }), "rejected", "wrong_host"],
      [pass({ hostname: "selestial-git-branch.vercel.app" }), "rejected", "wrong_host"],
      [pass({ action: "early_access" }), "rejected", "wrong_action"],
      [pass({ action: undefined }), "rejected", "wrong_action"],
      [{ success: false, "error-codes": ["timeout-or-duplicate"] }, "expired", "expired_or_used"],
      [pass({ challenge_ts: new Date(NOW - 301_000).toISOString() }), "expired", "stale"],
      [pass({ challenge_ts: new Date(NOW + 3_600_000).toISOString() }), "expired", "stale"],
      [pass({ challenge_ts: "yesterday" }), "expired", "stale"],
      [{ success: "true", action: "waitlist", hostname: "www.selestial.io" }, "rejected", "invalid_token"],
      // Cloudflare's own mark on an answer made with its test keys.
      [pass({ metadata: { result_with_testing_key: true } }), "unavailable", "secret_rejected"],
    ];
    for (const [answer, outcome, reason] of cases) {
      const { fetchImpl } = siteverify(answer);
      expect(await verifyTurnstile({ ...base, token: "tok", fetchImpl }), JSON.stringify(answer)).toMatchObject({ outcome, reason });
    }
  });

  it("asks once more, with the same idempotency key, only when Cloudflare didn't answer", async () => {
    const flaky = siteverify(503, pass());
    expect(await verifyTurnstile({ ...base, token: "tok", fetchImpl: flaky.fetchImpl })).toEqual({ outcome: "passed", reason: "ok", attempts: 2 });
    expect(flaky.calls.map((call) => call.body.idempotency_key)).toEqual(["key-1", "key-1"]);
    const internal = siteverify({ success: false, "error-codes": ["internal-error"] }, pass());
    expect((await verifyTurnstile({ ...base, token: "tok", fetchImpl: internal.fetchImpl })).attempts).toBe(2);
    // Never more than twice: a check holds a submission for seconds, not minutes.
    const down = siteverify("throw");
    expect(await verifyTurnstile({ ...base, token: "tok", fetchImpl: down.fetchImpl })).toEqual({ outcome: "unavailable", reason: "no_answer", attempts: 2 });
    const broken = siteverify(500);
    expect(await verifyTurnstile({ ...base, token: "tok", fetchImpl: broken.fetchImpl })).toEqual({ outcome: "unavailable", reason: "cloudflare_error", attempts: 2 });
    // A refusal is an answer: not asked again.
    const refused = siteverify({ success: false, "error-codes": ["invalid-input-response"] });
    await verifyTurnstile({ ...base, token: "tok", fetchImpl: refused.fetchImpl });
    expect(refused.calls).toHaveLength(1);
  });

  it("treats our own secret or request being refused as unavailable, not the visitor's fault", async () => {
    expect((await verifyTurnstile({ ...base, token: "tok", fetchImpl: siteverify({ success: false, "error-codes": ["invalid-input-secret"] }).fetchImpl })).reason).toBe("secret_rejected");
    expect((await verifyTurnstile({ ...base, token: "tok", fetchImpl: siteverify({ success: false, "error-codes": ["bad-request"] }).fetchImpl })).reason).toBe("bad_request");
  });

  it("skips the host and action checks only for Cloudflare's test keys, whose answer is a dummy", async () => {
    const { fetchImpl } = siteverify({ success: true, hostname: "example.com", "error-codes": [] });
    expect((await verifyTurnstile({ ...base, testKeys: true, token: "XXXX.DUMMY.TOKEN.XXXX", fetchImpl })).outcome).toBe("passed");
    expect((await verifyTurnstile({ ...base, testKeys: false, token: "XXXX.DUMMY.TOKEN.XXXX", fetchImpl })).outcome).toBe("rejected");
  });

  it("drops an address that isn't an IP address", async () => {
    const { fetchImpl, calls } = siteverify(pass());
    await verifyTurnstile({ ...base, token: "tok", remoteIp: "unknown, <x>", fetchImpl });
    expect(calls[0].body.remoteip).toBeUndefined();
  });
});

describe("the decision at the form's boundary", () => {
  const config = (mode: string, forms = "waitlist") => turnstileConfig({ ...LIVE, TURNSTILE_MODE: mode, TURNSTILE_FORMS: forms });

  it("off: no check, no call to Cloudflare", async () => {
    const { fetchImpl } = siteverify(pass());
    expect(await turnstileGate({ config: config("off"), form: "waitlist", token: undefined, fetchImpl })).toMatchObject({ proceed: true, mode: "off" });
    // A form not listed is off too, even while another form enforces.
    expect(await turnstileGate({ config: config("enforce"), form: "early_access", token: undefined, fetchImpl })).toMatchObject({ proceed: true, mode: "off" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("observe: records the outcome and never refuses", async () => {
    for (const answer of [pass(), { success: false, "error-codes": ["invalid-input-response"] }, 503] as const) {
      const { fetchImpl } = siteverify(answer);
      const gate = await turnstileGate({ config: config("observe"), form: "waitlist", token: "tok", fetchImpl, now: () => NOW });
      expect(gate.proceed).toBe(true);
      expect(gate.mode).toBe("observe");
    }
    expect(await turnstileGate({ config: config("observe"), form: "waitlist", token: undefined })).toMatchObject({ proceed: true, outcome: "missing" });
  });

  it("enforce: only a passed check goes on, and the visitor is told their answers are kept", async () => {
    const ok = await turnstileGate({ config: config("enforce"), form: "waitlist", token: "tok", fetchImpl: siteverify(pass()).fetchImpl, now: () => NOW });
    expect(ok).toMatchObject({ proceed: true, outcome: "passed" });
    for (const [token, answer] of [
      [undefined, pass()],
      ["forged", { success: false, "error-codes": ["invalid-input-response"] }],
      ["tok", pass({ hostname: "evil.example" })],
      ["tok", pass({ action: "other" })],
      ["tok", { success: false, "error-codes": ["timeout-or-duplicate"] }],
      ["tok", 503],
    ] as const) {
      const gate = await turnstileGate({ config: config("enforce"), form: "waitlist", token, fetchImpl: siteverify(answer).fetchImpl, now: () => NOW });
      expect(gate, JSON.stringify(answer)).toMatchObject({ proceed: false, message: VERIFY_MESSAGE });
    }
  });

  it("misconfigured: enforce never fails open for a form it names; observe still adds no requirement", async () => {
    const broken = (mode: string) => turnstileConfig({ TURNSTILE_MODE: mode, TURNSTILE_FORMS: "waitlist" });
    expect(await turnstileGate({ config: broken("enforce"), form: "waitlist", token: "tok" })).toMatchObject({ proceed: false, mode: "misconfigured" });
    expect(await turnstileGate({ config: broken("observe"), form: "waitlist", token: "tok" })).toMatchObject({ proceed: true, mode: "misconfigured" });
  });

  it("logs counts only: no token, secret, address or answer", async () => {
    const gate = await turnstileGate({ config: config("enforce"), form: "waitlist", token: "secret-token-value", remoteIp: "203.0.113.9", fetchImpl: siteverify(pass()).fetchImpl, now: () => NOW });
    const line = JSON.stringify(gateLog({ form: "waitlist", gate: { ...gate, id: "1f0c2d3e-aaaa", host: "www.selestial.io", ms: 120 }, business: "saved", sample: "live", environment: "production", deployment: "7e879f8" }));
    expect(JSON.parse(line)).toEqual({ event: "turnstile", id: "1f0c2d3e-aaaa", environment: "production", deployment: "7e879f8", host: "www.selestial.io", sample: "live", ms: 120, form: "waitlist", mode: "enforce", outcome: "passed", reason: "ok", proceeded: true, business: "saved" });
    for (const secret of ["secret-token-value", "203.0.113.9", SECRET]) expect(line).not.toContain(secret);
  });
});
