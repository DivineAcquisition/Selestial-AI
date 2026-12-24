/**
 * What the email service is really asked to send. The mock records what it is handed, so a field this door forgets to
 * pass on would go unnoticed everywhere else.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { emailProvider } from "./email";

const message = { to: "jordan@example.com", fromName: "Selestial", replyTo: "reply@example.com", subject: "Your call", text: "See you then.", idempotencyKey: "key-1", attempt: 1 };

describe("email through the real provider", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function posted(extra: { cc?: string[] }) {
    vi.stubEnv("EMAIL_PROVIDER", "resend");
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubEnv("EMAIL_FROM", "Selestial <hello@example.com>");
    const fetched = vi.fn<(url: string, init: { body: string }) => Promise<Response>>(async () => new Response(JSON.stringify({ id: "mail-1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetched);
    expect(await emailProvider()!.send({ ...message, ...extra })).toMatchObject({ ok: true, providerMessageId: "mail-1" });
    expect(fetched).toHaveBeenCalledTimes(1);
    return JSON.parse(fetched.mock.calls[0][1].body) as Record<string, unknown>;
  }

  it("copies the people in CC", async () => {
    expect(await posted({ cc: ["malik@example.com"] })).toMatchObject({ to: ["jordan@example.com"], cc: ["malik@example.com"], reply_to: "reply@example.com" });
  });

  it("sends no CC field when nobody is copied", async () => {
    expect(await posted({})).not.toHaveProperty("cc");
  });
});
