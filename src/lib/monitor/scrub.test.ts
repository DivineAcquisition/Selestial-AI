/** What may leave for error tracking. tests/journey/error-tracking.journey.ts reads what a real page sends. */
import type { ErrorEvent } from "@sentry/core";
import { expect, it } from "vitest";

import { linkArea } from "./links";
import { linkWords, plainAddress, plainBreadcrumb, plainEvent, plainNote, plainRecording, plainWords, requestOf } from "./scrub";

it("an address becomes its page", () => {
  expect(plainAddress("https://app.selestial.io/app/founding?claim=fa_9f8e7d6c5b4a3210#x")).toBe("https://app.selestial.io/app/founding");
  expect(plainAddress("https://app.selestial.io/app/clients/jd7abc123def456")).toBe("https://app.selestial.io/app/clients/:id");
  expect(plainAddress("/app/clients/jd7abc123def456?note=Dana")).toBe("/app/clients/:id");
  expect(plainAddress("mailto:dana@example.test")).toBe("mailto:removed");
  expect(plainAddress("blob:https://app.selestial.io/1")).toBe("blob:removed");
});

it("an error's words keep what broke and lose who it was", () => {
  const words = plainWords('Cannot read "Dana Whitfield" (dana@example.test, +1 (410) 555-0199) of jd7abc123def456ghi789 at https://app.selestial.io/c/pay/tok_12345?x=1');
  expect(words).toBe("Cannot read [quoted] ([email], [number]) of [id] at https://app.selestial.io/c/pay/:id");
  expect(plainWords("Cannot read properties of undefined (reading 'map')")).toBe("Cannot read properties of undefined (reading 'map')");
  expect(plainWords("[CONVEX Q(clients:needYou)] Server Error")).toBe("[CONVEX Q(clients:needYou)] Server Error");
  expect(requestOf("[CONVEX Q(a:b)] [Request ID: 0123456789abcdef] Server Error")).toBe("0123456789abcdef");
});

it("an id or a token goes whole, wherever its capitals and digits are, and a long name from the code stays", () => {
  for (const id of [
    "jd7abc123def456ghi789jkm012npq34", // Convex
    "user_2NNEqL2nrIRdJ194ndJqAHwEfxC", // sign-in
    "cus_NffrFeUfNV2Hib", // Stripe
    "XkQpRtZw3mVbNcLs7dFgHj", // a link's private id: a capital comes before its first digit
    "XkQpRtZwYmVbNcLsTdFgHj", // and no digit at all
    "-kQpRtZw3mVbNcLs7dFgHj_", // and a mark at each end
    "ABCDEF12-3456-4890-ABCD-EF1234567890", // a phone number's worth of digits inside
  ])
    expect(plainWords(`No row ${id} here`), id).toBe("No row [id] here");
  for (const name of ["removeEventListener", "dangerouslySetInnerHTML", "useStripeTerminalReader", "NEXT_PUBLIC_SENTRY_DSN", "content-security-policy"]) expect(plainWords(`${name} is not a function`)).toBe(`${name} is not a function`);
  expect(plainWords("Call +1-410-555-0199 now")).toBe("Call [number] now");
});

it("an event is built from what is wanted, and nothing else gets through", () => {
  const event = {
    type: undefined, event_id: "e1", tags: { area: "app.render" }, server_name: "private-host", user: { email: "dana@example.test", ip_address: "1.2.3.4" }, extra: { row: "Dana" }, something_new: "Dana",
    request: { url: "https://app.selestial.io/app/founding?claim=secret", headers: { cookie: "secret" }, query_string: "claim=secret" },
    contexts: { browser: { name: "Chrome" }, state: { client: "Dana" } },
    exception: { values: [{ type: "Error", value: "[Request ID: 0123456789abcdef] No dana@example.test", stacktrace: { frames: [{ filename: "https://app.selestial.io/_next/static/chunks/a1b2c3d4.js?dpl=1", function: "draw", lineno: 1, vars: { name: "Dana" }, context_line: "Dana" }] } }] },
  } as unknown as ErrorEvent;
  const sent = plainEvent(event);
  expect(JSON.stringify(sent)).not.toMatch(/dana|secret|private-host|1\.2\.3\.4/i);
  expect(sent).toMatchObject({ tags: { area: "app.render", convex_request: "0123456789abcdef" }, request: { url: "https://app.selestial.io/app/founding" }, contexts: { browser: { name: "Chrome" } }, exception: { values: [{ value: "No [email]", stacktrace: { frames: [{ filename: "https://app.selestial.io/_next/static/chunks/a1b2c3d4.js", function: "draw", lineno: 1 }] } }] } });
});

