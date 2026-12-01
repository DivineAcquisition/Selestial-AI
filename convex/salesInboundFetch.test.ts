/**
 * Fetching an email the email service received for a company (platform review P4-005). The webhook is answered
 * before the fetch runs, so the service never sends that notice again: a temporary failure must be tried again
 * here, and a permanent one must not loop. The email service is a stub; nothing reaches the network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { start } from "../tests/harness";
import { internal } from "./_generated/api";

const EMAIL_ID = "4ef9a417-02e9-4d39-ad75-9611e0fcc33c";

describe("a received email the service could not hand over at first", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.RESEND_API_KEY = "re_test_fake_key_for_tests";
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete process.env.RESEND_API_KEY;
  });

  it("is fetched again after a server error or no answer, and filed once it comes", async () => {
    const t = start();
    const answers: (() => Response)[] = [
      () => new Response("busy", { status: 503 }),
      () => {
        throw new TypeError("network down");
      },
      () => new Response(JSON.stringify({ from: "dana@example.test", to: ["reply+x@reply.selestial.test"], subject: "Re: your quote", text: "Yes please", created_at: new Date().toISOString() }), { status: 200 }),
    ];
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(String(url));
      return answers[calls.length - 1]();
    }));
    expect(await t.action(internal.salesInbound.fetch, { emailId: EMAIL_ID })).toEqual({ taken: false, why: "retrying" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    // Three tries in all, the last one answered and handed on (no Sales conversation matches this test address).
    expect(calls).toHaveLength(3);
    expect(calls.every((url) => url.endsWith(`/emails/receiving/${EMAIL_ID}`))).toBe(true);
  });

  it("stops after its tries, and never retries an email the service says is gone", async () => {
    const t = start();
    let count = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      count += 1;
      return new Response("down", { status: 500 });
    }));
    await t.action(internal.salesInbound.fetch, { emailId: EMAIL_ID });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(count).toBe(6);
    count = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      count += 1;
      return new Response("missing", { status: 404 });
    }));
    expect(await t.action(internal.salesInbound.fetch, { emailId: EMAIL_ID })).toEqual({ taken: false, why: "gone" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(count).toBe(1);
  });
});
