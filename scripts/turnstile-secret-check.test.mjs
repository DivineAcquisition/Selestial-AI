/** The build's question to Cloudflare about its Turnstile secret (scripts/turnstile-secret-check.mjs). Stand-in answers only. */
import { describe, expect, it, vi } from "vitest";

import { checkSecret, verdict } from "./turnstile-secret-check.mjs";

const SECRET = "0x4AAAAAAAB1cD2eF3gH4iJ5kL6mN7oP8qR";
const env = { TURNSTILE_MODE: "observe", TURNSTILE_SECRET_KEY: SECRET };
const answers = (codes) => vi.fn(async () => Response.json({ success: false, "error-codes": codes }));

describe("the Turnstile secret check", () => {
  it("asks nothing while Turnstile is off or has no secret", async () => {
    const send = answers([]);
    expect(await checkSecret({ TURNSTILE_SECRET_KEY: SECRET }, send)).toMatchObject({ state: "off" });
    expect(await checkSecret({ TURNSTILE_MODE: "off", TURNSTILE_FORM_MODES: "waitlist=enforce", TURNSTILE_SECRET_KEY: SECRET }, send)).toMatchObject({ state: "off", enforcing: false });
    expect(await checkSecret({ TURNSTILE_MODE: "observe" }, send)).toMatchObject({ state: "off" });
    expect(send).not.toHaveBeenCalled();
  });

  it("stops an enforcing build on a refused secret, and only warns an observing one", async () => {
    const refused = answers(["invalid-input-secret"]);
    expect(verdict(await checkSecret(env, refused)).ok).toBe(true);
    expect(verdict(await checkSecret({ ...env, TURNSTILE_MODE: "enforce" }, refused)).ok).toBe(false);
    expect(verdict(await checkSecret({ ...env, TURNSTILE_FORM_MODES: "texts=observe,waitlist=enforce" }, refused)).ok).toBe(false);
    expect(verdict(await checkSecret(env, refused)).line).not.toContain(SECRET);
  });

  it("goes on when Cloudflare knows the secret, or doesn't answer", async () => {
    const enforcing = { ...env, TURNSTILE_MODE: "enforce" };
    expect(await checkSecret(enforcing, answers(["invalid-input-response"]))).toEqual({ state: "recognised", enforcing: true });
    const down = vi.fn(async () => {
      throw new TypeError("network");
    });
    expect(verdict(await checkSecret(enforcing, down))).toMatchObject({ ok: true });
  });
});
