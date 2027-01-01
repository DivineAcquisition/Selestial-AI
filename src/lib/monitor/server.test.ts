/** What the server sends to error tracking, read off the request itself. */
import { afterEach, expect, it, vi } from "vitest";

import { onRequestError } from "../../instrumentation";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const fail = (routePath: string) =>
  onRequestError(Object.assign(new Error('No client "Dana Whitfield" dana@example.test'), { digest: "2037645421" }), { path: `${routePath}?token=private`, headers: { cookie: "private" }, method: "GET" }, { routePath, routeType: "render" } as Parameters<typeof onRequestError>[2]);

it("sends a failed page of the product, cleaned, less from a customer's link, and nothing from any other link or before it is switched on", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const send = vi.fn<(url: string, init: { body: string | Uint8Array }) => Promise<Response>>(async () => new Response("{}"));
  vi.stubGlobal("fetch", send);
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  await fail("/app/clients/[id]");
  expect(send, "not switched on").not.toHaveBeenCalled();

  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@errors.example.test/1");
  await fail("/c/job/[token]");
  await fail("/b/[handle]/[slug]");
  expect(send, "any other page opened by link").not.toHaveBeenCalled();

  await fail("/app/clients/[id]");
  expect(send).toHaveBeenCalledTimes(1);
  const body = send.mock.calls[0]![1].body;
  const sent = typeof body === "string" ? body : new TextDecoder().decode(body);
  expect(sent).toContain('"reference":"S-2037645421"');
  expect(sent).toContain('"value":"No client [quoted] [email]"');
  expect(sent).not.toMatch(/Dana|dana@|private|token/);

  await fail("/c/pay/[token]");
  const link = send.mock.calls[1]![1].body;
  const less = typeof link === "string" ? link : new TextDecoder().decode(link);
  expect(less).toContain('"area":"link.pay"');
  expect(less).toContain('"value":"[left out]"');
  expect(less).not.toMatch(/No client|Dana|dana@|private/);

  send.mockRejectedValueOnce(new Error("no connection"));
  await expect(fail("/app"), "tracking that fails is not a second failure").resolves.toBeUndefined();
});
