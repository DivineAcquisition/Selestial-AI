/**
 * Turnstile at the waitlist's and early-access request's trusted boundary: the server actions. A refused check must
 * reach nothing (no backend call, so no entry, email, prospect or count); a passed one reaches the backend once.
 * The backend's own once-per-address rule (convex/waitlist.test.ts, convex/earlyAccess.test.ts) is what keeps a
 * double click, a retry after a lost answer or a replayed token to one entry.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mutation = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }) }));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    mutation = mutation;
  },
}));

const { joinWaitlist } = await import("./actions");
const { requestEarlyAccess } = await import("../actions");

const SITE = "0x4AAAAAAAB1cD2eF3gH4iJ5";
const SECRET = "0x4AAAAAAAB1cD2eF3gH4iJ5kL6mN7oP8qR";

function form(fields: Record<string, string | string[]>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) for (const one of [value].flat()) data.append(key, one);
  return data;
}
const waitlist = { plan: "expand", name: "Dana Rivera", email: "dana@example.com", companyName: "Rivera Cleaning", teamSize: "30_74", locations: "2_3", platform: "jobber", reasons: ["new_locations"] };
const assessment = { name: "Dana Rivera", email: "dana@example.com", company: "Rivera Cleaning", phone: "(512) 555-0142", businessPage: "riveracleaning.example", role: "owner", businessType: "combination", cleaners: "15_29", monthlyCleans: "150_299", bookingTool: "manual", help: "dispatch", openTo: "broader_move" };

let siteverify: ReturnType<typeof vi.fn>;
beforeEach(() => {
  mutation.mockReset();
  mutation.mockResolvedValue({ status: "saved", already: false });
  siteverify = vi.fn(async () => Response.json({ success: true, action: "waitlist", hostname: "www.selestial.io", challenge_ts: new Date().toISOString(), "error-codes": [] }));
  vi.stubGlobal("fetch", siteverify);
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://test-deployment-123.convex.cloud");
  vi.stubEnv("PUBLIC_FORM_SECRET", "a-long-shared-secret-for-tests-only");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "https://www.selestial.io");
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", SITE);
  vi.stubEnv("TURNSTILE_SECRET_KEY", SECRET);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the waitlist action with Turnstile", () => {
  it("off (the default): the original flow, no call to Cloudflare, one backend write", async () => {
    vi.stubEnv("TURNSTILE_MODE", "");
    expect(await joinWaitlist({ status: "idle" }, form(waitlist))).toEqual({ status: "done", already: false, plan: "expand" });
    expect(mutation).toHaveBeenCalledTimes(1);
    expect(siteverify).not.toHaveBeenCalled();
    expect(console.info).not.toHaveBeenCalled();
  });

  it("enforce: a missing, forged, wrong-host or replayed token reaches nothing", async () => {
    vi.stubEnv("TURNSTILE_MODE", "enforce");
    vi.stubEnv("TURNSTILE_FORMS", "waitlist");
    const refusals = [
      { success: false, "error-codes": ["invalid-input-response"] },
      { success: true, action: "waitlist", hostname: "attacker.example", challenge_ts: new Date().toISOString() },
      { success: false, "error-codes": ["timeout-or-duplicate"] },
    ];
    expect(await joinWaitlist({ status: "idle" }, form(waitlist))).toMatchObject({ status: "error", verification: "failed" });
    for (const answer of refusals) {
      siteverify.mockResolvedValueOnce(Response.json(answer));
      expect(await joinWaitlist({ status: "idle" }, form({ ...waitlist, turnstileToken: "tok" }))).toMatchObject({ status: "error", verification: "failed" });
    }
    expect(mutation).not.toHaveBeenCalled();
  });

  it("enforce: a passed check writes once, and the token and address are never sent to the backend", async () => {
    vi.stubEnv("TURNSTILE_MODE", "enforce");
    vi.stubEnv("TURNSTILE_FORMS", "waitlist");
    expect(await joinWaitlist({ status: "idle" }, form({ ...waitlist, turnstileToken: "tok-123" }))).toMatchObject({ status: "done" });
    expect(mutation).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(mutation.mock.calls[0][1]);
    expect(sent).not.toContain("tok-123");
    expect(sent).not.toContain("203.0.113.9");
    // Cloudflare got the token, the platform's address for the visitor and the secret; nothing else from the form.
    const body = JSON.parse(String(siteverify.mock.calls[0][1].body));
    expect(Object.keys(body).sort()).toEqual(["idempotency_key", "remoteip", "response", "secret"]);
    expect(body.remoteip).toBe("203.0.113.9");
  });

  it("enforce: Cloudflare down means not saved, and the visitor can try again with their answers", async () => {
    vi.stubEnv("TURNSTILE_MODE", "enforce");
    vi.stubEnv("TURNSTILE_FORMS", "waitlist");
    siteverify.mockImplementation(async () => {
      throw new TypeError("network");
    });
    expect(await joinWaitlist({ status: "idle" }, form({ ...waitlist, turnstileToken: "tok" }))).toMatchObject({ status: "error", message: expect.stringContaining("Your answers are still here") });
    expect(mutation).not.toHaveBeenCalled();
  });

  it("observe: a failed check is recorded and the request is still saved", async () => {
    vi.stubEnv("TURNSTILE_MODE", "observe");
    vi.stubEnv("TURNSTILE_FORMS", "waitlist");
    siteverify.mockResolvedValue(Response.json({ success: false, "error-codes": ["invalid-input-response"] }));
    expect(await joinWaitlist({ status: "idle" }, form({ ...waitlist, turnstileToken: "tok" }))).toMatchObject({ status: "done" });
    expect(mutation).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(vi.mocked(console.info).mock.calls[0][0]));
    expect(line).toMatchObject({ form: "waitlist", mode: "observe", outcome: "rejected", proceeded: true, business: "saved" });
  });

  it("a preview never reaches the live backend, whatever Turnstile says", async () => {
    vi.stubEnv("TURNSTILE_MODE", "");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://stoic-gazelle-731.convex.cloud");
    expect(await joinWaitlist({ status: "idle" }, form(waitlist))).toMatchObject({ status: "error" });
    expect(mutation).not.toHaveBeenCalled();
  });
});

describe("the early-access action with Turnstile", () => {
  it("enforce: refuses without a token, saves once with one", async () => {
    vi.stubEnv("TURNSTILE_MODE", "enforce");
    vi.stubEnv("TURNSTILE_FORMS", "early_access");
    mutation.mockResolvedValue({ status: "saved" });
    siteverify.mockResolvedValue(Response.json({ success: true, action: "early_access", hostname: "www.selestial.io", challenge_ts: new Date().toISOString() }));
    expect(await requestEarlyAccess({ status: "idle" }, form(assessment))).toMatchObject({ status: "error", verification: "failed" });
    expect(mutation).not.toHaveBeenCalled();
    expect(await requestEarlyAccess({ status: "idle" }, form({ ...assessment, turnstileToken: "tok" }))).toEqual({ status: "done" });
    expect(mutation).toHaveBeenCalledTimes(1);
  });

  it("a token minted for the waitlist can't be used for early access", async () => {
    vi.stubEnv("TURNSTILE_MODE", "enforce");
    vi.stubEnv("TURNSTILE_FORMS", "early_access,waitlist");
    expect(await requestEarlyAccess({ status: "idle" }, form({ ...assessment, turnstileToken: "tok" }))).toMatchObject({ status: "error", verification: "failed" });
    expect(mutation).not.toHaveBeenCalled();
  });
});
