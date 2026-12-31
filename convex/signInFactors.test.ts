/**
 * Factor evidence when the runtime drops `fva` from the identity (convex/lib/signInFactors.ts): the session
 * token is verified with the issuer's keys and recorded per session, then read back by every two-step check.
 *
 * @vitest-environment edge-runtime
 */
import { describe, expect, it } from "vitest";

import { person, refusal, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { verifySessionToken, withFactorEvidence } from "./lib/signInFactors";

const ISSUER = "https://clerk.selestial.test";

async function signer() {
  const pair = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "ins_test" };
  const b64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString("base64url");
  const sign = async (claims: Record<string, unknown>, kid = "ins_test") => {
    const head = b64(JSON.stringify({ alg: "RS256", kid, typ: "JWT" }));
    const body = b64(JSON.stringify(claims));
    const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${head}.${body}`)));
    return `${head}.${body}.${b64(signature)}`;
  };
  return { jwk, sign };
}

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);
const claims = (extra: Record<string, unknown> = {}) => ({ iss: ISSUER, sub: "user_1", sid: "sess_1", iat: NOW / 1000, nbf: NOW / 1000 - 5, exp: NOW / 1000 + 60, fva: [4, 2], ...extra });
const expect1 = { issuer: ISSUER, subject: "user_1", sessionId: "sess_1" };

describe("verifying the session token", () => {
  it("accepts the caller's own, correctly signed, current token and places each factor at the earliest minute", async () => {
    const { jwk, sign } = await signer();
    const result = await verifySessionToken(await sign(claims()), expect1, [jwk], NOW);
    expect(result).toEqual({ sessionId: "sess_1", firstFactorAt: NOW - 5 * 60_000, secondFactorAt: NOW - 3 * 60_000, issuedAt: NOW });
    expect(await verifySessionToken(await sign(claims({ fva: [4, -1] })), expect1, [jwk], NOW)).toMatchObject({ secondFactorAt: null });
  });

  it("refuses a forged, foreign, stale or incomplete token", async () => {
    const { jwk, sign } = await signer();
    const other = await signer();
    const refused = async (token: string, keys = [jwk]) => ((await verifySessionToken(token, expect1, keys, NOW)) as { refused?: string }).refused;
    expect(await refused(await other.sign(claims()))).toBe("signature does not verify");
    expect(await refused(await sign(claims(), "ins_other"))).toBe("unknown signing key");
    expect(await refused(await sign(claims({ sub: "user_2" })))).toBe("another person");
    expect(await refused(await sign(claims({ sid: "sess_2" })))).toBe("another session");
    expect(await refused(await sign(claims({ iss: "https://evil.example" })))).toBe("another issuer");
    expect(await refused(await sign(claims({ exp: NOW / 1000 - 120 })))).toBe("expired");
    expect(await refused(await sign(claims({ fva: undefined })))).toMatch(/does not say/);
    // The body changed after signing.
    const token = await sign(claims());
    const [head, , signature] = token.split(".");
    const better = Buffer.from(JSON.stringify(claims({ fva: [0, 0] }))).toString("base64url");
    expect(await refused(`${head}.${better}.${signature}`)).toBe("signature does not verify");
    expect(await refused("not.a.token")).toBe("unreadable token");
  });
});

describe("factor evidence recorded for a session", () => {
  const ADMIN = { email: "ops-admin@selestial.example", name: "Ops Admin" };
  // As the runtime presents it: a session id, no fva.
  const staffSignIn = (sid = "sess_1") => person("user_ops_admin", { ...ADMIN, fva: undefined, sid });

  async function withAdmin() {
    const t = start();
    await t.run((ctx) => ctx.db.insert("staff", { userId: "user_ops_admin", email: ADMIN.email, name: ADMIN.name, role: "admin", status: "active", addedAt: 0, addedBy: "console" }));
    return t;
  }
  const tokenIdentifier = (identity: { tokenIdentifier?: string }) => identity.tokenIdentifier!;

  it("opens the staff console once the session's second factor is recorded, and only for that session and person", async () => {
    const t = await withAdmin();
    const identity = staffSignIn();
    expect(await refusal(t.withIdentity(identity).query(api.staff.list, {}))).toMatch(/doesn't say/);
    const now = Date.now();
    await t.mutation(internal.signInFactors.record, { tokenIdentifier: tokenIdentifier(identity), sessionId: "sess_1", firstFactorAt: now - 60 * 60_000, secondFactorAt: now - 3 * 60_000, issuedAt: now });
    expect(await t.withIdentity(identity).query(api.staff.list, {})).toHaveLength(1);
    expect(await t.withIdentity(identity).query(api.staff.me, {})).toMatchObject({ twoStep: { age: 3 } });
    // Another session of the same person, and another person naming this session, see nothing.
    expect(await refusal(t.withIdentity(staffSignIn("sess_2")).query(api.staff.list, {}))).toMatch(/doesn't say/);
    const evidence = await t.run((ctx) => withFactorEvidence(ctx, { ...person("user_other", { fva: undefined }), sid: "sess_1" } as never));
    expect((evidence as unknown as { fva?: unknown }).fva).toBeUndefined();
    // A forwarded [-1, -1] is not evidence: the recorded confirmation still opens the session.
    const blank = { ...identity, fva: [-1, -1] };
    expect(await t.withIdentity(blank).query(api.staff.me, {})).toMatchObject({ twoStep: { age: 3 } });
  });

  it("keeps the clock running, so a sensitive write needs a fresh confirmation", async () => {
    const t = await withAdmin();
    const identity = staffSignIn();
    const now = Date.now();
    await t.mutation(internal.signInFactors.record, { tokenIdentifier: tokenIdentifier(identity), sessionId: "sess_1", firstFactorAt: now - 60 * 60_000, secondFactorAt: now - 30 * 60_000, issuedAt: now });
    expect(await refusal(t.withIdentity(identity).mutation(api.staff.add, { email: "n@selestial.example", name: "N", role: "reviewer" }))).toMatch(/last confirmed 30 minutes ago/);
    // An older token never replaces newer times.
    await t.mutation(internal.signInFactors.record, { tokenIdentifier: tokenIdentifier(identity), sessionId: "sess_1", firstFactorAt: null, secondFactorAt: null, issuedAt: now - 1000 });
    await t.mutation(internal.signInFactors.record, { tokenIdentifier: tokenIdentifier(identity), sessionId: "sess_1", firstFactorAt: now - 60 * 60_000, secondFactorAt: now - 60_000, issuedAt: now + 1000 });
    await t.withIdentity(identity).mutation(api.staff.add, { email: "n@selestial.example", name: "N", role: "reviewer" });
  });

  it("tells a session with no second factor that it needs two-step, never that it passed", async () => {
    const t = await withAdmin();
    const identity = staffSignIn();
    const now = Date.now();
    await t.mutation(internal.signInFactors.record, { tokenIdentifier: tokenIdentifier(identity), sessionId: "sess_1", firstFactorAt: now - 60_000, secondFactorAt: null, issuedAt: now });
    expect(await refusal(t.withIdentity(identity).query(api.staff.list, {}))).toMatch(/needs two-step/);
  });

  it("refuses to record from a sign-in without a session id", async () => {
    const t = start();
    expect(await t.withIdentity(person("user_x", { fva: undefined })).action(api.signInFactors.confirm, { token: "a.b.c" })).toMatchObject({ recorded: false });
  });
});
