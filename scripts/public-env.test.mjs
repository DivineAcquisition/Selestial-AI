/** Public settings under plain names (scripts/public-env.mjs): only public values, and only when they look right. */
import { describe, expect, it } from "vitest";

import { fillPublicSettings, PUBLIC_ALIASES } from "./public-env.mjs";

const CLIENT_ID = "123456789012-abcdefghijklmnop.apps.googleusercontent.com";
const BROWSER_KEY = `AIza${"x".repeat(35)}`;

describe("public settings under plain names", () => {
  it("uses the plain name when the NEXT_PUBLIC_ name is missing", () => {
    const env = { GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_PICKER_API: BROWSER_KEY, META_PIXEL_ID: "1234567890123", CLERK_PUBLISHABLE_KEY: "pk_live_Y2xlcmsuZXhhbXBsZS5jb20k" };
    const { filled, refused } = fillPublicSettings(env);
    expect(filled).toEqual({ NEXT_PUBLIC_GOOGLE_CLIENT_ID: CLIENT_ID, NEXT_PUBLIC_GOOGLE_PICKER_API_KEY: BROWSER_KEY, NEXT_PUBLIC_META_PIXEL_ID: "1234567890123", NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_live_Y2xlcmsuZXhhbXBsZS5jb20k" });
    expect(env.NEXT_PUBLIC_GOOGLE_CLIENT_ID).toBe(CLIENT_ID);
    expect(refused).toEqual([]);
  });

  it("never replaces a NEXT_PUBLIC_ setting that is already there", () => {
    const env = { NEXT_PUBLIC_GOOGLE_CLIENT_ID: "999-original.apps.googleusercontent.com", GOOGLE_CLIENT_ID: CLIENT_ID };
    expect(fillPublicSettings(env).filled).toEqual({});
    expect(env.NEXT_PUBLIC_GOOGLE_CLIENT_ID).toBe("999-original.apps.googleusercontent.com");
  });

  it("refuses a secret saved under a public name, and says only which name", () => {
    const env = { CLERK_PUBLISHABLE_KEY: "sk_live_SECRETSECRET", GOOGLE_CLIENT_ID: "GOCSPX-secretvalue", SITE_ORIGIN: "http://insecure.example.com" };
    const { filled, refused } = fillPublicSettings(env);
    expect(filled).toEqual({});
    expect(refused.sort()).toEqual(["CLERK_PUBLISHABLE_KEY", "GOOGLE_CLIENT_ID", "SITE_ORIGIN"]);
    expect(env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY).toBeUndefined();
    expect(JSON.stringify(refused)).not.toContain("SECRET");
  });

  it("gives no secret a public alias", () => {
    const sources = PUBLIC_ALIASES.flatMap((alias) => alias.from);
    for (const name of sources) expect(name).not.toMatch(/SECRET|SERVER|TOKEN|PRIVATE|DEPLOY|WEBHOOK/);
    expect(sources).not.toContain("GOOGLE_PLACE_API");
    expect(PUBLIC_ALIASES.every((alias) => alias.name.startsWith("NEXT_PUBLIC_"))).toBe(true);
  });

  it("fills the Turnstile site key only from a site-key shaped value", () => {
    const site = "1x00000000000000000000AA";
    const env = { TURNSTILE_SITE_KEY: site };
    expect(fillPublicSettings(env).filled).toEqual({ NEXT_PUBLIC_TURNSTILE_SITE_KEY: site });
    const secretUnderPublicName = { TURNSTILE_SITE_KEY: "1x0000000000000000000000000000000AA" };
    const { filled, refused } = fillPublicSettings(secretUnderPublicName);
    expect(filled).toEqual({});
    expect(refused).toEqual(["TURNSTILE_SITE_KEY"]);
    expect(secretUnderPublicName).not.toHaveProperty("NEXT_PUBLIC_TURNSTILE_SITE_KEY");
  });
});