it("a customer's link sends which call failed and none of the error's words", () => {
  expect(["/c/pay/9f8e.7d6c", "/c/quote/[token]", "/c/sign/a", "/c/portal/a", "/c/job/a", "/c/payment/a", "/app/c/pay/a"].map(linkArea)).toEqual(["link.pay", "link.quote", "link.sign", "link.portal", null, null, null]);
  expect(linkWords("[CONVEX M(payPortal:start)] Server Error Uncaught Error: No Dana Whitfield")).toBe("[CONVEX M(payPortal:start)]");
  expect(linkWords("Minified React error #31; visit https://react.dev/errors/31?args[]=Dana")).toBe("Minified React error #31");
  expect(linkWords("Dana Whitfield [CONVEX Q(a:b)]")).toBe("[left out]");
  const sent = plainEvent({ type: undefined, tags: { area: "link.pay.start" }, message: "Dana Whitfield", request: { url: "https://app.selestial.io/c/pay/private.link?x=1" }, exception: { values: [{ type: "Error", value: "[CONVEX M(payPortal:start)] [Request ID: 0123456789abcdef] Dana Whitfield" }] } } as unknown as ErrorEvent);
  expect(sent).toMatchObject({ tags: { convex_request: "0123456789abcdef" }, message: "[left out]", request: { url: "https://app.selestial.io/c/pay/:id" }, exception: { values: [{ value: "[CONVEX M(payPortal:start)]" }] } });
  expect(JSON.stringify(sent)).not.toMatch(/Dana|private/);
});

it("keeps where a person went, never what they pressed or what was logged", () => {
  expect(plainBreadcrumb({ category: "ui.click", message: 'button[aria-label="Call Dana"]' })).toBeNull();
  expect(plainBreadcrumb({ category: "console", message: "Dana" })).toBeNull();
  expect(plainBreadcrumb({ category: "navigation", data: { from: "/app/clients/k17abc?q=Dana", to: "/app" } })).toMatchObject({ data: { from: "/app/clients/:id", to: "/app" } });
  expect(plainBreadcrumb({ category: "fetch", data: { method: "GET", url: "https://x.test/a/1?t=secret", status_code: 500, body: "Dana" } })?.data).toEqual({ method: "GET", url: "https://x.test/a/:id", status_code: 500 });
});

it("a recording loses the page's whole address, and one that can't be read isn't sent", () => {
  const sent = plainRecording(`{"segment_id":0}\n${JSON.stringify([{ type: 4, data: { href: "https://app.selestial.io/app/founding?claim=secret", width: 1 } }, { type: 3, data: {} }])}`);
  expect(sent).toBe(`{"segment_id":0}\n${JSON.stringify([{ type: 4, data: { href: "https://app.selestial.io/app/founding", width: 1 } }, { type: 3, data: {} }])}`);
  const drawn = { data: { node: { childNodes: [{ tagName: "a", attributes: { href: "https://app.selestial.io/app?invite=secret#content", class: "sr-only", "data-slot": "button", "data-client": "jd7abc123def456", "aria-label": "Call Dana", hidden: true, style: { width: "4px", "background-image": "url(https://x.test/dana.png)" } } }] }, attributes: [{ id: 3, attributes: { style: "color: red; background: url('dana.png')", title: "Dana" } }] } };
  expect(JSON.parse(plainRecording(`{}\n${JSON.stringify([drawn])}`)!.slice(3))).toEqual([{ data: { node: { childNodes: [{ tagName: "a", attributes: { class: "sr-only", "data-slot": "button", hidden: true, style: { width: "4px", "background-image": "none" } } }] }, attributes: [{ id: 3, attributes: { style: "color: red; background: none" } }] } }]);
  expect(plainRecording(new Uint8Array([120, 156, 1, 2]))).toBeNull();
  expect(plainNote({ urls: ["https://app.selestial.io/app?invite=secret"], user: { id: "1" }, request: { url: "https://app.selestial.io/app?invite=secret", headers: {} } } as never)).toEqual({ urls: ["https://app.selestial.io/app"], user: undefined, extra: undefined, request: { url: "https://app.selestial.io/app" } });
});
