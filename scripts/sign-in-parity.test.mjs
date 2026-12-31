import { describe, expect, it } from "vitest";

import { asks, differences } from "./sign-in-parity.mjs";

const asked = (required, confirmed = false) => ({ enabled: true, required, verify_at_sign_up: confirmed });
const base = {
  attributes: { email_address: asked(true, true), phone_number: asked(true, true), first_name: asked(true), last_name: asked(true), password: asked(true) },
  password_settings: { min_length: 15 },
  social: { oauth_google: { enabled: true } },
  sign_up: { mode: "public", legal_consent_enabled: true },
};

describe("the sign-in instance tests use, against the live one", () => {
  it("finds nothing when both ask for the same", () => {
    expect(differences(base, structuredClone(base))).toEqual([]);
  });

  it("names the settings that hid a broken sign-up in December 2026", () => {
    const development = structuredClone(base);
    development.attributes.phone_number = { enabled: false, required: false };
    development.attributes.last_name = asked(false);
    expect(differences(base, development)).toEqual([
      { fact: "Phone number", live: "required, confirmed at sign-up", development: "not asked" },
      { fact: "Last name", live: "required", development: "optional" },
    ]);
  });

  it("sees a change in the password rule, Google and who can sign up", () => {
    const development = { ...structuredClone(base), password_settings: { min_length: 8 }, social: {}, sign_up: { mode: "restricted", legal_consent_enabled: false } };
    expect(differences(base, development).map((row) => row.fact)).toEqual(["Shortest password", "Continue with Google", "Agreement to the terms", "Who can sign up"]);
  });

  it("says what it could not read rather than leaving it out", () => {
    expect(asks({})["Shortest password"]).toBe("not known");
  });
});
